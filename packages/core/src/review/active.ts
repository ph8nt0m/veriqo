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
}

const active = new Map<number, ActiveReview & { controller: AbortController }>()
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
    .map(({ id, repoId, startedAt }) => ({ id, repoId, startedAt }))
    .sort((a, b) => a.startedAt - b.startedAt)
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

/** 도는 리뷰가 다 끝나기를 기다린다 */
export async function waitForReviews(pollMs = 1000): Promise<void> {
  while (active.size > 0) await new Promise((r) => setTimeout(r, pollMs))
}
