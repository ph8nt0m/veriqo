import type { Learning } from './record.js'
import { isApplicable } from './record.js'

/**
 * 이 리뷰에 쓸 learning 을 고른다 (ADR-0008).
 *
 * **왜 빠졌는지를 함께 돌려준다.** "내 learning 이 안 먹는다"가 CodeRabbit
 * 사용자의 흔한 질문이고, 그때 답할 것이 없으면 사용자는 설정을 헤맨다.
 */

export type SelectInput = {
  learnings: readonly Learning[]
  prNumber?: number
  files?: readonly string[]
  now: number
  approvalDelayDays: number
  /** 프롬프트에 넣을 최대 개수 */
  limit?: number
}

export type Selection = {
  /** 프롬프트에 들어갈 것 */
  selected: Learning[]
  /** 빠진 것과 이유 */
  excluded: Array<{ id: number; text: string; reason: string }>
}

/**
 * 프롬프트에 넣는 최대 개수.
 *
 * 상한이 필요한 이유: learning 은 캐시 프리픽스의 일부라 무한히 늘면 매 리뷰의
 * 입력 토큰이 늘고, 200개짜리 규약 목록은 모델이 실제로 따르지도 않는다.
 */
export const MAX_PROMPT_LEARNINGS = 60

export function selectLearnings(input: SelectInput): Selection {
  const selected: Learning[] = []
  const excluded: Selection['excluded'] = []
  const limit = input.limit ?? MAX_PROMPT_LEARNINGS

  // **많이 쓰인 것을 먼저 넣는다.** 상한에 걸려 잘릴 때 버려지는 쪽이 한 번도
  // 안 쓰인 규약이어야 한다. 동점은 id 로 잘라 결정론을 지킨다 — 프롬프트
  // 프리픽스가 흔들리면 캐시 히트율이 0 이 된다.
  const ordered = [...input.learnings].sort((a, b) =>
    b.usageCount !== a.usageCount ? b.usageCount - a.usageCount : a.id - b.id,
  )

  for (const l of ordered) {
    const verdict = isApplicable({
      learning: l,
      now: input.now,
      approvalDelayDays: input.approvalDelayDays,
      ...(input.prNumber !== undefined ? { prNumber: input.prNumber } : {}),
      ...(input.files !== undefined ? { files: input.files } : {}),
    })
    if (!verdict.apply) {
      excluded.push({ id: l.id, text: l.text, reason: verdict.reason })
      continue
    }
    if (selected.length >= limit) {
      excluded.push({ id: l.id, text: l.text, reason: `프롬프트 상한 ${limit}개를 넘었다` })
      continue
    }
    selected.push(l)
  }

  return { selected, excluded }
}

/**
 * 고른 learning 을 리뷰 프롬프트의 룰로 바꾼다.
 *
 * `priority: 1` — **path instructions(0) 보다 뒤다** (ADR-0008).
 */
export function toRuleEntries(
  selected: readonly Learning[],
): Array<{ source: string; text: string; scope?: string; priority: number }> {
  return selected.map((l) => ({
    source: `learning:${l.id}`,
    text: l.text,
    priority: 1,
    ...(l.filePattern !== undefined && l.filePattern !== '' ? { scope: l.filePattern } : {}),
  }))
}
