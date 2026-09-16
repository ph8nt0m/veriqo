import type { Category } from '@veriqo/core'

/**
 * 시간 경과 감쇠 (ADR-0008 §5, Greptile 차용).
 *
 * **반복 무시되는 카테고리는 조용해져야 한다.** 같은 종류의 지적을 열 번
 * 무시했는데 열한 번째도 같은 목소리로 올라오면, 사용자는 도구를 끄거나
 * 전부를 무시하게 된다 — 후자가 더 나쁘다. 진짜 결함까지 같이 묻힌다.
 *
 * 완전 제거가 아니라 **확신을 낮춰 게시 임계 아래로 내린다.** finding 은
 * 그대로 만들어지고 보류 목록에 남으므로 `--all` 로 볼 수 있다.
 */

/** 감쇠 창. 이보다 오래된 무시는 세지 않는다 */
export const DECAY_WINDOW_DAYS = 21

/** 감쇠가 시작되는 무시 횟수. 한두 번은 취향이지 패턴이 아니다 */
export const DECAY_MIN_DISMISSALS = 3

/** 한 번 무시당 깎는 확신. 누적된다 */
export const DECAY_PER_DISMISSAL = 0.05

/**
 * 아무리 무시해도 이 아래로는 안 내려간다.
 *
 * 0 까지 내리면 그 카테고리가 **영구히 침묵한다.** 무시가 잦았던 영역에서
 * 진짜 critical 이 나와도 못 보게 되는데, 그것이 감쇠로 얻는 조용함보다
 * 훨씬 비싸다.
 */
export const DECAY_FLOOR = 0.6

export type DismissalEvent = {
  category: Category
  /** epoch 초 */
  at: number
}

export type DecayMap = ReadonlyMap<Category, number>

/**
 * 카테고리별 확신 감쇠량을 센다.
 *
 * 돌려주는 값은 **빼야 할 양**이다 (0 이면 감쇠 없음).
 */
export function decayByCategory(
  events: readonly DismissalEvent[],
  now: number,
  windowDays = DECAY_WINDOW_DAYS,
): DecayMap {
  const cutoff = now - windowDays * 86_400
  const counts = new Map<Category, number>()
  for (const e of events) {
    // **창 밖은 세지 않는다.** 6개월 전에 무시한 것으로 오늘의 지적을 깎으면
    // 사용자가 마음을 바꿔도 되돌아오지 않는다.
    if (e.at < cutoff) continue
    counts.set(e.category, (counts.get(e.category) ?? 0) + 1)
  }

  const out = new Map<Category, number>()
  for (const [category, n] of counts) {
    if (n < DECAY_MIN_DISMISSALS) continue
    out.set(category, (n - DECAY_MIN_DISMISSALS + 1) * DECAY_PER_DISMISSAL)
  }
  return out
}

/** 감쇠를 적용한 확신. 바닥 아래로 내려가지 않는다 */
export function decayedConfidence(confidence: number, category: Category, decay: DecayMap): number {
  const amount = decay.get(category)
  if (amount === undefined) return confidence
  return Math.max(DECAY_FLOOR, confidence - amount)
}

/** 감쇠가 걸린 카테고리를 사람이 읽는 줄로. **조용해진 이유를 말한다** */
export function decayNote(decay: DecayMap): string | undefined {
  if (decay.size === 0) return undefined
  const parts = [...decay.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([c, amount]) => `${c} −${Math.round(amount * 100)}%`)
  return `최근 ${DECAY_WINDOW_DAYS}일간 반복 무시로 확신을 낮췄다: ${parts.join(', ')}`
}
