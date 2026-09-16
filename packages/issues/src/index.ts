/**
 * @veriqo/issues — Issue Enrichment · Planner (ADR-0019).
 *
 * **출력 형식은 커스터마이즈할 수 없다.** 사용자가 이 코멘트를 스크립트로
 * 파싱하고 있을 수 있고, 형식이 우리 취향으로 바뀌면 그것이 깨진다.
 */

export {
  type Assignee,
  decideLabels,
  decideUpdate,
  ENRICH_MARKER,
  type EnrichInput,
  type IssueRef,
  isEnrichment,
  type LabelDecision,
  type LabelRule,
  type PrRef,
  renderEnrichment,
  triggersPlanning,
  type UpdateDecision,
  type UpdateInput,
} from './enrich.js'
export {
  buildPlanPrompt,
  type DesignChoice,
  isPlan,
  type ParsedPlan,
  type Phase,
  PLAN_MARKER,
  PLAN_OUTPUT_SCHEMA,
  PLAN_SECTIONS,
  type Plan,
  type PlanPromptInput,
  type PlanSection,
  parsePlan,
  type ResearchItem,
  renderPlan,
  SECTION_TITLE,
  type Task,
} from './plan.js'

export const PACKAGE_NAME = '@veriqo/issues' as const
