import type { Finding } from '@veriqo/core'
import type { DefectExpectation, Expectation, Location } from './cases.ts'

/**
 * 탐지 판정 (P6).
 *
 * 기준선의 모든 수치가 이 판정에 기댄다 — 판정이 틀리면 숫자 전부가 틀린다.
 * 그래서 실행 코드에서 떼어내 테스트한다.
 */

/** 함수 전체를 지목하는 것도 정당한 위치 표현이므로 여유를 준다 */
export const LINE_SLACK = 2

/** finding 이 이 위치를 가리키나 */
export function overlapsLocation(
  f: Pick<Finding, 'file' | 'lineStart' | 'lineEnd'>,
  loc: Location,
): boolean {
  if (f.file !== loc.file) return false
  const [lo, hi] = loc.lines
  return f.lineEnd >= lo - LINE_SLACK && f.lineStart <= hi + LINE_SLACK
}

/** finding 이 정당한 위치 **하나라도** 가리키나 */
export function overlaps(
  f: Pick<Finding, 'file' | 'lineStart' | 'lineEnd'>,
  expect: DefectExpectation,
): boolean {
  return expect.locations.some((loc) => overlapsLocation(f, loc))
}

/**
 * 이유가 맞는지 본다. 키워드가 **하나라도** 걸리면 통과.
 *
 * 완벽한 판정은 불가능하다 — 같은 줄을 엉뚱한 이유로 지적한 것을 걸러내는
 * 최소 장치다. 너무 좁히면 표현 차이로 미탐지가 되므로 핵심 명사만 쓴다.
 */
export function reasonMatches(
  f: Pick<Finding, 'shortSummary' | 'summary' | 'failureScenario' | 'agentPrompt'>,
  expect: DefectExpectation,
): boolean {
  const haystack = [f.shortSummary, f.summary, f.failureScenario, f.agentPrompt]
    .join(' ')
    .toLowerCase()
  return expect.keywords.some((k) => haystack.includes(k.toLowerCase()))
}

export type Verdict =
  /** 결함 케이스: 위치와 이유가 맞았다 */
  | 'detected'
  /** 결함 케이스: 위치는 맞았으나 이유가 안 맞았다 */
  | 'location-only'
  /** 결함 케이스: 못 찾았다 */
  | 'missed'
  /** 대조군: finding 이 없었다 — 통과 */
  | 'clean-pass'
  /** 대조군: finding 이 나왔다 — 오탐 */
  | 'false-positive'

export type Score = {
  verdict: Verdict
  /** 시드 위치와 겹친 finding 수. 대조군은 항상 0 */
  hits: number
  /** 시드 위치와 겹치지 않은 finding 수. 대조군은 전부 여기로 센다 */
  unrelated: number
}

export function scoreCase(findings: readonly Finding[], expect: Expectation): Score {
  if (expect.kind === 'clean') {
    // 대조군은 finding 이 하나도 없어야 한다. 나오면 전부 오탐이다.
    return {
      verdict: findings.length === 0 ? 'clean-pass' : 'false-positive',
      hits: 0,
      unrelated: findings.length,
    }
  }
  const hits = findings.filter((f) => overlaps(f, expect))
  const rightReason = hits.some((f) => reasonMatches(f, expect))
  return {
    verdict: rightReason ? 'detected' : hits.length > 0 ? 'location-only' : 'missed',
    hits: hits.length,
    unrelated: findings.length - hits.length,
  }
}
