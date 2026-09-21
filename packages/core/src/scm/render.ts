import {
  CATEGORY_BADGE,
  effortLabel,
  type Finding,
  SEVERITY_BADGE,
  type Severity,
  severityRank,
} from '../finding.js'

/**
 * SCM 코멘트 렌더링 (ADR-0013 · ADR-0007).
 *
 * 어휘·배지·블록 구조를 CodeRabbit 과 맞춘다. 한 곳에서 배운 것이 다른 곳에서
 * 통해야 하고, P6 하네스가 **구조 동형성**을 대조할 수 있어야 한다.
 *
 * 마커는 HTML 주석으로 심는다 — 사람에게는 안 보이고 우리는 찾을 수 있다.
 * 이 마커가 멱등성의 전부다: 재리뷰가 코멘트를 **새로 달지 않고 갱신**한다.
 */

/** 워크스루 코멘트를 찾는 마커. `reviewKey` 를 담아 재리뷰를 추적한다 (ADR-0003) */
export const WALKTHROUGH_MARKER = 'veriqo:walkthrough'
/** 인라인 코멘트를 찾는 마커. `finding.id` 로 중복을 막는다 */
export const FINDING_MARKER = 'veriqo:finding'

export function walkthroughMarker(reviewKey: string): string {
  return `<!-- ${WALKTHROUGH_MARKER}:${reviewKey} -->`
}

export function findingMarker(findingId: string): string {
  return `<!-- ${FINDING_MARKER}:${findingId} -->`
}

/** 코멘트 본문에서 마커 값을 뽑는다. 없으면 undefined */
/**
 * HTML 주석을 없앤다.
 *
 * 우리 마커가 `<!-- ... -->` 라서, 리포가 통제하는 문자열에 같은 문법이
 * 들어오면 마커를 위조할 수 있다. 여는 괄호만 지우면 `-->` 가 남아 본문이
 * 깨지므로 **짝과 조각을 모두** 지운다.
 */
export function stripHtmlComments(text: string): string {
  return text
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<!--/g, '')
    .replace(/-->/g, '')
}

export function readMarker(body: string, kind: string): string | undefined {
  const m = new RegExp(`<!--\\s*${kind}:([^\\s>]+?)\\s*-->`).exec(body)
  return m?.[1]
}

export type RenderCommentOptions = {
  /**
   * `Prompt for AI Agents` 블록을 넣을지. **기본 true** — Autofix 의 전제다
   * (`enable_prompt_for_ai_agents`, research/03).
   */
  promptForAiAgents?: boolean
  /** GitHub suggestion 블록으로 쓸 대체 텍스트. `git apply --check` 를 통과한 것만 */
  suggestion?: string
}

/**
 * 인라인 코멘트 본문.
 *
 * 첫 줄이 **category 배지 + severity 배지**다. 사용자가 한눈에 분류를 읽는다.
 */
export function renderInlineComment(f: Finding, opts: RenderCommentOptions = {}): string {
  const head = [CATEGORY_BADGE[f.category], SEVERITY_BADGE[f.severity]]
    .filter((x) => x !== '')
    .join(' · ')

  const out: string[] = [`**${head}**`, '', `_${f.type} · ${effortLabel(f.effort)}_`, '', f.summary]

  // failureScenario 는 필수 필드다. 접어 두되 반드시 싣는다 —
  // 사용자가 이 지적을 믿을지 판단하는 근거가 이것이다 (ADR-0004).
  out.push(
    '',
    '<details>',
    '<summary>실패 시나리오</summary>',
    '',
    f.failureScenario,
    '',
    '</details>',
  )

  if (opts.suggestion !== undefined) {
    // GitHub 은 이 블록을 커밋 가능한 제안으로 렌더한다. 정렬이 틀리면 코드가
    // 깨지므로 `git apply --check` 를 통과한 것만 여기 들어온다 (ADR-0007).
    out.push('', '```suggestion', opts.suggestion.replace(/\n$/, ''), '```')
  }

  if (opts.promptForAiAgents !== false && f.agentPrompt !== '') {
    out.push(
      '',
      '<details>',
      '<summary>🤖 Prompt for AI Agents</summary>',
      '',
      '```',
      f.agentPrompt,
      '```',
      '',
      '</details>',
    )
  }

  out.push(
    '',
    /**
     * **누가 썼는지 밝힌다.**
     *
     * Veriqo 는 이미 인증된 `gh` 를 부르므로 코멘트가 **사용자 계정**으로
     * 올라간다 (ADR-0013 — 토큰을 다루지 않는 대가다). 워크스루에는
     * `## Veriqo 리뷰` 가 있지만 인라인 코멘트에는 아무 표시가 없어서,
     * 동료가 보면 사람이 직접 쓴 지적으로 읽는다. 그것은 오해를 만들고,
     * 오해는 이 도구가 만들어서는 안 되는 종류다.
     */
    `<sub>🐇 Veriqo · ${f.provenance.dimension} · ${f.verdict} · 확신 ${Math.round(f.confidence * 100)}%</sub>`,
    '',
    findingMarker(f.id),
  )
  return out.join('\n')
}

export type WalkthroughInput = {
  reviewKey: string
  /** 게시 대상 findings (REJECTED 는 이미 걸러져 있다) */
  findings: readonly Finding[]
  files: readonly string[]
  /** 경로 필터로 제외된 파일 수 */
  excludedCount?: number
  /** 정적분석이 돌린 툴 */
  toolsRan?: readonly string[]
  /** 린터가 보고한 진단 수 */
  diagnosticCount?: number
}

