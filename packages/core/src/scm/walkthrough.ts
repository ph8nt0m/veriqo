import type { CodeRabbitConfig } from '@veriqo/config'
import { type Finding, SEVERITY_BADGE, type Severity, severityRank } from '../finding.js'
import { sortForDisplay, stripHtmlComments, walkthroughMarker } from './render.js'

/**
 * Walkthrough 11 섹션 (ADR-0007 · research/02 §1-2).
 *
 * 섹션마다 **독립 토글**이 있고 기본값이 다르다. 여기서 하는 일은 이미 계산된
 * 데이터를 배치하는 것뿐이다 — 내용 생성(요약·다이어그램·라벨)은 별개 단계다.
 * 렌더와 생성을 섞으면 토글 동작을 테스트할 수 없다.
 *
 * `profile` 은 finding 을 **버리지 않는다.** `quiet` 은 인라인에서 접힌 섹션으로
 * **옮긴다** (ADR-0009). 게이트(버림)와 profile(재배치)은 다른 것이다.
 */

export type ReviewEffort = {
  /** 1~5. `estimate_code_review_effort` */
  score: 1 | 2 | 3 | 4 | 5
  /** 분 추정치. 점수와 별개로 존재한다 (guides/data-export) */
  minutes?: number
  rationale?: string
}

/** 관련 변경 행을 통합한 요약. "소스 1 + 로컬라이제이션 27 → 2행" */
export type ChangedFilesRow = {
  /** 이 행이 대표하는 파일들 */
  files: string[]
  summary: string
}

export type WalkthroughData = {
  highLevelSummary?: string
  changedFilesSummary?: ChangedFilesRow[]
  /** Mermaid 소스. 여러 개 가능 */
  sequenceDiagrams?: string[]
  effort?: ReviewEffort
  relatedIssues?: Array<{ ref: string; title: string; why: string }>
  /** `Closes #123` 의 갭 분석 */
  linkedIssueAssessment?: Array<{ ref: string; addressed: boolean; gap?: string }>
  relatedPrs?: Array<{ ref: string; title: string; why: string }>
  suggestedLabels?: string[]
  suggestedReviewers?: Array<{ login: string; reason: string }>
  /** 스킵·중단 이유. `review_status` */
  reviewStatus?: string[]
  /** 변경셋으로 생성한 시. `poem` 기본 **false** */
  poem?: string
  /** 리뷰 진행 중 플레이스홀더. `in_progress_fortune` 기본 true */
  fortune?: string
}

export type Profile = 'quiet' | 'chill' | 'assertive'

export function profileOf(config: CodeRabbitConfig): Profile {
  const p = config.reviews?.profile
  return p === 'quiet' || p === 'assertive' ? p : 'chill'
}

/**
 * 섹션 토글. 스키마 기본값을 그대로 쓴다 (research/03).
 *
 * `poem` 만 기본 false 다 — 문서 본문은 true 라고 적었지만 **스키마가 false** 이고
 * 스키마가 정본이다 (ADR-0006).
 */
export type SectionToggles = {
  highLevelSummary: boolean
  highLevelSummaryInWalkthrough: boolean
  changedFilesSummary: boolean
  sequenceDiagrams: boolean
  estimateEffort: boolean
  relatedIssues: boolean
  assessLinkedIssues: boolean
  relatedPrs: boolean
  suggestedLabels: boolean
  suggestedReviewers: boolean
  reviewStatus: boolean
  poem: boolean
  fortune: boolean
  collapse: boolean
}

const bool = (v: boolean | undefined, dflt: boolean): boolean => v ?? dflt

export function togglesFrom(config: CodeRabbitConfig): SectionToggles {
  const r = config.reviews ?? {}
  return {
    highLevelSummary: bool(r.high_level_summary, true),
    highLevelSummaryInWalkthrough: bool(r.high_level_summary_in_walkthrough, false),
    changedFilesSummary: bool(r.changed_files_summary, true),
    sequenceDiagrams: bool(r.sequence_diagrams, true),
    estimateEffort: bool(r.estimate_code_review_effort, true),
    relatedIssues: bool(r.related_issues, true),
    assessLinkedIssues: bool(r.assess_linked_issues, true),
    relatedPrs: bool(r.related_prs, true),
    suggestedLabels: bool(r.suggested_labels, true),
    suggestedReviewers: bool(r.suggested_reviewers, true),
    reviewStatus: bool(r.review_status, true),
    // 스키마 기본값이 false 다. 문서 본문과 어긋나지만 스키마가 정본이다.
    poem: bool(r.poem, false),
    fortune: bool(r.in_progress_fortune, true),
    collapse: bool(r.collapse_walkthrough, true),
  }
}

