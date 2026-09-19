import { execFile } from 'node:child_process'
import { mkdir, readdir, stat } from 'node:fs/promises'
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

/**
 * 한 클론에서 **한 번에 하나만** 일한다.
 *
 * 리포마다 관리 클론이 하나이고, `preparePr` 는 거기에
 * `checkout --detach --force` 와 `clean -fdx` 를 건다. 같은 리포의 두 리뷰가
 * 겹치면 한쪽이 다른 쪽이 **읽는 중인 파일을 갈아치운다** — 리뷰어는 자기가
 * 보는 코드가 바뀐 줄 모르고 엉뚱한 PR 을 리뷰한다. 조용히 틀린다.
 *
 * 실제로 겹쳤다. 2026-09-17 하루에만 두 번이다:
 *
 *     37/39  acme-infra     12분 겹침
 *     45/48  acme-auth-api  28분 겹침
 *
 * 순차 루프가 막고 있는 줄 알았지만, 웹훅은 `void onWebhook(...)` 로 기다리지
 * 않고 던진다 — 같은 리포에 두 개가 오면 그대로 겹친다.
 *
 * ## 락은 리뷰가 끝날 때까지 잡는다
 *
 * `preparePr` 만 감싸면 안 된다. 리뷰어는 리뷰 **내내** 그 클론에서 파일을
 * 읽으므로, 준비가 끝났다고 놓아 주면 읽는 도중에 갈아치워진다.
 *
 * ## 프로세스 안에서만 유효하다
 *
 * 관리 클론을 쓰는 것은 데몬의 조직 감시뿐이고 그것은 한 프로세스다.
 * `veriqo review` 는 사용자의 작업 클론을 쓰므로 여기 걸리지 않는다.
 * **데몬을 두 개 띄우면 이 락은 무력하다** — 그래서 데몬이 자기 중복 실행을
 * 거부한다(`discoverDaemon`).
 */
const repoLocks = new Map<string, Promise<unknown>>()

export function repoLockKey(owner: string, repo: string): string {
  return `${owner}/${repo}`.toLowerCase()
}

/**
 * PR 하나의 락 키. **PR 마다 작업 트리가 따로 있으므로** 같은 리포의 다른 PR 과는
 * 겹쳐도 된다 (`preparePrWorktree`). 같은 PR 을 두 번 동시에 돌리는 것만 막는다.
 */
export function prLockKey(owner: string, repo: string, number: number): string {
  return `${repoLockKey(owner, repo)}#${number}`
}

/** 대기 중인 작업 수. 관측용 — 큐가 밀리는지 보려면 필요하다 */
export function lockedRepos(): number {
  return repoLocks.size
}

/** 지금 이 키로 도는(또는 줄 선) 작업이 있나 */
export function isLocked(key: string): boolean {
  return repoLocks.has(key)
}

export async function withRepoLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  // 앞 작업이 실패해도 **줄은 계속 나아간다.** 한 번의 실패가 그 리포를
  // 영구히 잠그면 안 된다.
  const prev = repoLocks.get(key) ?? Promise.resolve()
  const mine = prev.then(fn, fn)
  /**
   * 꼬리는 **성공/실패를 지운 형태**로 맵에 둔다.
   *
   * 원본 `mine` 을 그대로 두면, 다음 작업이 체인을 붙이기 전에 거부가 뜨는
   * 순간 핸들러 없는 거부가 된다 — 오늘 데몬을 죽인 것과 같은 모양이다.
   */
  const tail = mine.then(
    () => undefined,
    () => undefined,
  )
  repoLocks.set(key, tail)
  try {
    return await mine
  } finally {
    // **내 꼬리가 아직 맵에 있으면** 뒤에 아무도 안 붙은 것이다. 남의 것을
    // 지우면 그 작업의 다음 주자가 락 없이 들어간다.
    if (repoLocks.get(key) === tail) repoLocks.delete(key)
  }
}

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

/** PR 작업 트리들을 두는 곳. 관리 클론 밖이다 — 클론의 `clean -fdx` 가 지우지 않게 */
export function prWorktreeDir(root: string, owner: string, repo: string, number: number): string {
  return join(root, '.worktrees', owner, repo, `pr-${number}`)
}

/**
 * PR 을 **자기 작업 트리**에 준비한다.
 *
 * 예전에는 리포마다 관리 클론 하나에 PR head 를 체크아웃했다. 그래서 같은 리포의
 * PR 은 리뷰 내내 락을 잡고 **하나씩만** 돌았다 — 리뷰 하나가 35분이면 같은 리포에
 * PR 이 셋 열린 날 마지막 PR 은 한 시간 넘게 줄을 섰다. 모델 세션 자리가 비어
 * 있어도 그랬다.
 *
 * 이제 관리 클론은 **객체 저장소**로만 쓰고, PR 마다 `git worktree` 를 둔다. 작업
 * 트리가 다르면 파일이 겹치지 않으므로 같은 리포의 PR 도 동시에 리뷰할 수 있다.
 *
 * **호출자가 두 락을 잡는다.** 리포 락(`repoLockKey`)은 이 함수 동안만 — fetch 와
 * 작업 트리 조작은 공유 저장소를 건드린다. PR 락(`prLockKey`)은 리뷰가 끝날
 * 때까지 — 같은 PR 의 두 실행이 한 작업 트리를 갈아치우면 안 된다. 순서는 언제나
 * PR 락 → 리포 락이다.
 *
 * 돌려주는 `headSha` 는 **실제로 체크아웃한 커밋**이다. 목록을 뜬 시각의 head 는
 * 그 사이 낡았을 수 있다.
 */
