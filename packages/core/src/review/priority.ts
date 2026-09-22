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

/** 크기 벌점의 상한. 이보다 더 미루지 않는다 — 큰 PR 도 결국 돌아야 한다 */
export const MAX_SIZE_PENALTY_MS = 20 * 60 * 1000

/**
 * 변경이 클수록 자리를 **늦게** 받게 하는 벌점 (ms).
 *
 * 실측 (2026-09-22, 성공 72건): 푸시부터 게시까지 중앙값 18.2분인데 상위 10% 는
 * 38.9분, 최대 55.5분이었다. 그 꼬리의 대부분이 **대기**다 (55.5분 = 대기 34.3 + 실행
 * 21.2). 자리는 도착 순서로 나가므로, 1파일짜리 CI 변경이 49파일 릴리스 PR 뒤에서
 * 기다린다 — 짧은 리뷰 여럿이 긴 리뷰 하나에 막히면 평균 대기가 크게 늘어난다.
 *
 * **도착 순서를 버리지는 않는다.** 벌점은 도착 시각에 더해지므로, 먼저 온 큰 PR 은
 * 나중에 온 작은 PR 보다 최대 20분까지만 밀린다. 그 시간이 지나면 다시 앞에 선다 —
 * 순수 짧은 작업 우선(SJF)이 큰 PR 을 영구히 굶기는 것을 막는다.
 *
 * 기준은 바뀐 줄 수다. 실측으로 16줄 PR 은 1~7분, 1500줄 PR 은 27~35분 걸렸다.
 * 100줄을 1분으로 환산한다.
 */
export function sizePenaltyMs(
  files: ReadonlyArray<{ hunks: ReadonlyArray<{ lines: unknown[] }> }>,
): number {
  let lines = 0
  for (const f of files) for (const h of f.hunks) lines += h.lines.length
  return Math.min(MAX_SIZE_PENALTY_MS, Math.round((lines / 100) * 60_000))
}
