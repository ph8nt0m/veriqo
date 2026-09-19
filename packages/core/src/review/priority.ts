import { AsyncLocalStorage } from 'node:async_hooks'

/**
 * 모델 세션 자리의 **줄 순서** — 먼저 들어온 PR 이 먼저 끝나게.
 *
 * 계정 전체의 세션 자리(`DEVIN_SLOTS`)는 부른 순서대로 나눠 줬다. 자리가 꽉 찬
 * 상태에서는 그 순서가 나쁘다: 거의 끝난 PR 의 검증 세션이, 방금 들어온 PR 의
 * 본 리뷰 세션(25~35분) 뒤에 선다. 먼저 온 PR 이 뒤에 온 PR 의 리뷰가 끝날
 * 때까지 기다리게 되고, 모든 PR 이 다 같이 늦어진다.
 *
 * 그래서 세션마다 **그 PR 이 줄에 선 시각**을 들고 다니게 하고, 자리는 그 시각이
 * 이른 순서로 준다. 호출 경로(리뷰·체크·워크스루·검증)마다 인자로 넘기지 않고
 * 비동기 문맥으로 흘린다 — 경로 하나라도 빠뜨리면 그 세션만 새치기를 당한다.
 */

const queuedAt = new AsyncLocalStorage<number>()

/** `fn` 안에서 뜨는 세션은 `at`(epoch ms)에 줄을 선 것으로 친다 */
export function withQueuePriority<T>(at: number, fn: () => Promise<T>): Promise<T> {
  return queuedAt.run(at, fn)
}

/**
 * 지금 문맥의 줄 순서. 작을수록 앞이다.
 *
 * 문맥이 없으면(CLI 단발 실행·대시보드) **지금**이다 — 이미 줄에 선 PR 들
 * 뒤에 선다.
 */
export function queuePriority(): number {
  return queuedAt.getStore() ?? Date.now()
}