export async function preparePrWorktree(
  opts: WorkspaceOptions,
  input: { owner: string; repo: string; number: number; baseRef: string },
): Promise<{ dir: string; repoDir: string; headRef: string; headSha: string }> {
  const main = await ensureRepo(opts, input.owner, input.repo)
  const headRef = `${PR_REF_PREFIX}/${input.number}`
  await git(main, [
    'fetch',
    '--force',
    'origin',
    `pull/${input.number}/head:${headRef}`,
    // base 도 같은 호출에서 받는다 — 두 번 부르면 그 사이 base 가 움직인다.
    `refs/heads/${input.baseRef}:refs/remotes/origin/${input.baseRef}`,
  ])

  const dir = prWorktreeDir(opts.root, input.owner, input.repo, input.number)
  if (await isDir(dir)) {
    await git(dir, ['checkout', '--detach', '--force', headRef])
  } else {
    // 지워진 작업 트리의 기록이 남아 있으면 같은 경로로 다시 만들지 못한다.
    await git(main, ['worktree', 'prune'])
    await mkdir(join(dir, '..'), { recursive: true })
    await git(main, ['worktree', 'add', '--detach', '--force', dir, headRef])
    await seedNodeModules(main, dir)
  }
  // 이전 푸시의 잔여 파일을 지운다. 남으면 리뷰어가 없는 파일을 읽는다.
  await git(dir, ['clean', '-fdx', '-e', 'node_modules'])
  const headSha = (await git(dir, ['rev-parse', 'HEAD'])).trim()
  return { dir, repoDir: main, headRef, headSha }
}

/**
 * 관리 클론의 `node_modules` 를 새 작업 트리에 **복제**해 둔다 (macOS APFS).
 *
 * 리뷰 세션은 라이브러리의 실제 타입·구현을 `node_modules` 에서 읽는다 (실측:
 * `node_modules/hono/dist` 를 열어 미들웨어 순서를 확인했다). 클론이 하나이던
 * 때는 그것이 PR 사이에 남아 있었는데(`clean -e node_modules`), 작업 트리는 빈
 * 채로 시작한다.
 *
 * **링크가 아니라 복제다.** 링크를 걸면 두 PR 의 세션이 같은 디렉터리에 동시에
 * 설치해 서로를 깨뜨린다. APFS 클론은 블록을 공유해 공간을 거의 쓰지 않는다
 * (실측: 파일 1.3만 개에 2.6초). 클론을 못 하는 파일 시스템이면 건너뛴다 —
 * 전부 복사하면 PR 마다 수백 MB 다.
 */
async function seedNodeModules(main: string, dir: string): Promise<void> {
  // GNU `cp -c` 는 클론이 아니라 보안 컨텍스트 보존이다 — 전부 복사하게 된다.
  if (process.platform !== 'darwin') return
  for (const rel of await nodeModulesDirs(main, '', 3)) {
    const target = join(dir, rel)
    if (!(await isDir(join(target, '..'))) || (await isDir(target))) continue
    try {
      await run('cp', ['-cR', join(main, rel), target])
    } catch {
      // 클론을 지원하지 않는다 (APFS 가 아니거나 macOS 가 아니다).
      return
    }
  }
}

/** `root` 아래 `depth` 단계까지의 `node_modules` (상대 경로). 그 안으로는 들어가지 않는다 */
async function nodeModulesDirs(root: string, rel: string, depth: number): Promise<string[]> {
  let entries: Array<{ name: string; isDirectory: () => boolean }>
  try {
    entries = await readdir(join(root, rel), { withFileTypes: true })
  } catch {
    return []
  }
  const out: string[] = []
  for (const e of entries) {
    if (!e.isDirectory() || e.name.startsWith('.')) continue
    const child = rel === '' ? e.name : join(rel, e.name)
    if (e.name === 'node_modules') out.push(child)
    else if (depth > 1) out.push(...(await nodeModulesDirs(root, child, depth - 1)))
  }
  return out
}

/**
 * 닫힌 PR 의 작업 트리를 지운다. 지운 PR 번호를 돌려준다.
 *
 * **도는 리뷰의 작업 트리는 건드리지 않는다** — PR 락이 잡혀 있으면 다음 회차로
 * 미룬다. 여기서 기다리면 폴링 한 회차가 리뷰 하나만큼 늘어진다.
 */
export async function prunePrWorktrees(
  opts: WorkspaceOptions,
  owner: string,
  repo: string,
  openNumbers: ReadonlySet<number>,
): Promise<number[]> {
  const parent = join(opts.root, '.worktrees', owner, repo)
  let names: string[]
  try {
    names = await readdir(parent)
  } catch {
    return []
  }
  const main = repoDir(opts.root, owner, repo)
  const removed: number[] = []
  for (const name of names) {
    const m = /^pr-(\d+)$/.exec(name)
    if (m === null) continue
    const number = Number(m[1])
    if (openNumbers.has(number) || isLocked(prLockKey(owner, repo, number))) continue
    await withRepoLock(repoLockKey(owner, repo), async () => {
      await git(main, ['worktree', 'remove', '--force', join(parent, name)])
    })
    removed.push(number)
  }
  return removed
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
