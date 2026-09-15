/**
 * @veriqo/touches — Finishing Touches (ADR-0018).
 *
 * **리뷰는 읽기 전용이고 수정은 별도 세션이다.** 두 세션을 섞지 않는 것이
 * 이 패키지의 설계 전제다 (ADR-0010).
 */

export {
  type BuildResult,
  buildNote,
  type ConflictCheck,
  collectInstructions,
  conflictStop,
  type Delivery,
  type DeliveryDecision,
  type DeliveryInput,
  decideDelivery,
  type Instruction,
  noopReport,
  resolveScope,
  type Scope,
  type ScopeInput,
  type TriggerSite,
} from './pipeline.js'
export {
  assertWritePolicySane,
  canOpenWriteSession,
  MAX_DIRECT_COMMITS,
  WRITE_SESSION_POLICY,
  WRITE_TOOLS,
  type WriteGateDecision,
  type WriteGateInput,
} from './policy.js'

export const PACKAGE_NAME = '@veriqo/touches' as const
