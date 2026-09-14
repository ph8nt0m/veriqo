import type {
  Category,
  Effort,
  Finding,
  FindingType,
  MergeReadiness,
  ReadinessBand,
  ReadinessConfidence,
  ReadinessDriver,
  Severity,
  Triaged,
  TriageSection,
  ViewableFinding,
  ViewStatus,
} from '@veriqo/core'

/**
 * 데몬 API 의 응답 모양.
 *
 * `@veriqo/core` 의 타입을 **다시 정의하지 않고 그대로 쓴다.** 대시보드가 자기
 * 어휘를 만들면 severity·verdict 같은 닫힌 집합이 둘로 갈라지고, 한쪽만 고쳐지는
 * 순간 화면이 조용히 거짓말을 한다.
 */

export type {
  Category,
  Effort,
  Finding,
  FindingType,
  MergeReadiness,
  ReadinessBand,
  ReadinessConfidence,
  ReadinessDriver,
  Severity,
  Triaged,
  TriageSection,
  ViewableFinding,
  ViewStatus,
}

export type Session = {
  token: string
  version: string
  pid: number
  port: number
  /** UI 가 번들로 서브되고 있나. false 면 개발 서버에서 보고 있다 */
  bundled: boolean
}

export type RepoEntry = {
  repoId: string
  /** 로컬 워킹 트리 경로. 없으면 DB 에 리뷰만 있고 리포 등록이 없다 */
  path?: string
  trusted: boolean
  reviews: number
  lastStartedAt: number
  lastStatus: ViewStatus
}

export type ReviewListItem = {
  id: number
  reviewKey: string
  patchId: string
  status: ViewStatus
  trigger: string
  startedAt: number
  finishedAt?: number
  costUsd: number
  durationMs?: number
  statusDetail?: string
  /** 무시되지 않은 finding 수 */
  findings: number
  /** severity 별 개수. 0 인 버킷은 없다 */
  bySeverity: Partial<Record<Severity, number>>
}

export type SeverityBucket = { severity: Severity; count: number }

export type ReviewDetail = {
  id: number
  status: ViewStatus
  reviewKey: string
  patchId: string
  repoId: string
  trigger: string
  startedAt: number
  finishedAt?: number
  durationMs?: number
  costUsd: number
  statusDetail?: string
  /** 실제로 돌아간 정적분석 도구 수. null 이면 기록되지 않은 옛 리뷰다 */
  toolsRan?: number
  /** 게이트가 보류한 수 */
  heldCount?: number
  buckets: SeverityBucket[]
  triage: Triaged
  readiness: MergeReadiness
  /** 필터 전 전체 */
  total: number
  /** 필터 후 보이는 수 */
  visible: number
}

/** 진행 상황 SSE 페이로드. 종류가 많으므로 좁히지 않고 최소만 읽는다 */
export type ProgressLine = { kind?: string; message?: string; [k: string]: unknown }
