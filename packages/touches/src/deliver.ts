import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { Delivery } from './pipeline.js'

/**
 * 수정 결과 전달 (ADR-0018 Part 3 6단계).
 *
 * **여기가 되돌리기 가장 어려운 지점이다.** 커밋과 푸시는 남의 눈에 보이고,
 * 잘못 만들면 사용자가 정리해야 한다. 그래서 규칙이 방어적이다:
 *
 * - `git add -A` 를 **먼저 쓰지 않는다.** 사용자의 무관한 작업을 우리 커밋에
 *   쓸어 담게 된다 — 시작 전에 더러운 상태를 확인하고, 더러우면 거부한다
 * - **기본 브랜치에 직접 커밋하지 않는다.** PR 브랜치에 얹는 것이 전제다
 * - `--force` 푸시를 하지 않는다. 어떤 경로에서도
 * - `dryRun` 이 모든 쓰기를 막는다. 실행 계획은 그대로 보고한다
 */

const run = promisify(execFile)

export class DeliverError extends Error {}

export type GitOptions = {
  repoRoot: string
  dryRun?: boolean
  onLog?: (line: string) => void
}

async function git(opts: GitOptions, args: readonly string[]): Promise<string> {
  try {
    const { stdout } = await run('git', [...args], {
      cwd: opts.repoRoot,
      maxBuffer: 64 * 1024 * 1024,
    })
    return stdout
  } catch (e) {
    const err = e as { stderr?: string; message?: string }
    throw new DeliverError(`git ${args[0]} 실패: ${err.stderr ?? err.message ?? ''}`)
  }
}

/** 쓰기 git 명령. `dryRun` 이면 하지 않고 계획만 알린다 */
async function gitWrite(opts: GitOptions, args: readonly string[], what: string): Promise<void> {
  if (opts.dryRun === true) {
    opts.onLog?.(`[dry-run] ${what}`)
    return
  }
  await git(opts, args)
  opts.onLog?.(what)
}

export type WorkingTree = {
  /** 변경된 파일 (staged + unstaged + untracked) */
  changed: string[]
  /** 충돌 표시가 있는 파일 */
  conflicted: string[]
}

/**
 * 워킹 트리 상태.
 *
 * `--porcelain=v1` 을 쓴다. `-z` 로 NUL 구분하면 경로에 줄바꿈이 있어도 안전하다.
 */
export async function workingTree(opts: GitOptions): Promise<WorkingTree> {
  const out = await git(opts, ['status', '--porcelain=v1', '-z', '--untracked-files=all'])
  const changed: string[] = []
  const conflicted: string[] = []
  // NUL 로 끊고, rename 은 `R  new\0old` 형태라 뒤 항목을 건너뛴다.
  const parts = out.split('\0').filter((p) => p !== '')
  for (let i = 0; i < parts.length; i += 1) {
    const entry = parts[i] ?? ''
    if (entry.length < 3) continue
    const x = entry[0] ?? ' '
    const y = entry[1] ?? ' '
    const path = entry.slice(3)
    changed.push(path)
    // 충돌은 U 가 한쪽에 있거나 DD·AA 다.
    if (x === 'U' || y === 'U' || (x === 'D' && y === 'D') || (x === 'A' && y === 'A')) {
      conflicted.push(path)
    }
    if (x === 'R' || x === 'C') i += 1
  }
  return { changed, conflicted }
}

/**
 * 수정을 시작해도 되는 상태인가.
 *
 * **시작 전에 더러우면 거부한다.** 우리 변경과 사용자 변경이 섞이면 커밋에
 * 무엇이 우리 것인지 표시할 방법이 없고, 되돌릴 때 사용자 작업까지 날아간다.
 */
export type CleanCheck = { clean: true } | { clean: false; reason: string; files: string[] }

export async function ensureCleanStart(opts: GitOptions): Promise<CleanCheck> {
  const tree = await workingTree(opts)
  if (tree.conflicted.length > 0) {
    return {
      clean: false,
      reason: '머지 충돌이 남아 있다',
      files: tree.conflicted,
    }
  }
  if (tree.changed.length > 0) {
    return {
      clean: false,
      reason: '커밋되지 않은 변경이 있다 — 우리 수정과 섞이면 되돌릴 수 없다',
      files: tree.changed,
    }
  }
  return { clean: true }
}

