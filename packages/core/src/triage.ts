import type { Category, Effort, Finding, FindingType, Severity } from './finding.js'
import { severityRank } from './finding.js'

/**
 * 대시보드 티어 A 의 판단 계층 (ADR-0020 · research/04 §change-stack).
 *
 * 6차원 팬아웃이 만드는 finding 양은 분류 없이는 읽을 수 없다. 여기서 하는 일은
 * **읽는 순서를 정하는 것**이고, 렌더링은 대시보드가 한다.
 *
 * 이 파일의 의미론은 실측 문서에서 그대로 옮긴 것이다. 틀리기 쉬운 구분 세 개:
 * - **merge readiness ≠ mergeability.** 전자는 "머지해야 하는가", 후자는
 *   "머지가 성공하겠는가". 어느 쪽도 다른 쪽을 대체하지 않는다.
 * - **confidence 는 변경이 아니라 주장을 수식한다.** low-confidence "Ready" 는
 *   "판단할 근거를 충분히 보지 못했다"는 뜻이고 **증거의 부재로 취급**해야 한다.
 * - **addressed 와 superseded 는 다르다.** 전자는 푸시가 고쳤다는 뜻, 후자는
 *   아무도 조치하지 않았는데 평가가 교체됐다는 뜻이다.
 */

/**
 * finding 4축 — **읽는 라벨**이다.
 *
 * 필터는 severity 하나뿐이다 (research/04 정정 C). category·type·effort 로
 * 필터링하지 않는다 — 축을 늘리면 사용자가 무엇을 걸렀는지 잊는다.
 */
export type FindingAxes = {
  type: FindingType
  severity: Severity
  category: Category
  effort: Effort
}

export function axesOf(f: Finding): FindingAxes {
  return { type: f.type, severity: f.severity, category: f.category, effort: f.effort }
}

/**
 * Needs your attention — 4 섹션. **severity 순서가 아니라 triage 순서다.**
 *
 * - `blockers` 안전한 머지를 막는 조건. 지금 치울 것
 * - `highPriority` 곧 봐야 하는 것
 * - `pending` **작업이 아니라 확인 대상** — 체크·리뷰·판정 대기
 * - `advisory` 선택적. 남겨두고도 ship 가능
 */
export type TriageSection = 'blockers' | 'highPriority' | 'pending' | 'advisory'

export const TRIAGE_ORDER: readonly TriageSection[] = [
  'blockers',
  'highPriority',
  'pending',
  'advisory',
]

export type Triaged = Record<TriageSection, Finding[]>

/**
 * finding 을 triage 섹션에 넣는다.
 *
 * `PLAUSIBLE` 은 severity 가 높아도 **pending** 이다 — 검증이 실행 경로를 확정하지
 * 못했으므로 "고쳐라"가 아니라 "확인하라"다. 이 구분이 pending 섹션의 존재 이유다.
 */
export function triage(findings: readonly Finding[]): Triaged {
  const out: Triaged = { blockers: [], highPriority: [], pending: [], advisory: [] }
  for (const f of findings) {
    if (f.verdict === 'PLAUSIBLE') {
      // 작업이 아니라 확인 대상. severity 와 무관하게 pending 이다.
      out.pending.push(f)
      continue
    }
    if (f.severity === 'critical') {
      out.blockers.push(f)
      continue
    }
    if (f.severity === 'major') {
      out.highPriority.push(f)
      continue
    }
    out.advisory.push(f)
  }
  for (const k of TRIAGE_ORDER) out[k] = sortWithin(out[k])
  return out
}

function sortWithin(findings: readonly Finding[]): Finding[] {
  return [...findings].sort(
    (a, b) =>
      severityRank(b.severity) - severityRank(a.severity) ||
      b.confidence - a.confidence ||
      (a.file < b.file ? -1 : a.file > b.file ? 1 : 0) ||
      a.lineStart - b.lineStart,
  )
}

export const SECTION_LABEL: Record<TriageSection, string> = {
  blockers: 'Blockers',
  highPriority: 'High priority',
  pending: 'Pending',
  advisory: 'Advisory',
}

export const SECTION_HINT: Record<TriageSection, string> = {
  blockers: '안전한 머지를 막는다 — 지금 치울 것',
  highPriority: '곧 봐야 한다',
  pending: '작업이 아니라 **확인 대상** — 실행 경로가 확정되지 않았다',
  advisory: '선택적. 남겨두고도 ship 가능',
}

/** merge readiness 밴드 4 */
export type ReadinessBand = 'Ready' | 'Caution' | 'Risky' | 'Blocked'