/**
 * `quiet` 에서 인라인으로 갈 finding 과 접힌 섹션으로 갈 finding 을 나눈다.
 *
 * **버리지 않는다.** `quiet` 은 critical·major 만 인라인에 두고 나머지를 요약의
 * 접힌 섹션으로 옮긴다 — 피드백을 잃지 않으면서 PR 대화를 깨끗하게 유지한다
 * (ADR-0009). 게이트는 버리고 profile 은 재배치한다.
 */
export function partitionByProfile(
  findings: readonly Finding[],
  profile: Profile,
): { inline: Finding[]; collapsed: Finding[] } {
  if (profile !== 'quiet') return { inline: [...findings], collapsed: [] }
  const inline: Finding[] = []
  const collapsed: Finding[] = []
  for (const f of findings) {
    if (severityRank(f.severity) >= severityRank('major')) inline.push(f)
    else collapsed.push(f)
  }
  return { inline, collapsed }
}

/**
 * 파일 수 한도 (research/04 §plans). 경로 필터 **적용 후** 센다.
 *
 * 넘으면 리뷰를 거부하지 않고 그 사실을 워크스루에 적는다 — 조용히 일부만
 * 리뷰하면 사용자가 전부 봤다고 오해한다.
 */
export const FILE_CHANGE_LIMIT = 300

export function overFileLimit(fileCount: number, limit = FILE_CHANGE_LIMIT): boolean {
  return fileCount > limit
}

export type RenderWalkthroughOptions = {
  reviewKey: string
  findings: readonly Finding[]
  files: readonly string[]
  data?: WalkthroughData
  config?: CodeRabbitConfig
  excludedCount?: number
  toolsRan?: readonly string[]
  diagnosticCount?: number
  /** 리뷰가 아직 도는 중이면 fortune 플레이스홀더만 낸다 */
  inProgress?: boolean
  /**
   * ✨ Finishing Touches 섹션 (ADR-0018 Part 4).
   *
   * **미리 그려서 받는다.** `@veriqo/touches` 가 core 에 의존하므로 여기서
   * 부르면 순환이 된다. 문자열 하나만 받아 자리에 놓는다.
   */
  touchesSection?: string
  /**
   * 리뷰를 건너뛴 이유 (문서·락파일만 바뀜 등, ADR-0009 §1).
   *
   * 건너뛴 PR 의 워크스루가 "결함 없음"처럼 보이면 안 된다 — 본 것이 없다.
   */
  skipped?: string
}

function details(summary: string, body: string, open: boolean): string[] {
  return [
    `<details${open ? ' open' : ''}>`,
    `<summary>${summary}</summary>`,
    '',
    body,
    '',
    '</details>',
  ]
}

