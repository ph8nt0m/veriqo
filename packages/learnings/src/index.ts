/**
 * @veriqo/learnings — learnings · 수락 판정 · 지식 베이스 (ADR-0008).
 *
 * **"resolve 했다"를 수락으로 세지 않는다**가 이 패키지의 계약이다.
 */

export {
  ACCEPTED_RULES,
  type Acceptance,
  type AcceptanceSignals,
  type AcceptedRule,
  isLearnable,
  judgeAcceptance,
  NOT_ACCEPTED_RULES,
  type NotAcceptedRule,
} from './acceptance.js'

export const PACKAGE_NAME = '@veriqo/learnings' as const
