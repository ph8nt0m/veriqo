import type { Severity } from '@veriqo/core'

/**
 * AI Deep Scan — Map → Investigate → Verify (ADR-0021 3단계).
 *
 * 세 단계로 나눈 이유가 명확하다: **룰 기반 결과는 후보 신호일 뿐이고,
 * 리포 증거로 확인되기 전에는 보고되지 않는다.** Verify 단계가 인용된 코드를
 * 다시 열어 중복·완화됨·추측성·테스트전용·데드코드·도달불가 후보를 기각한다.
 *
 * 그리고 **PR Findings 와 Agent Findings 는 별개 결과 집합**이다. PR 리뷰에서
 * 나온 보안 지적과 Deep Scan 결과를 한 통에 담으면, 스캔을 안 돌린 리포에서
 * PR 지적이 "스캔 결과"처럼 보인다.
 */

export const SCAN_PHASES = ['map', 'investigate', 'verify'] as const
export type ScanPhase = (typeof SCAN_PHASES)[number]

export const PHASE_LABEL: Record<ScanPhase, string> = {
  map: 'Map — 진입점·신뢰 경계·통제·sink·설정을 매핑한다',
  investigate: 'Investigate — 후보를 찾는다',
  verify: 'Verify — 인용 코드를 다시 열어 기각한다',
}

/** Attack surface 5 lane (ADR-0021) */
export const SURFACE_LANES = [
  'entry_points',
  'trust_boundaries',
  'access_controls',
  'sinks',
  'security_config',
] as const
export type SurfaceLane = (typeof SURFACE_LANES)[number]

export const LANE_LABEL: Record<SurfaceLane, string> = {
  entry_points: '진입점',
  trust_boundaries: '신뢰 경계',
  access_controls: '접근 통제',
  sinks: 'Sink',
  security_config: '보안 설정',
}

/**
 * 맵 소스 3가지.
 *
 * **커버리지 %의 의미를 이것이 정한다** (ADR-0021). 문서 표현:
 * *"알려진 리뷰된 표면의 100%는 리포 전체가 매핑·검증됐다는 뜻이 아니다."*
 */
export const MAP_SOURCES = ['scanned', 'declared', 'inferred'] as const
export type MapSource = (typeof MAP_SOURCES)[number]

export type SurfaceItem = {
  lane: SurfaceLane
  name: string
  file: string
  line: number
  source: MapSource
}

export type Coverage = {
  /** 매핑된 항목 수 */
  mapped: number
  /** 실제로 스캔해서 확인한 수 */
  scanned: number
  /** 0~100. **`mapped` 대비이지 리포 전체 대비가 아니다** */
  percent: number
  /** 그 사실을 화면에 쓴다 */
  caveat: string
}

/**
 * 커버리지.
 *
 * **분모를 분명히 한다.** "100%" 가 "리포 전체를 봤다"로 읽히면 안 된다 —
 * 우리가 아는 표면의 100% 일 뿐이고, 모르는 표면은 분모에 없다.
 */
export function coverage(items: readonly SurfaceItem[]): Coverage {
  const scanned = items.filter((i) => i.source === 'scanned').length
  const mapped = items.length
  return {
    mapped,
    scanned,
    percent: mapped === 0 ? 0 : Math.round((scanned / mapped) * 100),
    caveat:
      '**매핑된 표면 대비**다. 리포 전체가 매핑·검증됐다는 뜻이 아니다 — 모르는 표면은 분모에 없다.',
  }
}

/** Verify 가 후보를 기각하는 이유 (ADR-0021) */
export const REJECT_REASONS = [
  'duplicate',
  'mitigated',
  'speculative',
  'test_only',
  'dead_code',
  'unreachable',
] as const
export type RejectReason = (typeof REJECT_REASONS)[number]