/** confidence 3. **주장을 수식하며 변경을 수식하지 않는다** */
export type ReadinessConfidence = 'high' | 'medium' | 'low'

/** driver 상태 4 */
export type DriverStatus = 'open' | 'addressed' | 'superseded' | 'not relevant'

export type ReadinessDriver = {
  severity: 'critical' | 'major' | 'minor'
  status: DriverStatus
  summary: string
  findingId: string
}

export type MergeReadiness = {
  band: ReadinessBand
  confidence: ReadinessConfidence
  /** 무엇이 판정을 움직였나 */
  drivers: ReadinessDriver[]
  /** 사용자에게 보여줄 한 줄 */
  rationale: string
}

export type ReadinessInput = {
  findings: readonly Finding[]
  /**
   * 리뷰 런 결과. **`success` 만 findings 를 생산한다** — 나머지는 "아무것도
   * 말해주지 않았다"이고 그때의 조용한 화면은 좋은 소식이 아니다.
   */
  runStatus: ViewStatus
  /** 게이트가 보류한 수. 많으면 판단 근거가 부족하다 */
  heldCount?: number
  /** 정적분석이 실제로 돌았나 */
  toolsRan?: number
}

/** 리뷰 런 **결과** 5상태 (ADR-0020). `running` 은 결과가 아니므로 여기 없다 */
export type RunStatus = 'success' | 'skipped' | 'error' | 'rate_limited' | 'cancelled'

/**
 * 화면에 보이는 상태 = 결과 5상태 + **진행 중**.
 *
 * DB 는 `running` 을 갖는다 (store 의 `ReviewStatus`). 대시보드는 진행 중인
 * 리뷰도 열 수 있으므로 판단 함수가 이 6번째 값을 받아야 한다. 데몬이 `running`
 * 을 `RunStatus` 로 캐스팅하고 있었고, 그 결과 rationale 이
 * `리뷰가 undefined 로 끝났다` 가 됐다 — 상태 어휘를 좁게 잡은 대가였다.
 */
export type ViewStatus = RunStatus | 'running'

export const RUN_STATUS_LABEL: Record<ViewStatus, string> = {
  success: '완료',
  skipped: '건너뜀',
  error: '오류',
  rate_limited: '한도 초과',
  cancelled: '취소',
  running: '진행 중',
}

/**
 * `success` 가 아닌 런은 결과를 **말해주지 않았다**.
 *
 * 이 구분을 UI 가 흐리면 사용자가 조용한 화면을 "문제 없음"으로 읽는다 —
 * 리뷰 도구의 가장 위험한 실패 양식이다.
 */
export function producedFindings(status: ViewStatus): boolean {
  return status === 'success'
}

/**
 * `로` / `으로` 를 고른다. 받침이 없거나 ㄹ 이면 `로`, 그 밖에는 `으로`.
 *
 * 문자열 보간으로 한국어 문장을 만들면 조사가 틀린다 — 실측에서 `리뷰가 건너뜀
 * 로 끝났다` 가 화면에 떴다. 사용자에게 보이는 문장이므로 규칙을 코드로 둔다.
 */
export function ro(word: string): string {
  const last = word.at(-1) ?? ''
  const code = last.charCodeAt(0)
  // 한글 음절 영역이 아니면 판단할 근거가 없다. `로` 로 둔다.
  if (Number.isNaN(code) || code < 0xac00 || code > 0xd7a3) return '로'
  const jongseong = (code - 0xac00) % 28
  // 0 = 받침 없음, 8 = ㄹ
  return jongseong === 0 || jongseong === 8 ? '로' : '으로'
}

const severityForDriver = (s: Severity): 'critical' | 'major' | 'minor' =>
  s === 'critical' ? 'critical' : s === 'major' ? 'major' : 'minor'

/**
 * merge readiness 를 계산한다.
 *
 * **mergeability 를 계산하지 않는다** — 체크 통과·충돌 여부는 SCM 이 안다.
 * 여기서 답하는 질문은 "머지해야 하는가"뿐이다.
 */
