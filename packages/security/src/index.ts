/**
 * @veriqo/security — reachability · security learnings · deep scan · 내보내기
 *
 * **PR Findings 와 Agent Findings 는 별개 결과 집합이다** (ADR-0021).
 * 한 통에 담으면 스캔을 안 돌린 리포에서 PR 지적이 "스캔 결과"처럼 보인다.
 */

export {
  type Candidate,
  type Coverage,
  coverage,
  LANE_LABEL,
  MAP_SOURCES,
  type MapSource,
  PHASE_LABEL,
  REJECT_LABEL,
  REJECT_REASONS,
  type RejectReason,
  SCAN_PHASES,
  type ScanPhase,
  type Schedule,
  type ScheduleVerdict,
  SURFACE_LANES,
  type SurfaceItem,
  type SurfaceLane,
  summarize,
  type VerifyResult,
  validateSchedule,
  verify,
} from './deepscan.js'
export {
  type AgentShareOptions,
  CSV_COLUMNS,
  csvCell,
  EXPORT_FORMATS,
  type ExportFormat,
  type SarifOptions,
  toAgentMarkdown,
  toCsv,
  toJson,
  toSarif,
} from './export.js'
export {
  type ApplyInput,
  type ApplyVerdict,
  appliesTo,
  canResolve,
  DISMISS_LABEL,
  type DismissOption,
  type DismissResult,
  dismissEffect,
  MAX_LISTED,
  MAX_RESOLVE_CONTEXT,
  type ResolveInput,
  type ResolveVerdict,
  resolveScope,
  SCOPE_LABEL,
  SECURITY_SCOPES,
  type SecurityLearning,
  type SecurityScope,
} from './learnings.js'
export {
  type AdjustInput,
  type AdjustResult,
  adjustSecuritySeverity,
  type ChainStep,
  chainGaps,
  judgeReachability,
  type ReachabilityEvidence,
  type ReachabilityVerdict,
} from './reachability.js'

export const PACKAGE_NAME = '@veriqo/security' as const
