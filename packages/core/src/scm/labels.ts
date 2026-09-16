import type { CodeRabbitConfig } from '@veriqo/config'

/**
 * 제안 라벨을 설정으로 좁힌다 (`labeling_instructions` · `mutually_exclusive_groups`).
 *
 * 라벨은 모델이 제안하고 여기서 **설정이 허용한 것만 남긴다.** 순서가 중요하다:
 * 모델에게 "이 목록에서만 골라라"라고 시키는 것으로는 부족하다 — 지시를 어기면
 * 리포에 없는 라벨이 붙고, `gh` 가 실패하거나 더 나쁘게는 라벨이 새로 생긴다.
 */

export type LabelRule = { label: string; instructions: string }

export type ConstrainResult = {
  labels: string[]
  /** 뺀 것과 이유. **조용히 버리지 않는다** */
  dropped: Array<{ label: string; reason: string }>
}

/**
 * 허용 목록과 상호배타 그룹을 적용한다.
 *
 * 상호배타 그룹에서 **선언 순서가 앞선 것을 남긴다.** 스키마 예시가
 * `{ risk: ['critical', 'high', 'medium', 'low'] }` 로 심각도 내림차순이라,
 * 앞선 것을 남기면 위험을 낮춰 잡는 일이 없다. 뒤엣것을 남기면 `critical` 과
 * `low` 가 같이 제안됐을 때 `low` 가 붙는다 — 조용히 위험해지는 쪽이다.
 */
export function constrainLabels(input: {
  suggested: readonly string[]
  allowed?: readonly LabelRule[]
  groups?: Readonly<Record<string, readonly string[]>>
}): ConstrainResult {
  const dropped: ConstrainResult['dropped'] = []
  // 같은 라벨이 두 번 제안될 수 있다. 순서는 제안 순서를 지킨다.
  let kept = [...new Set(input.suggested.map((l) => l.trim()).filter((l) => l !== ''))]

  const allowed = input.allowed ?? []
  if (allowed.length > 0) {
    const set = new Map(allowed.map((r) => [r.label.toLowerCase(), r.label]))
    const next: string[] = []
    for (const l of kept) {
      const canonical = set.get(l.toLowerCase())
      if (canonical === undefined) {
        dropped.push({ label: l, reason: '`labeling_instructions` 의 허용 목록에 없다' })
        continue
      }
      // **설정에 적힌 표기를 쓴다.** 대소문자가 다르면 GitHub 이 새 라벨을 만든다.
      next.push(canonical)
    }
    kept = next
  }

  for (const [group, members] of Object.entries(input.groups ?? {})) {
    const order = new Map(members.map((m, i) => [m.toLowerCase(), i]))
    const inGroup = kept
      .filter((l) => order.has(l.toLowerCase()))
      .sort((a, b) => (order.get(a.toLowerCase()) ?? 0) - (order.get(b.toLowerCase()) ?? 0))
    if (inGroup.length <= 1) continue
    const winner = inGroup[0]
    for (const loser of inGroup.slice(1)) {
      dropped.push({
        label: loser,
        reason: `\`${group}\` 그룹에서 \`${winner}\` 와 함께 쓸 수 없다`,
      })
    }
    const losers = new Set(inGroup.slice(1).map((l) => l.toLowerCase()))
    kept = kept.filter((l) => !losers.has(l.toLowerCase()))
  }

  return { labels: kept, dropped }
}

export function labelRulesFrom(config: CodeRabbitConfig): LabelRule[] {
  return [...(config.reviews?.labeling_instructions ?? [])]
    .filter((r): r is LabelRule => typeof r.label === 'string' && r.label.trim() !== '')
    .map((r) => ({ label: r.label.trim(), instructions: r.instructions ?? '' }))
}

export function exclusiveGroupsFrom(config: CodeRabbitConfig): Record<string, readonly string[]> {
  const raw = config.reviews?.mutually_exclusive_groups ?? {}
  const out: Record<string, readonly string[]> = {}
  for (const [k, v] of Object.entries(raw)) {
    if (Array.isArray(v) && v.length >= 2) out[k] = v.map((x) => String(x))
  }
  return out
}

/** `reviews.auto_apply_labels`. 기본 false — 제안만 한다 */
export function autoApplyLabels(config: CodeRabbitConfig): boolean {
  return config.reviews?.auto_apply_labels === true
}

/** `reviews.auto_assign_reviewers`. 기본 false */
export function autoAssignReviewers(config: CodeRabbitConfig): boolean {
  return config.reviews?.auto_assign_reviewers === true
}