export function mergeReadiness(input: ReadinessInput): MergeReadiness {
  const drivers: ReadinessDriver[] = input.findings.map((f) => ({
    severity: severityForDriver(f.severity),
    // 이 스냅샷에서 살아 있는 finding 은 전부 open 이다. addressed·superseded 는
    // 스냅샷 비교(P16)가 채운다 — 여기서 추측하지 않는다.
    status: 'open' as DriverStatus,
    summary: f.shortSummary,
    findingId: f.id,
  }))

  // 런이 결과를 말해주지 않았으면 밴드를 매길 근거가 없다.
  if (!producedFindings(input.runStatus)) {
    return {
      band: 'Caution',
      confidence: 'low',
      drivers,
      rationale:
        input.runStatus === 'running'
          ? '리뷰가 아직 진행 중이다 — 지금 보이는 것은 최종 결과가 아니다'
          : `리뷰가 ${RUN_STATUS_LABEL[input.runStatus]}${ro(RUN_STATUS_LABEL[input.runStatus])} 끝났다 — 이 화면은 "문제 없음"이 아니라 "아무것도 말해주지 않았다"다`,
    }
  }

  const worst = input.findings.reduce<number>((m, f) => Math.max(m, severityRank(f.severity)), 0)
  const criticals = input.findings.filter((f) => f.severity === 'critical').length
  const majors = input.findings.filter((f) => f.severity === 'major').length

  const band: ReadinessBand =
    criticals > 0
      ? 'Blocked'
      : majors > 1
        ? 'Risky'
        : majors === 1
          ? 'Caution'
          : worst > 0
            ? 'Caution'
            : 'Ready'

  // confidence 는 **주장의 근거**를 본다. 근거가 얕으면 Ready 여도 low 다.
  const held = input.heldCount ?? 0
  const confidence: ReadinessConfidence =
    held > input.findings.length
      ? 'low'
      : held > 0 || (input.toolsRan ?? 0) === 0
        ? 'medium'
        : 'high'

  const rationale =
    band === 'Ready'
      ? confidence === 'high'
        ? '게시 기준을 넘은 결함이 없다'
        : '결함을 찾지 못했으나 판단 근거가 얕다 — diff 를 직접 읽으라'
      : criticals > 0
        ? `critical ${criticals}개가 머지를 막는다`
        : majors > 0
          ? `major ${majors}개를 확인해야 한다`
          : // **major 가 0 인데 Caution 인 경우가 있다.** `worst > 0` 이면
            // minor 이하만 있어도 Caution 이다. 예전에는 이 갈래가 없어서
            // 화면에 `major 0개를 확인해야 한다` 가 찍혔다 — 0개인데 확인하라는
            // 말이라 읽는 사람이 무엇을 보라는 건지 알 수 없다.
            //
            // 가장 높은 severity 와 **그 개수**를 말한다. 전체 개수를 쓰면
            // minor 1 + trivial 5 일 때 `minor 6개` 가 되어 거짓이 된다.
            `${topSeverity(input.findings)} ${countOf(input.findings, topSeverity(input.findings))}개가 남아 있다`

  return { band, confidence, drivers, rationale }
}

/** 가장 높은 severity. 비면 `none` */
function topSeverity(findings: readonly ViewableFinding[]): Severity {
  let best: Severity = 'none'
  for (const f of findings) {
    if (severityRank(f.severity) > severityRank(best)) best = f.severity
  }
  return best
}

function countOf(findings: readonly ViewableFinding[], severity: Severity): number {
  return findings.filter((f) => f.severity === severity).length
}

/**
 * 화면 필터. **severity 한 버킷씩만** (research/04 정정 C).
 *
 * category·type·effort 는 읽는 라벨이며 필터가 아니다. 축을 늘리면 사용자가
 * 무엇을 걸렀는지 잊고 조용한 화면을 결함 없음으로 읽는다.
 */
export type ViewFilter = {
  /** 이 severity 만 본다. 없으면 전부 */
  severity?: Severity
  hideResolved?: boolean
  hideOutdated?: boolean
}

export type ViewableFinding = Finding & { resolved?: boolean; outdated?: boolean }

export function applyFilter(
  findings: readonly ViewableFinding[],
  filter: ViewFilter = {},
): ViewableFinding[] {
  return findings.filter((f) => {
    if (filter.severity !== undefined && f.severity !== filter.severity) return false
    if (filter.hideResolved === true && f.resolved === true) return false
    if (filter.hideOutdated === true && f.outdated === true) return false
    return true
  })
}

/** severity 별 개수. 필터 버튼에 숫자를 붙인다 */
export function severityBuckets(findings: readonly Finding[]): Array<{
  severity: Severity
  count: number
}> {
  const order: Severity[] = ['critical', 'major', 'minor', 'trivial', 'info', 'none']
  return order
    .map((severity) => ({
      severity,
      count: findings.filter((f) => f.severity === severity).length,
    }))
    .filter((b) => b.count > 0)
}
