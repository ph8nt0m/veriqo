/**
 * Issue Enrichment (ADR-0019 Part 1).
 *
 * **출력 마크다운 형식은 커스터마이즈할 수 없다.** CodeRabbit 이 정한 형식을
 * 그대로 쓴다 — 사용자가 이 코멘트를 스크립트로 파싱하고 있을 수 있고,
 * 형식이 우리 취향으로 바뀌면 그것이 깨진다.
 *
 * `## 🔗 Similar Issues` + `**Possible Duplicates**` / `**Related Issues**`
 * `## 🔗 Related PRs` (`#123 - 제목 [merged|open|closed]`)
 * `## 👤 Suggested Assignees` (`- [@user](url)`)
 */

export type IssueRef = {
  number: number
  title: string
  url: string
  /** 중복 가능성이 높은가. `**Possible Duplicates**` 로 간다 */
  duplicate?: boolean
}

export type PrRef = {
  number: number
  title: string
  state: 'merged' | 'open' | 'closed'
}

export type Assignee = {
  login: string
  url: string
  /** 왜 이 사람인가. 화면에는 안 나가지만 감사 로그에 남긴다 */
  reason?: string
}

export type EnrichInput = {
  similar: readonly IssueRef[]
  relatedPrs: readonly PrRef[]
  assignees: readonly Assignee[]
  /** 붙일 라벨. `auto_apply_labels` 가 꺼져 있으면 제안만 한다 */
  labels?: readonly string[]
  labelsApplied?: boolean
}

export const ENRICH_MARKER = '<!-- veriqo:enrich:v1 -->'

/**
 * enrichment 코멘트를 그린다.
 *
 * **아무것도 없으면 빈 문자열이다.** 섹션 제목만 있고 내용이 없는 코멘트를
 * 달면 이슈마다 쓸모없는 알림이 생긴다 — 그러면 사용자가 봇을 끈다.
 */
export function renderEnrichment(input: EnrichInput): string {
  const dupes = input.similar.filter((i) => i.duplicate === true)
  const related = input.similar.filter((i) => i.duplicate !== true)
  const sections: string[] = []

  if (input.similar.length > 0) {
    const body: string[] = ['## 🔗 Similar Issues', '']
    if (dupes.length > 0) {
      body.push('**Possible Duplicates**', '')
      for (const i of dupes) body.push(issueLine(i))
      body.push('')
    }
    if (related.length > 0) {
      body.push('**Related Issues**', '')
      for (const i of related) body.push(issueLine(i))
      body.push('')
    }
    sections.push(body.join('\n').trimEnd())
  }

  if (input.relatedPrs.length > 0) {
    sections.push(['## 🔗 Related PRs', '', ...input.relatedPrs.map(prLine)].join('\n'))
  }

  if (input.assignees.length > 0) {
    sections.push(
      [
        '## 👤 Suggested Assignees',
        '',
        ...input.assignees.map((a) => `- [@${a.login}](${a.url})`),
      ].join('\n'),
    )
  }

  if (input.labels !== undefined && input.labels.length > 0) {
    sections.push(
      [
        '## 🏷️ Labels',
        '',
        // **붙였는지 제안인지 구분해 말한다.** 사용자가 라벨이 붙은 줄 알고
        // 기다리면 안 된다.
        input.labelsApplied === true
          ? `적용했다: ${input.labels.map((l) => `\`${l}\``).join(', ')}`
          : `제안: ${input.labels.map((l) => `\`${l}\``).join(', ')} (\`auto_apply_labels\` 가 꺼져 있어 붙이지 않았다)`,
      ].join('\n'),
    )
  }

  if (sections.length === 0) return ''
  return [...sections, '', ENRICH_MARKER].join('\n\n')
}

function issueLine(i: IssueRef): string {
  return `- [#${i.number}](${i.url}) - ${i.title}`
}

function prLine(p: PrRef): string {
  return `- #${p.number} - ${p.title} [${p.state}]`
}

/** 우리가 단 enrichment 코멘트인가. 갱신할 때 찾는다 */
export function isEnrichment(body: string): boolean {
  return body.includes(ENRICH_MARKER)
}

export type UpdateDecision =
  | { action: 'create' }
  | { action: 'update'; commentId: number }
  | { action: 'skip'; why: string }

export type UpdateInput = {
  body: string
  /** 이미 달린 우리 코멘트 */
  existing?: { id: number; body: string }
  /** enrichment 가 켜져 있나 */
  enabled: boolean
}

/**
 * 새로 달지 갱신할지 정한다.
 *
 * **내용이 같으면 건드리지 않는다.** 이슈를 편집할 때마다 코멘트를 다시 쓰면
 * 구독자에게 알림이 가고, 바뀐 것이 없는데 알림만 온다.
 */
export function decideUpdate(input: UpdateInput): UpdateDecision {
  if (!input.enabled) return { action: 'skip', why: 'enrichment 가 꺼져 있다' }
  if (input.body.trim() === '') {
    return { action: 'skip', why: '붙일 내용이 없다 — 빈 코멘트를 달지 않는다' }
  }
  if (input.existing === undefined) return { action: 'create' }
  if (input.existing.body.trim() === input.body.trim()) {
    return { action: 'skip', why: '내용이 같다 — 알림만 보내지 않는다' }
  }
  return { action: 'update', commentId: input.existing.id }
}

export type LabelRule = { label: string; instructions: string }

export type LabelDecision = {
  apply: string[]
  /** 붙이지 않고 제안만 하는 것 */
  suggest: string[]
}

/**
 * 라벨 적용 판정.
 *
 * `auto_apply_labels` 가 꺼져 있으면 **제안만 한다.** 라벨은 다른 자동화의
 * 트리거인 경우가 많아서, 우리가 임의로 붙이면 남의 워크플로가 돈다.
 */
export function decideLabels(input: {
  chosen: readonly string[]
  autoApply: boolean
  /** 이미 붙어 있는 라벨. 다시 붙이지 않는다 */
  existing?: readonly string[]
}): LabelDecision {
  const have = new Set(input.existing ?? [])
  const fresh = input.chosen.filter((l) => !have.has(l))
  return input.autoApply ? { apply: fresh, suggest: [] } : { apply: [], suggest: fresh }
}

/**
 * 라벨이 auto-planning 을 트리거하나 (ADR-0019).
 *
 * **라벨이 새로 붙었을 때만** 트리거한다. 이미 붙어 있던 라벨로 매번
 * 플래닝을 돌리면, 이슈를 편집할 때마다 5~10분짜리 작업이 시작된다.
 */
export function triggersPlanning(input: {
  added: readonly string[]
  configured: readonly string[]
  enabled: boolean
}): { trigger: boolean; why: string } {
  if (!input.enabled) return { trigger: false, why: 'auto planning 이 꺼져 있다' }
  if (input.configured.length === 0) {
    return { trigger: false, why: '트리거 라벨이 설정되지 않았다' }
  }
  const hit = input.added.find((l) => input.configured.includes(l))
  return hit === undefined
    ? { trigger: false, why: '새로 붙은 라벨 중 트리거가 없다' }
    : { trigger: true, why: `\`${hit}\` 라벨이 붙었다` }
}