/**
 * 워크스루 코멘트 본문. PR 상단 **단일 코멘트를 upsert** 한다 (ADR-0013).
 *
 * 전체 워크스루(파일별 변경 요약·시퀀스 다이어그램)는 P10 이다. 여기서는
 * finding 요약과 멱등성 마커까지만 만든다.
 */
export function renderWalkthrough(input: WalkthroughInput): string {
  const out: string[] = ['## Veriqo 리뷰', '']

  if (input.findings.length === 0) {
    out.push(`변경 파일 ${input.files.length}개를 리뷰했다. **지적할 결함을 찾지 못했다.**`)
  } else {
    const counts = countBySeverity(input.findings)
    const badges = (['critical', 'major', 'minor', 'trivial', 'info'] as const)
      .filter((s) => counts[s] > 0)
      .map((s) => `${SEVERITY_BADGE[s]} ${counts[s]}`)
      .join(' · ')
    out.push(
      `변경 파일 ${input.files.length}개에서 **finding ${input.findings.length}개**를 찾았다.`,
      '',
      badges,
      '',
      '| 심각도 | 위치 | 내용 |',
      '|---|---|---|',
    )
    for (const f of sortForDisplay(input.findings)) {
      const loc = `\`${f.file}:${f.lineStart}\``
      // 표가 깨지지 않게 파이프를 이스케이프한다.
      const summary = f.shortSummary.replace(/\|/g, '\\|')
      out.push(`| ${SEVERITY_BADGE[f.severity]} | ${loc} | ${summary} |`)
    }
  }

  const notes: string[] = []
  if (input.excludedCount !== undefined && input.excludedCount > 0) {
    notes.push(`경로 필터로 ${input.excludedCount}개 파일 제외`)
  }
  if (input.toolsRan !== undefined && input.toolsRan.length > 0) {
    notes.push(`정적분석: ${input.toolsRan.join(', ')} (진단 ${input.diagnosticCount ?? 0}개)`)
  }
  if (notes.length > 0) out.push('', `<sub>${notes.join(' · ')}</sub>`)

  out.push('', walkthroughMarker(input.reviewKey))
  return out.join('\n')
}

/**
 * 레이트리밋 코멘트.
 *
 * **체크는 통과시킨다** — "설계상 통과시켜 보호된 브랜치에서 머지를 막지
 * 않는다"(research/04 §rate-limits). 그래서 **이 코멘트가 리뷰가 돌지 않았다는
 * 권위 있는 신호**다. 체크만 보면 "이상 없음"으로 오해한다.
 */
export function renderRateLimitComment(input: {
  reviewKey: string
  detail?: string
  retryAfter?: string
}): string {
  const out = [
    '## Veriqo 리뷰 — 한도 초과로 실행하지 못했다',
    '',
    '**이 PR 은 리뷰되지 않았다.** 상태 체크는 통과로 표시되지만 그것은 보호된',
    '브랜치의 머지를 막지 않기 위한 것이고, 리뷰가 정상이었다는 뜻이 아니다.',
  ]
  if (input.detail !== undefined) out.push('', input.detail)
  if (input.retryAfter !== undefined) out.push('', `재시도 가능 시점: ${input.retryAfter}`)
  out.push('', walkthroughMarker(input.reviewKey))
  return out.join('\n')
}

/**
 * 리뷰 엔진이 실패했을 때의 코멘트.
 *
 * **체크는 통과시킨다.** 한도 초과와 같은 이유다 — 모델이 답을 내지 않았거나 세션이
 * 죽은 것은 **코드의 결함이 아니고 작성자가 고칠 수도 없다.** 그런데 실측으로 남의
 * 조직 PR 에 `failure` 가 올라갔다 (rocket-console#468, 릴리스 PR 49파일: 26분 돌고
 * 두 번 다 JSON 을 내지 않았다). 작성자가 처음 본 Veriqo 신호가 빨간 X 였다.
 *
 * 그래서 **이 코멘트가 리뷰가 돌지 않았다는 권위 있는 신호**다. 체크만 보면
 * "이상 없음"으로 오해한다.
 */
export function renderReviewFailedComment(input: { reviewKey: string; detail?: string }): string {
  const out = [
    '## Veriqo 리뷰 — 엔진 오류로 실행하지 못했다',
    '',
    '**이 PR 은 리뷰되지 않았다.** 상태 체크는 통과로 표시되지만 그것은 보호된',
    '브랜치의 머지를 막지 않기 위한 것이고, 리뷰가 정상이었다는 뜻이 아니다.',
    '',
    '코드의 문제가 아니다 — 리뷰 쪽 문제다. 다음 푸시에 다시 리뷰하고,',
    '지금 다시 돌리려면 `@veriqo review` 라고 적으면 된다.',
  ]
  if (input.detail !== undefined)
    out.push('', `<details><summary>오류</summary>\n\n\`\`\`\n${input.detail}\n\`\`\`\n</details>`)
  out.push('', walkthroughMarker(input.reviewKey))
  return out.join('\n')
}

function countBySeverity(findings: readonly Finding[]): Record<Severity, number> {
  const out: Record<Severity, number> = {
    critical: 0,
    major: 0,
    minor: 0,
    trivial: 0,
    info: 0,
    none: 0,
  }
  for (const f of findings) out[f.severity] += 1
  return out
}

/** severity 내림차순 → 파일 → 줄. 사용자가 위에서부터 고치면 되게 한다 */
export function sortForDisplay(findings: readonly Finding[]): Finding[] {
  return [...findings].sort(
    (a, b) =>
      severityRank(b.severity) - severityRank(a.severity) ||
      (a.file < b.file ? -1 : a.file > b.file ? 1 : 0) ||
      a.lineStart - b.lineStart,
  )
}