export async function currentBranch(opts: GitOptions): Promise<string> {
  return (await git(opts, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim()
}

export async function headSha(opts: GitOptions): Promise<string> {
  return (await git(opts, ['rev-parse', 'HEAD'])).trim()
}

/**
 * 우리가 만든 변경만 커밋한다.
 *
 * **`git add -A` 를 쓴다.** 시작 전에 깨끗함을 확인했으므로 지금 있는 변경은
 * 전부 우리 것이다 — 그 확인 없이 쓰면 안 된다.
 */
export type CommitInput = GitOptions & {
  message: string
  /** 기본 브랜치 이름. 여기에는 직접 커밋하지 않는다 */
  defaultBranch: string
}

export type CommitResult = { committed: boolean; sha?: string; reason?: string }

export async function commitChanges(input: CommitInput): Promise<CommitResult> {
  const branch = await currentBranch(input)
  // **detached HEAD 에 커밋하지 않는다.** 아무 브랜치도 가리키지 않는 커밋이
  // 되어 푸시할 수도, 사용자가 찾을 수도 없다 — 조직 모드의 관리 클론이
  // 정확히 이 상태다 (PR head 를 detached 로 체크아웃한다).
  if (branch === 'HEAD') {
    return {
      committed: false,
      reason: 'detached HEAD 라 커밋할 수 없다 — 브랜치를 체크아웃하거나 스택 PR 로 내라',
    }
  }
  // **기본 브랜치에 직접 커밋하지 않는다.** PR 브랜치에 얹는 것이 전제다.
  if (branch === input.defaultBranch) {
    return {
      committed: false,
      reason: `기본 브랜치(${input.defaultBranch})에는 직접 커밋하지 않는다`,
    }
  }
  const tree = await workingTree(input)
  if (tree.changed.length === 0) {
    // 수정이 실제로는 아무것도 바꾸지 않았다. **조용히 성공으로 두지 않는다.**
    return { committed: false, reason: '변경된 파일이 없다 — 수정이 아무것도 바꾸지 않았다' }
  }

  await gitWrite(input, ['add', '-A'], `${tree.changed.length}개 파일 스테이지`)
  await gitWrite(input, ['commit', '-m', input.message], '커밋')
  if (input.dryRun === true) return { committed: true }
  return { committed: true, sha: await headSha(input) }
}

/**
 * 스택 PR 로 낸다.
 *
 * 브랜치 이름에 **원본 브랜치와 액션**을 넣는다. 여러 액션이 각자 PR 을
 * 만드는데 이름이 같으면 서로 덮어쓴다.
 */
export type StackedPrInput = GitOptions & {
  owner: string
  repo: string
  /** 원본 PR 브랜치 */
  baseBranch: string
  /** 액션 이름. 브랜치 접미어가 된다 */
  action: string
  title: string
  body: string
  message: string
}

export type StackedPrResult = { created: boolean; branch: string; url?: string; reason?: string }

export async function createStackedPr(input: StackedPrInput): Promise<StackedPrResult> {
  // 스택 PR 은 detached 여도 된다 — 새 브랜치를 만들어 거기 커밋한다.
  const slug = input.action
    .toLowerCase()
    .replace(/[^a-z0-9가-힣]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
  // 같은 액션을 두 번 돌릴 수 있으므로 head 를 섞어 고유하게 만든다.
  const sha = (await headSha(input)).slice(0, 8)
  const branch = `veriqo/${slug === '' ? 'touch' : slug}/${input.baseBranch}-${sha}`

  const tree = await workingTree(input)
  if (tree.changed.length === 0) {
    return { created: false, branch, reason: '변경된 파일이 없다' }
  }

  await gitWrite(input, ['checkout', '-b', branch], `브랜치 ${branch} 생성`)
  await gitWrite(input, ['add', '-A'], `${tree.changed.length}개 파일 스테이지`)
  await gitWrite(input, ['commit', '-m', input.message], '커밋')
  // **`--force` 를 쓰지 않는다.** 새 브랜치이므로 필요도 없다.
  await gitWrite(input, ['push', '--set-upstream', 'origin', branch], '푸시')

  if (input.dryRun === true) {
    input.onLog?.(`[dry-run] PR 생성 (base ${input.baseBranch})`)
    return { created: true, branch }
  }

  try {
    const { stdout } = await run(
      'gh',
      [
        'pr',
        'create',
        '--repo',
        `${input.owner}/${input.repo}`,
        '--base',
        input.baseBranch,
        '--head',
        branch,
        '--title',
        input.title,
        '--body',
        input.body,
      ],
      { cwd: input.repoRoot },
    )
    return { created: true, branch, url: stdout.trim() }
  } catch (e) {
    const err = e as { stderr?: string; message?: string }
    throw new DeliverError(`PR 생성 실패: ${err.stderr ?? err.message ?? ''}`)
  }
}

/**
 * 전달에 쓸 브랜치를 정한다.
 *
 * **조직 모드의 관리 클론은 detached HEAD 다** — PR head 를 그렇게
 * 체크아웃하므로 `git rev-parse --abbrev-ref HEAD` 가 `HEAD` 를 돌려준다.
 * 그것을 그대로 쓰면 `--base HEAD` 인 PR 이 만들어지고, 지운 뒤 다시 만들어야 한다.
 *
 * detached 에서는 **커밋이 불가능하다** (dangling commit 이 된다). 스택 PR 은
 * 새 브랜치를 만들므로 가능하지만, base 이름을 알아야 한다.
 */
export type BranchPlan =
  | { ok: true; branch: string; detached: boolean }
  | { ok: false; reason: string }

export function planBranch(input: {
  detected: string
  /** 호출자가 아는 PR head 브랜치 이름 */
  prBranch?: string
  mode: Delivery
}): BranchPlan {
  const detached = input.detected === 'HEAD'
  if (!detached) return { ok: true, branch: input.detected, detached: false }

  if (input.mode === 'commit') {
    return {
      ok: false,
      reason: 'detached HEAD 라 커밋할 수 없다 — 스택 PR 로 내거나 브랜치를 체크아웃하라',
    }
  }
  const name = input.prBranch?.trim()
  if (name === undefined || name === '') {
    return {
      ok: false,
      reason: 'PR 브랜치 이름을 알 수 없어 스택 PR 의 base 를 정하지 못했다 (detached HEAD)',
    }
  }
  return { ok: true, branch: name, detached: true }
}

/** 전달 방식에 따라 사람이 읽는 한 줄 */
export function deliveryLabel(mode: Delivery): string {
  return mode === 'commit' ? '현재 브랜치에 커밋' : '스택 PR'
}