/** 전체 워크스루 본문 */
export function renderFullWalkthrough(opts: RenderWalkthroughOptions): string {
  const t = togglesFrom(opts.config ?? {})
  const profile = profileOf(opts.config ?? {})
  const d = opts.data ?? {}
  const out: string[] = ['## Veriqo 리뷰', '']

  // 진행 중이면 fortune 만 내고 끝낸다 — 사용자가 리뷰가 도는 줄 알아야 한다.
  if (opts.inProgress === true) {
    out.push('_리뷰가 진행 중이다._')
    if (t.fortune && d.fortune !== undefined) out.push('', `> ${d.fortune}`)
    return sealed(out, opts.reviewKey)
  }

  if (opts.skipped !== undefined) {
    out.push(`> ⏭️ 리뷰를 건너뛰었다 — ${opts.skipped}`, '')
  }

  if (overFileLimit(opts.files.length)) {
    out.push(
      `> ⚠️ 변경 파일이 ${opts.files.length}개로 한도(${FILE_CHANGE_LIMIT})를 넘었다.`,
      '> 일부만 리뷰되었을 수 있다 — 스코프를 좁혀 다시 돌리라.',
      '',
    )
  }

  // ① 요약 — 기본은 PR 설명에 쓴다. 워크스루로 옮기는 토글이 따로 있다.
  if (t.highLevelSummary && t.highLevelSummaryInWalkthrough && d.highLevelSummary !== undefined) {
    out.push('### 요약', '', d.highLevelSummary, '')
  }

  const { inline, collapsed } = partitionByProfile(sortForDisplay(opts.findings), profile)

  // ② finding 표
  if (opts.findings.length === 0) {
    out.push(`변경 파일 ${opts.files.length}개를 리뷰했다. **지적할 결함을 찾지 못했다.**`, '')
  } else {
    out.push(findingTable(inline, opts.files.length, opts.findings.length), '')
    if (collapsed.length > 0) {
      // quiet: 나머지를 **버리지 않고** 접힌 섹션으로 옮긴다.
      out.push(
        ...details(
          `낮은 심각도 ${collapsed.length}개 (quiet 프로파일)`,
          findingRows(collapsed).join('\n'),
          false,
        ),
        '',
      )
    }
  }

  // ③ 변경 파일 요약 (관련 행 통합)
  if (
    t.changedFilesSummary &&
    d.changedFilesSummary !== undefined &&
    d.changedFilesSummary.length > 0
  ) {
    const rows = ['| 파일 | 변경 요약 |', '|---|---|']
    for (const r of d.changedFilesSummary) {
      const label =
        r.files.length > 1 ? `${r.files[0]} 외 ${r.files.length - 1}개` : (r.files[0] ?? '')
      rows.push(`| \`${label}\` | ${r.summary.replace(/\|/g, '\\|')} |`)
    }
    out.push(...details('변경 파일 요약', rows.join('\n'), !t.collapse), '')
  }

  // ④ 시퀀스 다이어그램
  if (t.sequenceDiagrams && d.sequenceDiagrams !== undefined && d.sequenceDiagrams.length > 0) {
    const body = d.sequenceDiagrams
      .map((m) => ['```mermaid', m.trim(), '```'].join('\n'))
      .join('\n\n')
    out.push(...details('시퀀스 다이어그램', body, !t.collapse), '')
  }

  // ⑤ 리뷰 난이도 1~5 + 분 추정
  if (t.estimateEffort && d.effort !== undefined) {
    const stars = '●'.repeat(d.effort.score) + '○'.repeat(5 - d.effort.score)
    const parts = [`**리뷰 난이도 ${d.effort.score}/5** ${stars}`]
    if (d.effort.minutes !== undefined) parts.push(`예상 ${d.effort.minutes}분`)
    out.push(parts.join(' · '))
    if (d.effort.rationale !== undefined) out.push('', d.effort.rationale)
    out.push('')
  }

  // ⑥ 링크된 이슈 평가 (갭 분석)
  if (
    t.assessLinkedIssues &&
    d.linkedIssueAssessment !== undefined &&
    d.linkedIssueAssessment.length > 0
  ) {
    const rows = d.linkedIssueAssessment.map((a) =>
      a.addressed
        ? `- ${a.ref} ✅ 해결됨`
        : `- ${a.ref} ⚠️ 미해결${a.gap !== undefined ? ` — ${a.gap}` : ''}`,
    )
    out.push(...details('링크된 이슈 평가', rows.join('\n'), !t.collapse), '')
  }

  // ⑦ 관련 이슈 (명시적 링크가 없어도)
  if (t.relatedIssues && d.relatedIssues !== undefined && d.relatedIssues.length > 0) {
    const rows = d.relatedIssues.map((i) => `- ${i.ref} ${i.title} — ${i.why}`)
    out.push(...details('관련 이슈', rows.join('\n'), !t.collapse), '')
  }

  // ⑧ 관련 PR
  if (t.relatedPrs && d.relatedPrs !== undefined && d.relatedPrs.length > 0) {
    const rows = d.relatedPrs.map((p) => `- ${p.ref} ${p.title} — ${p.why}`)
    out.push(...details('관련 PR', rows.join('\n'), !t.collapse), '')
  }

  // ⑨ 제안 라벨
  if (t.suggestedLabels && d.suggestedLabels !== undefined && d.suggestedLabels.length > 0) {
    out.push(`**제안 라벨**: ${d.suggestedLabels.map((l) => `\`${l}\``).join(' ')}`, '')
  }

  // ⑩ 제안 리뷰어 (git 히스토리 · 오너십 · 최근 기여자)
  if (
    t.suggestedReviewers &&
    d.suggestedReviewers !== undefined &&
    d.suggestedReviewers.length > 0
  ) {
    const rows = d.suggestedReviewers.map((r) => `- @${r.login} — ${r.reason}`)
    out.push(...details('제안 리뷰어', rows.join('\n'), !t.collapse), '')
  }

  // ⑪ 리뷰 상태 (스킵·중단 이유)
  const statusLines = [...(d.reviewStatus ?? [])]
  if (opts.excludedCount !== undefined && opts.excludedCount > 0) {
    statusLines.push(`경로 필터로 ${opts.excludedCount}개 파일 제외`)
  }
  if (opts.toolsRan !== undefined && opts.toolsRan.length > 0) {
    statusLines.push(`정적분석: ${opts.toolsRan.join(', ')} (진단 ${opts.diagnosticCount ?? 0}개)`)
  }
  if (t.reviewStatus && statusLines.length > 0) {
    out.push(...details('리뷰 상태', statusLines.map((l) => `- ${l}`).join('\n'), false), '')
  }

  // ⑫ ✨ Finishing Touches — 체크박스 트리거.
  // **리뷰 상태 뒤, 시 앞이다.** 액션이므로 읽을 것들 다음에 와야 하고,
  // 장식(시)보다는 앞이어야 눈에 띈다.
  if (opts.touchesSection !== undefined && opts.touchesSection.trim() !== '') {
    out.push(opts.touchesSection.trim(), '')
  }

  // 시 — 기본 꺼짐
  if (t.poem && d.poem !== undefined) {
    out.push(...details('🐰 시', d.poem, false), '')
  }

  return sealed(out, opts.reviewKey)
}

/**
 * 본문을 닫는다 — **HTML 주석은 우리 마커 하나만 남는다.**
 *
 * 워크스루에는 리포가 통제하는 문자열이 여럿 들어온다: 커밋 제목(관련 PR),
 * 이슈 제목(관련 이슈), 모델이 리포 내용을 읽고 쓴 요약. 그중 하나가
 * `<!-- veriqo:walkthrough:x -->` 를 담으면 `readMarker` 가 **먼저 나온
 * 것**을 읽어 우리 마커를 탈취한다. 그러면 다음 리뷰가 자기 코멘트를 찾지
 * 못하고 중복을 만든다.
 *
 * 실측으로 확인했다: 커밋 제목 하나로 `readMarker` 가 `HIJACKED` 를 돌려줬다.
 *
 * 개별 필드를 막지 않고 **마지막에 통째로 지우는** 이유는 필드가 늘 때마다
 * 빠뜨릴 수 있기 때문이다. 우리 마커는 지운 뒤에 붙인다.
 */
function sealed(out: readonly string[], reviewKey: string): string {
  const body = stripHtmlComments(out.join('\n')).trimEnd()
  return `${body}\n${walkthroughMarker(reviewKey)}`
}

function findingTable(inline: readonly Finding[], fileCount: number, total: number): string {
  const counts: Record<Severity, number> = {
    critical: 0,
    major: 0,
    minor: 0,
    trivial: 0,
    info: 0,
    none: 0,
  }
  for (const f of inline) counts[f.severity] += 1
  const badges = (['critical', 'major', 'minor', 'trivial', 'info'] as const)
    .filter((s) => counts[s] > 0)
    .map((s) => `${SEVERITY_BADGE[s]} ${counts[s]}`)
    .join(' · ')

  const lines = [`변경 파일 ${fileCount}개에서 **finding ${total}개**를 찾았다.`, '']
  if (badges !== '') lines.push(badges, '')
  if (inline.length > 0) {
    lines.push('| 심각도 | 위치 | 내용 |', '|---|---|---|', ...findingRows(inline))
  }
  return lines.join('\n')
}

function findingRows(findings: readonly Finding[]): string[] {
  return sortForDisplay(findings).map(
    (f) =>
      `| ${SEVERITY_BADGE[f.severity]} | \`${f.file}:${f.lineStart}\` | ${f.shortSummary.replace(/\|/g, '\\|')} |`,
  )
}
