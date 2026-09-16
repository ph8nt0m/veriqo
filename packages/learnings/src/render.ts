import type { Learning } from './record.js'

/**
 * learning 을 사람과 모델에게 보여 준다 (ADR-0008).
 *
 * 두 독자가 다르다:
 * - **사람** — "Learnings Added" 접이식 섹션. 행동이 바뀐 사실을 명시한다
 * - **모델** — 리뷰 프롬프트의 규약 블록
 */

export const LEARNINGS_ADDED_TITLE = '🧠 Learnings Added'

export type AddedLearning = {
  text: string
  filePattern?: string
  /** PR 한정이면 그 번호. 사용자가 "왜 다른 PR 에서 안 먹지"를 묻기 전에 말한다 */
  prScopedTo?: number
  /** 승인 대기 중이면 며칠 남았나 */
  pendingDays?: number
  /** 마스킹된 자격증명 종류 */
  masked?: readonly string[]
}

/**
 * "Learnings Added" 접이식 섹션.
 *
 * **행동이 바뀐 사실을 명시한다.** 저장했다고만 하면 사용자는 언제부터
 * 적용되는지 모른다 — PR 한정인지, 며칠 기다려야 하는지가 그 답이다.
 */
export function renderLearningsAdded(added: readonly AddedLearning[]): string {
  if (added.length === 0) return ''

  const lines: string[] = []
  for (const a of added) {
    lines.push(`- ${a.text}`)
    const notes: string[] = []
    if (a.filePattern !== undefined && a.filePattern !== '') {
      notes.push(`\`${a.filePattern}\` 에만 적용`)
    }
    if (a.prScopedTo !== undefined) {
      notes.push(`**지금은 이 PR(#${a.prScopedTo})에만** — 머지되면 리포 전역으로 올라간다`)
    }
    if (a.pendingDays !== undefined && a.pendingDays > 0) {
      notes.push(`승인 대기 ${a.pendingDays}일 뒤 자동 적용`)
    } else if (a.prScopedTo === undefined) {
      notes.push('**다음 리뷰부터 적용된다**')
    }
    if (a.masked !== undefined && a.masked.length > 0) {
      // 조용히 지우지 않는다 — 사용자가 쓴 텍스트가 바뀌었다는 사실을 말한다.
      notes.push(`자격증명을 가렸다 (${[...new Set(a.masked)].join(', ')})`)
    }
    if (notes.length > 0) lines.push(`  - ${notes.join(' · ')}`)
  }

  return [
    '<details>',
    `<summary>${LEARNINGS_ADDED_TITLE} (${added.length})</summary>`,
    '',
    ...lines,
    '',
    '대시보드에서 고치거나 지울 수 있다.',
    '',
    '</details>',
  ].join('\n')
}

/**
 * 리뷰 프롬프트에 넣을 규약 블록.
 *
 * **path instructions 가 learnings 보다 우선한다** (ADR-0008). 둘이 충돌할 때
 * 학습이 무시되는 것처럼 보이는 흔한 원인인데, 그 사실을 프롬프트에 적어
 * 모델이 우선순위를 알게 한다 — 안 적으면 모델이 임의로 고른다.
 */
export function renderLearningsBlock(
  learnings: readonly Pick<Learning, 'text' | 'filePattern'>[],
): string {
  if (learnings.length === 0) return ''
  const lines = learnings.map((l) =>
    l.filePattern === undefined || l.filePattern === ''
      ? `- ${l.text}`
      : `- (\`${l.filePattern}\`) ${l.text}`,
  )
  return [
    '## 이 리포의 규약 (learnings)',
    '',
    '사용자가 직접 말한 규약이다. 이것을 어기는 코드는 지적하라.',
    '**단, path instructions 와 충돌하면 path instructions 를 따른다.**',
    '',
    ...lines,
  ].join('\n')
}

/** 대시보드·CSV 가 쓰는 한 줄 요약 */
export function learningSummary(l: Learning): string {
  const where = l.filePattern === undefined || l.filePattern === '' ? '리포 전체' : l.filePattern
  return `${l.text} (${where} · ${l.status} · 사용 ${l.usageCount}회)`
}
