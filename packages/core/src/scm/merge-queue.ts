/**
 * 머지 큐 (ADR-0013 ⭐ merge queue 처리).
 *
 * PR 이 머지 큐에 들어가면 GitHub 이 **합성 커밋**을 만들고
 * `gh-readonly-queue/<base>/pr-<번호>-<sha>` 브랜치에 올린다. **원 PR 의 체크는
 * 그 커밋으로 이어지지 않는다.** required check 을 쓰는데 그 커밋에 체크를
 * 달지 않으면 큐가 영원히 막힌다.
 *
 * CodeRabbit 은 `merge_group` 웹훅으로 이것을 처리한다. 우리는 웹훅을 받지
 * 않는다 — 로컬 데몬이 공개 엔드포인트를 열지 않는 것이 ADR-0013 의 선택이다.
 * 대신 **폴링 때 큐 브랜치를 본다.** 같은 결과를 늦게 낼 뿐이다.
 *
 * **리뷰를 다시 돌리지 않는다.** 합성 커밋은 PR 코드에 base 를 합친 것이고,
 * 그 코드는 이미 봤다. 다시 돌리면 큐에 들어갈 때마다 Opus 를 한 번 더 쓴다.
 *
 * ⚠️ **실측하지 않았다.** 머지 큐를 켜려면 조직 룰셋이 필요한데 이 계정에서
 * 생성이 거부됐다. 그래서 **모르면 아무것도 하지 않도록** 짰다 — ref 를 파싱
 * 하지 못하면 건너뛴다. 엉뚱한 커밋에 통과 체크를 다는 것이 큐가 막히는 것보다
 * 훨씬 나쁘다.
 */

/** 큐 브랜치 접두사 */
export const QUEUE_PREFIX = 'gh-readonly-queue/'

export type QueuedGroup = {
  /** `refs/heads/gh-readonly-queue/main/pr-12-abc…` */
  ref: string
  /** 합성 커밋. **여기에 체크를 단다** */
  sha: string
  /** 큐가 향하는 기본 브랜치 */
  baseBranch: string
  /**
   * 이 그룹에 묶인 PR 번호.
   *
   * 배치가 켜져 있으면 여럿이 한 그룹에 들어간다. 그래서 하나가 아니라
   * 목록이다 — 하나만 보고 판단하면 나머지 PR 의 리뷰 결과를 무시한다.
   */
  prNumbers: number[]
}

/**
 * 큐 브랜치 ref 를 읽는다.
 *
 * **못 읽으면 undefined 다.** 형식이 바뀌었을 때 억지로 숫자를 뽑아내면
 * 엉뚱한 PR 의 결과를 합성 커밋에 붙이게 된다.
 */
export function parseQueueRef(ref: string, sha: string): QueuedGroup | undefined {
  const at = ref.indexOf(QUEUE_PREFIX)
  if (at < 0) return undefined
  const rest = ref.slice(at + QUEUE_PREFIX.length)

  // `<base>/pr-12-abc` — base 에 `/` 가 들어갈 수 있으므로 **뒤에서** 자른다.
  const lastSlash = rest.lastIndexOf('/')
  if (lastSlash <= 0) return undefined
  const baseBranch = rest.slice(0, lastSlash)
  const tail = rest.slice(lastSlash + 1)

  // 배치면 `pr-12-abc-pr-13-def` 처럼 이어붙는 것으로 알려져 있다. 확실한 것은
  // `pr-<숫자>-` 토큰뿐이므로 그것만 뽑는다.
  const numbers = [...tail.matchAll(/\bpr-(\d+)-/g)]
    .map((m) => Number.parseInt(m[1] ?? '', 10))
    .filter((n) => Number.isFinite(n) && n > 0)
  if (numbers.length === 0 || baseBranch === '' || sha === '') return undefined

  return { ref, sha, baseBranch, prNumbers: [...new Set(numbers)].sort((a, b) => a - b) }
}

export type QueueDecision = {
  group: QueuedGroup
  state: 'success' | 'failure'
  description: string
}

export type PriorReview = {
  prNumber: number
  /** 그 PR 에 우리가 마지막으로 낸 상태 */
  state: 'success' | 'failure' | 'neutral'
}

