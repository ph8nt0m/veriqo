import {
  CATEGORY_BADGE,
  effortLabel,
  type Finding,
  SEVERITY_BADGE,
  type Severity,
  severityRank,
} from '../finding.js'
import type { ReviewResult } from './run.js'

/**
 * 리뷰 결과 렌더러 (ADR-0007).
 *
 * 배지·용어는 CodeRabbit 의 것을 그대로 쓴다. CLI·대시보드·SCM 코멘트가
 * 같은 어휘를 써야 한 곳에서 배운 것이 다른 곳에서 통한다.
 */

export type RenderOptions = {
  /** ANSI 색을 쓸지. 파이프로 넘길 때는 끈다 */
  color?: boolean
}

const ANSI = {
  reset: '\u001b[0m',
  bold: '\u001b[1m',
  dim: '\u001b[2m',
  red: '\u001b[31m',
  yellow: '\u001b[33m',
  blue: '\u001b[34m',
  gray: '\u001b[90m',
} as const

const SEVERITY_COLOR: Record<Severity, string> = {
  critical: ANSI.red,
  major: ANSI.red,
  minor: ANSI.yellow,
  trivial: ANSI.blue,
  info: ANSI.gray,
  none: ANSI.gray,
}

/** severity 내림차순 → 파일 → 시작 줄. 사용자가 위에서부터 고치면 되게 한다 */
export function sortFindings(findings: readonly Finding[]): Finding[] {
  return [...findings].sort((a, b) => {
    const s = severityRank(b.severity) - severityRank(a.severity)
    if (s !== 0) return s
    if (a.file !== b.file) return a.file < b.file ? -1 : 1
    return a.lineStart - b.lineStart
  })
}

