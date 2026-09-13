import { execFile } from 'node:child_process'
import { resolve } from 'node:path'
import { promisify } from 'node:util'

const exec = promisify(execFile)

export class GitError extends Error {
  constructor(
    message: string,
    readonly args: readonly string[],
    readonly stderr: string,
    readonly code: number | undefined,
  ) {
    super(message)
    this.name = 'GitError'
  }
}

export type GitOptions = {
  cwd: string
  /** diff 출력이 큰 리포에서도 잘리지 않게 넉넉히 잡는다 */
  maxBuffer?: number
}

/**
 * git 을 실행한다. 셸을 거치지 않으므로 인자에 사용자 입력이 들어가도 안전하다.
 * git 이 환경에 의존하지 않도록 지역 설정을 고정한다.
 */
export async function git(args: readonly string[], opts: GitOptions): Promise<string> {
  const env = {
    ...process.env,
    // 출력 파싱이 로케일·설정에 흔들리지 않게 고정한다.
    LC_ALL: 'C',
    GIT_CONFIG_NOSYSTEM: '1',
    // 페이저·에디터가 뜨면 무한 대기한다.
    GIT_PAGER: 'cat',
    GIT_TERMINAL_PROMPT: '0',
  }
  try {
    const { stdout } = await exec('git', [...args], {
      cwd: opts.cwd,
      env,
      maxBuffer: opts.maxBuffer ?? 256 * 1024 * 1024,
    })
    return stdout
  } catch (e) {
    const err = e as { stderr?: string; code?: number; message: string }
    throw new GitError(
      `git ${args.join(' ')} 실패: ${err.stderr?.trim() || err.message}`,
      args,
      err.stderr ?? '',
      err.code,
    )
  }
}

/** stdin 을 넘겨야 하는 git 명령 (`patch-id` 등) */
export async function gitWithInput(
  args: readonly string[],
  input: string,
  opts: GitOptions,
): Promise<string> {
  const { spawn } = await import('node:child_process')
  return new Promise((resolvePromise, reject) => {
    const child = spawn('git', [...args], {
      cwd: opts.cwd,
      env: { ...process.env, LC_ALL: 'C', GIT_CONFIG_NOSYSTEM: '1', GIT_PAGER: 'cat' },
    })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (d: string) => {
      stdout += d
    })
    child.stderr.on('data', (d: string) => {
      stderr += d
    })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) resolvePromise(stdout)
      else
        reject(
          new GitError(
            `git ${args.join(' ')} 실패 (exit ${code})`,
            args,
            stderr,
            code ?? undefined,
          ),
        )
    })
    child.stdin.end(input)
  })
}

/** 리포 루트를 찾는다. 워크트리 밖이면 undefined. */
export async function repoRoot(cwd: string): Promise<string | undefined> {
  try {
    return (await git(['rev-parse', '--show-toplevel'], { cwd })).trim()
  } catch {
    return undefined
  }
}

/** 현재 브랜치명. detached HEAD 면 undefined. */
export async function currentBranch(cwd: string): Promise<string | undefined> {
  const out = (await git(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd })).trim()
  return out === 'HEAD' ? undefined : out
}

/** HEAD 커밋 SHA. 커밋이 없으면 undefined. */
export async function headSha(cwd: string): Promise<string | undefined> {
  try {
    return (await git(['rev-parse', 'HEAD'], { cwd })).trim()
  } catch {
    return undefined
  }
}

/** 리포의 기본 브랜치를 추정한다 (main → master → 원격 HEAD). */
export async function defaultBranch(cwd: string): Promise<string | undefined> {
  try {
    const ref = (await git(['symbolic-ref', 'refs/remotes/origin/HEAD'], { cwd })).trim()
    const name = ref.replace(/^refs\/remotes\/origin\//, '')
    if (name !== '') return name
  } catch {
    // 원격이 없으면 로컬 후보를 본다
  }
  for (const name of ['main', 'master']) {
    try {
      await git(['rev-parse', '--verify', `refs/heads/${name}`], { cwd })
      return name
    } catch {
      // 다음 후보
    }
  }
  return undefined
}

/** `a...b` merge-base. base 브랜치 대비 diff 범위를 정할 때 쓴다. */
export async function mergeBase(cwd: string, a: string, b: string): Promise<string | undefined> {
  try {
    return (await git(['merge-base', a, b], { cwd })).trim()
  } catch {
    return undefined
  }
}

/**
 * 리포의 안정적 식별자. `reviewKey` 의 첫 구성요소다 (ADR-0003).
 *
 * 원격 URL 에서 `호스트/소유자/리포` 를 뽑는다. SSH·HTTPS·`.git` 접미사를 모두
 * 같은 값으로 정규화해야 클론 방식을 바꿔도 캐시가 유지된다.
 * 원격이 없으면 워킹 트리 경로를 쓴다 — 로컬 전용 리포도 리뷰 대상이다.
 */
export async function repoIdentity(cwd: string): Promise<string> {
  let url: string | undefined
  try {
    url = (await git(['remote', 'get-url', 'origin'], { cwd })).trim()
  } catch {
    // 원격이 없다
  }
  if (url !== undefined && url !== '') {
    const normalized = normalizeRemote(url)
    if (normalized !== undefined) return normalized
  }
  // 원격이 없으면 워킹 트리 경로가 식별자다. git 리포가 아니면 여기까지 오지
  // 않지만(collectDiff 가 먼저 실패한다) 타입상 폴백이 필요하다.
  return (await repoRoot(cwd)) ?? resolve(cwd)
}

/** `git@host:owner/repo.git` · `https://host/owner/repo.git` → `host/owner/repo` */
export function normalizeRemote(url: string): string | undefined {
  const trimmed = url.trim().replace(/\.git$/, '')
  // scp 형식: git@github.com:owner/repo
  const scp = /^[^@/]+@([^:]+):(.+)$/.exec(trimmed)
  if (scp?.[1] !== undefined && scp[2] !== undefined) return `${scp[1]}/${scp[2]}`
  // URL 형식. 자격증명이 박혀 있으면 버린다 — 식별자에 토큰이 들어가면 안 된다.
  try {
    const u = new URL(trimmed)
    const path = u.pathname.replace(/^\/+/, '')
    if (u.hostname === '' || path === '') return undefined
    return `${u.hostname}/${path}`
  } catch {
    return undefined
  }
}
