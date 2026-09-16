import { defaultBranch, git, mergeBase } from '../git/run.js'
import { type FileDiff, parseUnifiedDiff } from './parse.js'

/**
 * 리뷰 스코프 (ADR-0003). CodeRabbit CLI 의 플래그 시맨틱을 그대로 따른다.
 *
 * 기본은 **추적 중인 변경**: 커밋된 것 + staged + 추적 파일의 unstaged.
 */
export type ScopeFlags = {
  /** 커밋된 변경만 */
  committed?: boolean
  /** staged + 추적 파일의 unstaged 만 */
  uncommitted?: boolean
  /** git 에 추가되지 않은 파일도 포함 */
  includeUntracked?: boolean
  /** 비교 base 브랜치 */
  base?: string
  /** 현재 브랜치의 비교 base 커밋 */
  baseCommit?: string
  /**
   * 비교 head 커밋. **`baseCommit` 과 짝으로만 쓴다.**
   *
   * 지정하지 않으면 base 와 **워킹 트리**를 비교한다. 리뷰할 때는 그게 맞다 —
   * 그 순간의 체크아웃이 곧 PR head 다. 하지만 **나중에 그 리뷰의 변경을 다시
   * 뜰 때는 틀린다**: 관리 클론 하나를 여러 PR 이 나눠 쓰므로, 그 사이 다른
   * PR 로 체크아웃되면 옛 리뷰가 엉뚱한 PR 의 diff 를 보여 준다.
   */
  headCommit?: string
  /** 이 하위 경로의 변경만 */
  dir?: string
}

export class ScopeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ScopeError'
  }
}

/**
 * 모순되는 스코프 플래그를 **리뷰 시작 전에** 거부한다.
 * CodeRabbit CLI 도 같은 시점에 거부한다 — 비싼 작업을 시작한 뒤 실패하지 않게.
 */
export function validateScope(flags: ScopeFlags): void {
  if (flags.committed === true && flags.uncommitted === true) {
    throw new ScopeError('--committed 와 --uncommitted 는 함께 쓸 수 없다')
  }
  if (flags.committed === true && flags.includeUntracked === true) {
    throw new ScopeError(
      '--include-untracked 는 --committed 와 함께 쓸 수 없다 (커밋된 변경에는 untracked 가 없다)',
    )
  }
  if (flags.base !== undefined && flags.baseCommit !== undefined) {
    throw new ScopeError('--base 와 --base-commit 는 함께 쓸 수 없다')
  }
  if (flags.uncommitted === true && (flags.base !== undefined || flags.baseCommit !== undefined)) {
    throw new ScopeError('--uncommitted 는 base 지정과 함께 쓸 수 없다 (워킹 트리만 비교한다)')
  }
  if (flags.headCommit !== undefined && flags.baseCommit === undefined) {
    // head 만 주면 base 를 자동 감지하게 되는데, 그러면 "두 커밋 사이"가 아니라
    // "감지된 base 부터 head 까지"가 된다 — 조용히 다른 범위를 보게 된다.
    throw new ScopeError('head 커밋은 base 커밋과 함께 지정해야 한다')
  }
  if (flags.headCommit !== undefined && flags.uncommitted === true) {
    throw new ScopeError('--uncommitted 는 head 커밋 지정과 함께 쓸 수 없다')
  }
}

export type ResolvedScope = {
  kind: 'tracked' | 'committed' | 'uncommitted'
  /** git diff 에 넘긴 리비전 범위. 워킹 트리 비교면 undefined */
  range?: string
  includeUntracked: boolean
  pathspec?: string
}

/** 스코프 플래그를 git 인자로 해석한다. */
export async function resolveScope(cwd: string, flags: ScopeFlags): Promise<ResolvedScope> {
  validateScope(flags)

  const includeUntracked = flags.includeUntracked === true
  const pathspec = flags.dir

  if (flags.uncommitted === true) {
    return {
      kind: 'uncommitted',
      includeUntracked,
      ...(pathspec !== undefined ? { pathspec } : {}),
    }
  }

  // base 결정 (ADR-0003):
  //   --base-commit  → 그 커밋부터
  //   --base <브랜치> → 그 브랜치와의 merge-base 부터
  //   미지정          → 기본 브랜치를 자동 감지해 merge-base 부터.
  //                     CodeRabbit CLI 도 기본 브랜치를 자동 감지하고,
  //                     다르면 --base 로 지정하라고 안내한다.
  let range: string | undefined
  if (flags.baseCommit !== undefined) {
    // 두 점(`A..B`)은 `git diff A B` 와 같다. 세 점을 쓰면 merge-base 부터가
    // 되는데, `baseCommit` 은 리뷰 시점에 이미 merge-base 로 풀린 값이다.
    range =
      flags.headCommit === undefined ? flags.baseCommit : `${flags.baseCommit}..${flags.headCommit}`
  } else {
    const branch = flags.base ?? (await defaultBranch(cwd))
    if (branch !== undefined) {
      // merge-base 를 쓰면 base 가 앞으로 나아가도 이 브랜치의 변경만 남는다.
      const mb = await mergeBase(cwd, branch, 'HEAD')
      // 기본 브랜치 위에 있으면 merge-base 가 HEAD 다. 그때는 워킹 트리만 본다.
      const head = (await git(['rev-parse', 'HEAD'], { cwd }).catch(() => '')).trim()
      if (mb !== undefined && mb !== head) range = mb
    }
  }

  return {
    kind: flags.committed === true ? 'committed' : 'tracked',
    ...(range !== undefined ? { range } : {}),
    includeUntracked,
    ...(pathspec !== undefined ? { pathspec } : {}),
  }
}