export function severityCounts(findings: readonly Finding[]): Record<Severity, number> {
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

function loc(f: Finding): string {
  return f.lineStart === f.lineEnd
    ? `${f.file}:${f.lineStart}`
    : `${f.file}:${f.lineStart}-${f.lineEnd}`
}

/** 사람이 읽는 텍스트 출력 */
export function renderText(result: ReviewResult, opts: RenderOptions = {}): string {
  const c = opts.color === true
  const paint = (s: string, code: string): string => (c ? `${code}${s}${ANSI.reset}` : s)

  const out: string[] = []
  const sorted = sortFindings(result.findings)

  if (result.skipped !== undefined) {
    return `리뷰를 건너뛰었다: ${result.skipped}`
  }

  if (result.prompts !== undefined) {
    // --dry-run: 실제로 보낼 프롬프트를 그대로 보여준다.
    out.push(paint(`드라이런 — claude 를 호출하지 않았다`, ANSI.dim))
    out.push(`patchId ${result.patchId}`)
    out.push(`reviewKey ${result.reviewKey}`)
    out.push('')
    for (const p of result.prompts) {
      out.push(paint(`── ${p.dimension} (프리픽스 ${p.prefixHash}) ──`, ANSI.bold))
      out.push(p.full)
      out.push('')
    }
    return out.join('\n')
  }

  out.push(
    paint(
      `${result.files.length}개 파일 리뷰${result.fromCache ? ' (캐시)' : ''} · finding ${sorted.length}개`,
      ANSI.bold,
    ),
  )
  if (result.excluded.length > 0) {
    out.push(paint(`  경로 필터로 제외 ${result.excluded.length}개`, ANSI.dim))
  }
  out.push('')

  if (sorted.length === 0) {
    // 게이트가 보류한 것이 있으면 "결함 없음"이 아니다 — 구별해서 말한다.
    out.push(
      result.held.length > 0
        ? `게시 기준을 넘은 결함이 없다 (게이트가 ${result.held.length}개 보류).`
        : '결함을 찾지 못했다.',
    )
  }

  for (const f of sorted) {
    const sev = SEVERITY_BADGE[f.severity]
    const head = [CATEGORY_BADGE[f.category], sev, f.type, effortLabel(f.effort)]
      .filter((x) => x !== '')
      .join(' · ')
    out.push(paint(head, SEVERITY_COLOR[f.severity]))
    out.push(paint(loc(f), ANSI.bold))
    out.push(`  ${f.summary}`)
    // failureScenario 는 필수 필드다. 이걸 보여주지 않으면 사용자가 판단할 수 없다.
    out.push(`${paint('  실패 시나리오:', ANSI.dim)} ${f.failureScenario}`)
    if (f.suggestedPatch !== undefined) {
      out.push(paint('  제안 패치:', ANSI.dim))
      for (const line of f.suggestedPatch.split('\n')) out.push(`    ${line}`)
    }
    out.push(
      paint(
        `  ${f.provenance.dimension} · 확신 ${Math.round(f.confidence * 100)}% · ${f.verdict} · ${f.id.slice(0, 8)}`,
        ANSI.gray,
      ),
    )
    out.push('')
  }

  const counts = severityCounts(sorted)
  const summary = (['critical', 'major', 'minor', 'trivial', 'info'] as const)
    .filter((s) => counts[s] > 0)
    .map((s) => `${SEVERITY_BADGE[s]} ${counts[s]}`)
    .join('  ')
  if (summary !== '') out.push(summary)

  const u = result.usage
  const counted = `입력 ${u.inputTokens} · 출력 ${u.outputTokens} · 캐시읽기 ${u.cacheReadTokens} · $${u.costUsd.toFixed(4)}`
  out.push(
    paint(
      // 모르는 것을 0 으로 보이지 않는다 — "공짜였다"로 읽힌다.
      u.unknown === true
        ? u.inputTokens + u.outputTokens > 0
          ? `${counted} (일부 호출은 사용량을 알려 주지 않았다)`
          : '사용량 모름 — 프로바이더가 토큰·비용을 알려 주지 않는다'
        : counted,
      ANSI.dim,
    ),
  )
  if (result.held.length > 0) {
    out.push(paint(`게이트 보류 ${result.held.length}개:`, ANSI.dim))
    for (const h of result.held.slice(0, 5)) {
      out.push(
        paint(
          `  ${h.finding.file}:${h.finding.lineStart} ${h.finding.shortSummary} — ${h.reason}`,
          ANSI.gray,
        ),
      )
    }
    if (result.held.length > 5) out.push(paint(`  … 외 ${result.held.length - 5}개`, ANSI.gray))
  }
  if (result.rejectedCount > 0) {
    // 기각률이 낮으면 검증이 일하지 않는다는 신호다 (ADR-0004).
    const total = sorted.length + result.rejectedCount
    const rate = total === 0 ? 0 : Math.round((result.rejectedCount / total) * 100)
    out.push(
      paint(
        `버린 후보 ${result.rejectedCount}개 (검증 기각 ${result.verifyRejectedCount}) · 기각률 ${rate}%`,
        ANSI.dim,
      ),
    )
  }
  if (sorted.length > 0) {
    const plausible = sorted.length - result.confirmedCount
    out.push(paint(`CONFIRMED ${result.confirmedCount} · PLAUSIBLE ${plausible}`, ANSI.dim))
  }
  return out.join('\n')
}

/** 기계 판독용. `--json` */
export function renderJson(result: ReviewResult): string {
  return JSON.stringify(
    {
      reviewId: result.reviewId,
      patchId: result.patchId,
      reviewKey: result.reviewKey,
      fromCache: result.fromCache,
      files: result.files,
      excluded: result.excluded,
      findings: sortFindings(result.findings),
      /**
       * 게이트가 보류한 것.
       *
       * **빼면 안 된다.** 게이트는 확신이 낮다는 이유로 접는 것이지 틀렸다고
       * 판정한 것이 아니다 — 실제로 보류 2건이 전부 진짜 결함이었던 적이 있고
       * (plan.md P11 기록), 그래서 "보류를 버리지 않는다"가 설계다. 그런데
       * `--json` 이 이 필드를 안 실어서, 기계로 읽는 쪽에서는 **보류가
       * 존재하지 않는 것과 구별되지 않았다.** stderr 에는 개수만 찍혔다.
       */
      held: sortFindings(result.held.map((h) => h.finding)).map((finding) => ({
        finding,
        // **왜 보류했는지 같이 낸다.** 이유 없는 보류 목록은 "왜 안 보이나"를
        // 사용자가 추측하게 만든다.
        reason: result.held.find((h) => h.finding.id === finding.id)?.reason ?? '',
      })),
      rejectedCount: result.rejectedCount,
      verifyRejectedCount: result.verifyRejectedCount,
      confirmedCount: result.confirmedCount,
      usage: result.usage,
      ...(result.prompts !== undefined ? { prompts: result.prompts } : {}),
    },
    null,
    2,
  )
}
