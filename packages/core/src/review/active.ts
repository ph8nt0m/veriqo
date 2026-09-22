/**
 * 이 프로세스에서 돌고 있는 리뷰 — 취소와 재시작 대기를 위해.
 *
 * 운영하며 불편했던 것 둘을 여기서 푼다.
 *
 * - **리뷰 하나를 취소할 방법이 없었다.** 데몬을 통째로 재시작해야 했고, 그러면
 *   취소하고 싶지 않은 리뷰까지 끊겼다.
 * - **새 코드를 반영하려면 도는 리뷰가 끝나기를 사람이 기다렸다가 재시작했다.**
 *   한 세션 리뷰는 중간에 끊으면 그 세션이 통째로 버려진다.
 */

export type ActiveReview = {
  id: number
  repoId: string
  /** epoch ms */
  startedAt: number
  /** 이 리뷰가 보고 있는 PR 번호. 없으면 PR 리뷰가 아니다 */
  prNumber?: number
  /** 이 리뷰가 보고 있는 head 커밋. 새 푸시가 왔는지 이것으로 판단한다 */
  headSha?: string
}

const active = new Map<number, ActiveReview & { controller: AbortController }>()
/**
 * 모델 작업이 끝난 뒤의 **게시까지** 포함한 처리 수.
 *
 * `active` 는 `runReview` 가 도는 동안만 차 있다. 그런데 워크스루·인라인·상태 체크는
 * 그 **뒤에** 올라간다. 재시작이 `active` 만 보고 내려가면 그 사이가 잘린다 —
 * 실측(2026-09-20 23:56): acme-infra#101 이 finding 3개를 찾고 게이트를 지난 직후
 * 데몬이 내려가, PR 의 상태 체크가 `pending` 으로 남고(필수 체크면 머지가 막힌다)
 * 처리 기록이 없어 새 데몬이 같은 head 를 처음부터 다시 리뷰했다.
 */
let pending = 0
let draining = false

/** 리뷰를 기록한다. 끝나면 돌려받은 함수를 부른다 */
export function trackReview(r: ActiveReview, controller: AbortController): () => void {
  active.set(r.id, { ...r, controller })
  return () => {
    active.delete(r.id)
  }
}

/** 지금 돌고 있는 리뷰. 시작 순서대로 */
export function activeReviews(): ActiveReview[] {
  return [...active.values()]
    .map(({ id, repoId, startedAt, prNumber, headSha }) => ({
      id,
      repoId,
      startedAt,
      ...(prNumber !== undefined ? { prNumber } : {}),
      ...(headSha !== undefined ? { headSha } : {}),
    }))
    .sort((a, b) => a.startedAt - b.startedAt)
}

/**
 * **낡은 head 를 보고 있는 리뷰를 끊는다.** 끊은 리뷰의 id 를 돌려준다.
 *
 * 같은 PR 의 리뷰는 한 번에 하나만 돈다(작업 트리가 하나다). 그래서 새 푸시는
 * 앞 리뷰가 끝나기를 기다렸는데, 그 앞 리뷰는 **이미 폐기된 커밋**을 보고 있다.
 *
 * 실측 (2026-09-22, acme-app#131): 18:20 푸시의 리뷰가 40분 상한까지 돌았고,
 * 19:23 에 온 다음 푸시는 그것이 19:52 에 끝날 때까지 **30분을 기다렸다.** 그
 * 30분 동안 돌던 리뷰의 결과는 어차피 버릴 것이었다 — 누구도 그 커밋을 보지
 * 않는다. Devin 자리는 3/8 로 비어 있었다.
 *
 * 끊는 대상을 좁게 잡는다: **같은 PR** 이고 **head 가 다른** 것만이다. head 를
 * 모르는 리뷰는 건드리지 않는다 — 무엇을 보고 있는지 모르면 끊을 근거도 없다.
 */
export function supersedeReview(repoId: string, prNumber: number, headSha: string): number[] {
  const out: number[] = []
  for (const r of active.values()) {
    if (r.repoId !== repoId || r.prNumber !== prNumber) continue
    if (r.headSha === undefined || r.headSha === headSha) continue
    r.controller.abort()
    out.push(r.id)
  }
  return out
}

/**
 * 게시까지 포함한 처리 하나를 기록한다. 끝나면 돌려받은 함수를 부른다.
 *
 * 재시작 대기(`waitForReviews`)가 이것까지 기다린다. 취소(`cancelReview`)의 대상은
 * 아니다 — 취소는 모델 세션을 끊는 것이고, 게시는 끊을 것이 없다.
 */
export function trackWork(): () => void {
  pending += 1
  let done = false
  return () => {
    if (done) return
    done = true
    pending -= 1
  }
}

/** 게시까지 남은 처리 수. 관측·테스트용 */
export function pendingWork(): number {
  return pending
}

/** 리뷰 하나를 취소한다. 돌고 있지 않으면 false */
export function cancelReview(id: number): boolean {
  const r = active.get(id)
  if (r === undefined) return false
  r.controller.abort()
  return true
}

/**
 * **새 리뷰를 시작하지 않는다.** 도는 리뷰는 끝까지 돈다.
 *
 * 종료(`beginShutdown`)와 다르다 — 종료는 도는 세션까지 끊는다.
 */
export function beginDrain(): void {
  draining = true
}

export function isDraining(): boolean {
  return draining
}

/** 도는 리뷰와 **그 결과의 게시**가 다 끝나기를 기다린다 */
export async function waitForReviews(pollMs = 1000): Promise<void> {
  while (active.size > 0 || pending > 0) await new Promise((r) => setTimeout(r, pollMs))
}