export const REJECT_LABEL: Record<RejectReason, string> = {
  duplicate: '이미 보고된 것과 같다',
  mitigated: '완화 조치가 이미 있다',
  speculative: '추측이다 — 코드에서 확인되지 않는다',
  test_only: '테스트 코드에만 있다',
  dead_code: '호출되지 않는 코드다',
  unreachable: '실행 경로에 도달하지 않는다',
}

export type Candidate = {
  id: string
  file: string
  line: number
  title: string
  severity: Severity
  /**
   * 룰이 찾았나.
   *
   * **룰 기반 결과는 후보 신호일 뿐이다** — 리포 증거로 확인되기 전에는
   * 보고되지 않는다 (ADR-0021).
   */
  fromRule: boolean
  /** Verify 가 인용한 코드를 다시 열어 확인했나 */
  verifiedInSource: boolean
  /** 기각 사유. 있으면 보고하지 않는다 */
  rejected?: RejectReason
}

export type VerifyResult = {
  /** 보고할 것 */
  reported: Candidate[]
  /** 기각된 것과 이유. **버리되 셈은 남긴다** */
  rejected: Array<{ candidate: Candidate; reason: RejectReason }>
  /** 확인되지 않아 보류한 것 */
  unverified: Candidate[]
}

/**
 * Verify 단계.
 *
 * **확인되지 않은 것을 보고하지 않는다.** 그리고 확인 실패와 기각을
 * 구분한다 — 전자는 "아직 모른다"이고 후자는 "봤는데 아니다"다. 둘을 합치면
 * 스캔이 놓친 것과 스캔이 판단한 것이 섞인다.
 */
export function verify(candidates: readonly Candidate[]): VerifyResult {
  const reported: Candidate[] = []
  const rejected: VerifyResult['rejected'] = []
  const unverified: Candidate[] = []

  for (const c of candidates) {
    if (c.rejected !== undefined) {
      rejected.push({ candidate: c, reason: c.rejected })
      continue
    }
    if (!c.verifiedInSource) {
      unverified.push(c)
      continue
    }
    reported.push(c)
  }
  return { reported, rejected, unverified }
}

/**
 * 스캔 결과 요약 한 줄.
 *
 * **보고 수만 쓰지 않는다.** 기각·보류 수가 없으면 "0건"이 "안전하다"로
 * 읽힌다 — 실제로는 스캔이 아무것도 확인하지 못했을 수 있다.
 */
export function summarize(r: VerifyResult): string {
  const parts = [`보고 ${r.reported.length}건`]
  if (r.rejected.length > 0) parts.push(`기각 ${r.rejected.length}건`)
  if (r.unverified.length > 0) parts.push(`**확인 못 함 ${r.unverified.length}건**`)
  if (r.reported.length === 0 && r.unverified.length === 0 && r.rejected.length === 0) {
    return '후보가 없었다 — 스캔이 돌았고 아무것도 올라오지 않았다'
  }
  return parts.join(' · ')
}

/** 주간 스케줄 (ADR-0021: 1개, IANA 타임존) */
export type Schedule = {
  /** 0=일요일 */
  weekday: number
  /** 0~23 */
  hour: number
  /** IANA 타임존. 예: `Asia/Seoul` */
  timezone: string
}

export type ScheduleVerdict = { ok: true } | { ok: false; reason: string }

export function validateSchedule(s: Schedule): ScheduleVerdict {
  if (!Number.isInteger(s.weekday) || s.weekday < 0 || s.weekday > 6) {
    return { ok: false, reason: 'weekday 는 0~6 이어야 한다' }
  }
  if (!Number.isInteger(s.hour) || s.hour < 0 || s.hour > 23) {
    return { ok: false, reason: 'hour 는 0~23 이어야 한다' }
  }
  // **타임존을 검증한다.** 틀린 타임존으로 저장하면 스캔이 엉뚱한 시각에
  // 돌고, 사용자는 왜 안 도는지 알 수 없다.
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: s.timezone })
  } catch {
    return { ok: false, reason: `타임존을 알 수 없다: ${s.timezone}` }
  }
  return { ok: true }
}