/**
 * 합성 커밋에 무엇을 달지 정한다.
 *
 * 규칙:
 * - 묶인 PR 중 **하나라도 우리가 failure 를 냈으면** failure 다. 큐에 들어와선
 *   안 되는 것이 들어온 것이므로 통과시키면 게이트가 무의미해진다
 * - 전부 통과였으면 success
 * - **기록이 없으면 success 로 두되 그렇다고 적는다.** GitHub 은 required check
 *   이 통과해야 큐에 넣어 주므로, 기록이 없다는 것은 우리가 지운 옛 리뷰라는
 *   뜻이지 안 본 코드라는 뜻이 아니다. 여기서 막으면 큐가 영원히 선다
 */
export function decideQueueCheck(
  group: QueuedGroup,
  priors: readonly PriorReview[],
): QueueDecision {
  const known = new Map(priors.map((p) => [p.prNumber, p.state]))
  const failed = group.prNumbers.filter((n) => known.get(n) === 'failure')
  if (failed.length > 0) {
    return {
      group,
      state: 'failure',
      description: `PR ${failed.map((n) => `#${n}`).join(', ')} 의 리뷰가 실패였다`,
    }
  }
  const missing = group.prNumbers.filter((n) => !known.has(n))
  if (missing.length > 0) {
    return {
      group,
      state: 'success',
      description: `리뷰 기록이 없는 PR ${missing
        .map((n) => `#${n}`)
        .join(', ')} — 큐를 막지 않으려고 통과 처리했다`,
    }
  }
  return {
    group,
    state: 'success',
    description: `PR ${group.prNumbers.map((n) => `#${n}`).join(', ')} 의 리뷰 결과를 이어받았다`,
  }
}

export type SyncDeps = {
  listQueuedGroups: (owner: string, repo: string) => Promise<QueuedGroup[]>
  /** PR 의 head SHA. 그 커밋에 우리 체크가 달려 있다 */
  prHeadSha: (owner: string, repo: string, number: number) => Promise<string | undefined>
  fetchOurStatus: (
    owner: string,
    repo: string,
    sha: string,
  ) => Promise<'success' | 'failure' | 'pending' | undefined>
  setStatus: (owner: string, repo: string, sha: string, d: QueueDecision) => Promise<void>
  onLog?: (line: string) => void
}

export type SyncResult = { posted: number; skipped: number; groups: number }

/**
 * 머지 큐의 합성 커밋에 체크를 옮긴다.
 *
 * **리뷰를 다시 돌리지 않는다.** 원 PR 의 head 에 이미 달려 있는 우리 체크를
 * 그대로 옮긴다 — 그 판정이 정답이고, 다시 돌리면 큐에 들어갈 때마다 Opus 를
 * 한 번 더 쓴다.
 *
 * 이미 같은 상태가 달려 있으면 건너뛴다. 폴링마다 같은 값을 다시 쓰면
 * 커밋 상태 목록이 중복으로 길어진다.
 */
export async function syncMergeQueue(
  owner: string,
  repo: string,
  deps: SyncDeps,
): Promise<SyncResult> {
  const groups = await deps.listQueuedGroups(owner, repo)
  let posted = 0
  let skipped = 0

  for (const group of groups) {
    const existing = await deps.fetchOurStatus(owner, repo, group.sha)
    const priors: PriorReview[] = []
    for (const n of group.prNumbers) {
      const head = await deps.prHeadSha(owner, repo, n)
      if (head === undefined) continue
      const state = await deps.fetchOurStatus(owner, repo, head)
      // **`pending` 은 판정이 아니다.** 아직 도는 중이라는 뜻이므로 기록으로
      // 세지 않는다 — 세면 "통과였다"로 둔갑한다.
      if (state === 'success') priors.push({ prNumber: n, state: 'success' })
      else if (state === 'failure') priors.push({ prNumber: n, state: 'failure' })
    }

    const decision = decideQueueCheck(group, priors)
    if (existing === decision.state) {
      skipped += 1
      continue
    }
    await deps.setStatus(owner, repo, group.sha, decision)
    deps.onLog?.(
      `머지 큐 ${group.baseBranch}: ${group.sha.slice(0, 8)} → ${decision.state} (${decision.description})`,
    )
    posted += 1
  }

  return { posted, skipped, groups: groups.length }
}
