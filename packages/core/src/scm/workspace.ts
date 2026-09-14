import { execFile } from 'node:child_process'
import { mkdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { OrgError } from './org.js'

/**
 * 조직 모드의 클론 캐시 (ADR-0013).
 *
 * 조직 전체를 리뷰하려면 코드가 로컬에 있어야 한다. 리뷰어가 `Read`·`Grep`·
 * `Glob` 으로 파일을 읽기 때문이다 — diff 만 주면 "판단에 파일을 더 봐야 하면
 * 읽어라"는 지시가 무의미해진다.
 *
 * **사용자에게 10개를 직접 클론하게 하지 않는다.** 새 리포는 계속 생기고,
 * 그때마다 손이 가면 조직 모드가 성립하지 않는다.
 *
 * 토큰을 다루지 않는다. 이미 인증된 `gh` 가 클론한다 (ADR-0013).
 */

const run = promisify(execFile)

/** PR head 를 두는 로컬 ref 네임스페이스. 남의 브랜치와 섞이지 않는다 */
export const PR_REF_PREFIX = 'refs/veriqo/pr'

export type WorkspaceOptions = {
  /** 클론을 둘 루트. 기본은 데이터 디렉터리 아래 `repos/` */
  root: string
  onLog?: (line: string) => void
}

export function repoDir(root: string, owner: string, repo: string): string {
  return join(root, owner, repo)
}

async function isDir(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

async function git(cwd: string, args: readonly string[]): Promise<string> {
  try {
    const { stdout } = await run('git', [...args], { cwd, maxBuffer: 64 * 1024 * 1024 })
    return stdout
  } catch (e) {
    const err = e as { stderr?: string; message?: string }
    throw new OrgError(`git ${args[0]} 실패 (${cwd}): ${err.stderr ?? err.message ?? ''}`)
  }
}

/**
 * 리포를 준비한다. 없으면 클론하고 있으면 받아 온다.
 *
 * `gh repo clone` 을 쓰는 이유: 비공개 리포의 자격증명을 우리가 구성하지
 * 않는다. `gh` 가 자기 인증으로 처리한다.
 */
export async function ensureRepo(
  opts: WorkspaceOptions,
  owner: string,
  repo: string,
): Promise<string> {
  const dir = repoDir(opts.root, owner, repo)
  if (await isDir(join(dir, '.git'))) {
    // **기존 클론을 리셋하지 않는다.** 사용자가 같은 경로를 쓰고 있을 수 있다.
    await git(dir, ['fetch', '--prune', 'origin'])
    return dir
  }

  await mkdir(join(opts.root, owner), { recursive: true })
  opts.onLog?.(`${owner}/${repo} 클론`)
  try {
    await run('gh', ['repo', 'clone', `${owner}/${repo}`, dir, '--', '--filter=blob:none'], {
      maxBuffer: 32 * 1024 * 1024,
    })
  } catch (e) {
    const err = e as { stderr?: string; message?: string; code?: string }
    if (err.code === 'ENOENT') {
      throw new OrgError('`gh` 를 찾을 수 없다. GitHub CLI 를 설치하고 인증하라')
    }
    throw new OrgError(`${owner}/${repo} 클론 실패: ${err.stderr ?? err.message ?? ''}`)
  }
  return dir
}

/**
 * PR 을 리뷰할 수 있는 상태로 만든다.
 *
 * head 와 **base 둘 다** 가져온다. 스코프가 `base...head` 이므로 base 가 없으면
 * merge-base 를 구하지 못하고 diff 가 전체 파일이 된다.
 *
 * head 를 **체크아웃한다.** 리뷰어가 워킹 트리를 읽으므로 base 상태로 두면
 * PR 이전 코드를 보게 된다. 한 리포에서 PR 을 하나씩 처리하는 전제다.
 */
export async function preparePr(
  opts: WorkspaceOptions,
  input: { owner: string; repo: string; number: number; baseRef: string },
): Promise<{ dir: string; headRef: string }> {
  const dir = await ensureRepo(opts, input.owner, input.repo)
  const headRef = `${PR_REF_PREFIX}/${input.number}`

  await git(dir, [
    'fetch',
    '--force',
    'origin',
    `pull/${input.number}/head:${headRef}`,
    // base 도 같은 호출에서 받는다 — 두 번 부르면 그 사이 base 가 움직인다.
    `refs/heads/${input.baseRef}:refs/remotes/origin/${input.baseRef}`,
  ])

  // **detached HEAD 로 둔다.** 브랜치를 만들면 다음 PR 에서 이름이 충돌하고,
  // 사용자가 이 클론을 열었을 때 우리 브랜치가 남아 있다.
  await git(dir, ['checkout', '--detach', '--force', headRef])
  // 이전 PR 의 잔여 파일을 지운다. 남으면 리뷰어가 없는 파일을 읽는다.
  await git(dir, ['clean', '-fdx', '-e', 'node_modules'])

  return { dir, headRef }
}

/**
 * `base...head` 스코프에 쓸 base 참조.
 *
 * 원격 추적 ref 를 쓴다 — 로컬 브랜치는 없을 수도 있고, 있어도 낡았다.
 */
export function baseRefFor(baseRef: string): string {
  return `origin/${baseRef}`
}

/** 조직 모드에서 쓰는 기본 루트 */
export function defaultWorkspaceRoot(dataDir: string): string {
  return join(dataDir, 'repos')
}