const DIFF_ARGS = [
  '--no-color',
  '--no-ext-diff',
  // rename 을 감지해 patchId 가 이름 변경을 인식하게 한다
  '--find-renames',
  '--find-copies',
  // 라인 번호가 정규화에서 버려지므로 컨텍스트는 기본값으로 충분하다
  '--unified=3',
] as const

function withPathspec(args: string[], pathspec: string | undefined): string[] {
  return pathspec === undefined ? args : [...args, '--', pathspec]
}

/** 추적되지 않은 파일 목록 (gitignore 는 존중한다). */
async function untrackedFiles(cwd: string, pathspec: string | undefined): Promise<string[]> {
  const args = ['ls-files', '--others', '--exclude-standard', '-z']
  const out = await git(withPathspec(args, pathspec), { cwd })
  return out.split('\0').filter((s) => s !== '')
}

/**
 * 추적되지 않은 파일을 "새 파일 추가" diff 로 만든다.
 * `git diff --no-index /dev/null <file>` 이 그 역할을 한다.
 */
async function untrackedDiff(cwd: string, files: readonly string[]): Promise<string> {
  const parts: string[] = []
  for (const f of files) {
    // --no-index 는 차이가 있으면 exit 1 이므로 gitAllowFail 로 stdout 을 살린다.
    const out = await gitAllowFail(cwd, ['diff', ...DIFF_ARGS, '--no-index', '/dev/null', f])
    if (out !== '') parts.push(out)
  }
  return parts.join('')
}

/** exit code 1(차이 있음)을 성공으로 취급하고 stdout 을 돌려준다. */
async function gitAllowFail(cwd: string, args: readonly string[]): Promise<string> {
  const { spawn } = await import('node:child_process')
  return new Promise((resolvePromise, reject) => {
    const child = spawn('git', [...args], {
      cwd,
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
      // 0 = 차이 없음, 1 = 차이 있음. 둘 다 정상이다.
      if (code === 0 || code === 1) resolvePromise(stdout)
      else reject(new Error(`git ${args.join(' ')} 실패 (exit ${code}): ${stderr.trim()}`))
    })
  })
}

/** 스코프에 해당하는 diff 를 모아 파싱한다. */
export async function collectDiff(cwd: string, flags: ScopeFlags = {}): Promise<FileDiff[]> {
  return (await collectDiffWithScope(cwd, flags)).files
}

export type CollectedDiff = {
  files: FileDiff[]
  /**
   * 실제로 쓴 스코프.
   *
   * **리뷰가 무엇과 비교했는지 기록해야 나중에 그 diff 를 다시 뜰 수 있다.**
   * 예전에는 `collectDiff` 가 파일만 돌려줘서 `reviews.base_sha` 가 늘 NULL
   * 이었고, 그래서 "이 리뷰가 본 코드를 보여 달라"에 답할 수 없었다 —
   * 대시보드가 diff 를 못 그린 근본 원인이다.
   */
  scope: ResolvedScope
}

/** `collectDiff` 와 같되 **무엇과 비교했는지**도 돌려준다 */
export async function collectDiffWithScope(
  cwd: string,
  flags: ScopeFlags = {},
): Promise<CollectedDiff> {
  const scope = await resolveScope(cwd, flags)
  const chunks: string[] = []

  if (scope.kind === 'uncommitted') {
    // staged + unstaged: HEAD 와 워킹 트리를 비교한다
    chunks.push(
      await gitAllowFail(cwd, withPathspec(['diff', ...DIFF_ARGS, 'HEAD'], scope.pathspec)),
    )
  } else if (scope.kind === 'committed') {
    const range = scope.range ?? 'HEAD~1...HEAD'
    chunks.push(
      await gitAllowFail(cwd, withPathspec(['diff', ...DIFF_ARGS, range], scope.pathspec)),
    )
  } else {
    // tracked: 커밋된 것 + 워킹 트리. range 가 있으면 그 base 부터, 없으면 HEAD 부터.
    if (scope.range !== undefined) {
      const base = scope.range.includes('...') ? scope.range.split('...')[0] : scope.range
      chunks.push(
        await gitAllowFail(
          cwd,
          withPathspec(['diff', ...DIFF_ARGS, base ?? 'HEAD'], scope.pathspec),
        ),
      )
    } else {
      chunks.push(
        await gitAllowFail(cwd, withPathspec(['diff', ...DIFF_ARGS, 'HEAD'], scope.pathspec)),
      )
    }
  }

  if (scope.includeUntracked) {
    const files = await untrackedFiles(cwd, scope.pathspec)
    if (files.length > 0) chunks.push(await untrackedDiff(cwd, files))
  }

  return { files: parseUnifiedDiff(chunks.join('')), scope }
}

/**
 * 스코프의 base 리비전. 워킹 트리 비교(`uncommitted`)면 `HEAD` 다.
 *
 * `range` 는 `abc...def` 이거나 단일 리비전이다. 앞쪽이 base 다.
 */
export function baseOf(scope: ResolvedScope): string {
  if (scope.range === undefined) return 'HEAD'
  return scope.range.includes('...') ? (scope.range.split('...')[0] ?? 'HEAD') : scope.range
}
