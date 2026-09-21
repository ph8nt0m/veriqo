/**
 * @veriqo/checks — pre-merge checks · request changes workflow (ADR-0017).
 *
 * **판정 로직과 시행 강도를 분리한다.** 체크는 "위반인가"만 답하고, 그것이
 * 머지를 막을지는 모드가 정한다 — 섞으면 모드를 바꿀 때 판정까지 흔들린다.
 */

export {
  AGENT_CONSTRAINTS,
  type AgentVerdict,
  BUILTIN_PROMPTS,
  type BuiltinPrompt,
  buildCheckPrompt,
  CHECK_SCHEMA,
  type CustomIssue,
  enabledChecks,
  type PrContext,
  type PromptInput,
  statusFromVerdict,
  toCheckResult,
  validateCustomChecks,
} from './agent.js'
export {
  type ApprovalDecision,
  type ApprovalInput,
  confirmHead,
  evaluateApproval,
  HOLD_LABEL,
  HOLD_NEXT_STEP,
  type HoldReason,
  holdMessage,
} from './approval.js'
export {
  canBlockMerge,
  postMergeFrom,
  preMergeFrom,
  requestChangesEnabled,
  requestedReviewersOnly,
} from './config.js'
export {
  type CoverageReport,
  coverage,
  DEFAULT_THRESHOLD,
  type Documented,
  docstringsCheck,
  LANG_RULES,
  ruleFor,
  type TouchedFunction,
} from './docstrings.js'
export {
  type ActionIssue,
  type ActionOutcome,
  type ActionSelection,
  applySkip,
  isRecipePr,
  MAX_ACTION_NAME,
  MAX_ACTION_PROMPT,
  MAX_ACTIONS,
  type MergeEvent,
  OUTPUT_MODE_LABEL,
  type OutputMode,
  type PostMergeAction,
  RECIPE_PREFIX,
  type RunDecision,
  recipeBranch,
  recipeTitle,
  renderOutcomes,
  renderSelections,
  SECTION_TITLE,
  shouldRunActions,
  validateActions,
} from './post-merge.js'
export {
  blockingChecks,
  hasMore,
  needsAttention,
  PREVIEW_LIMIT,
  preview,
  type RenderOptions,
  renderChecks,
  summarize,
} from './render.js'
export {
  type CheckCache,
  type CheckJob,
  checkFingerprint,
  type FoldOptions,
  foldedChecks,
  parseVerdict,
  planChecks,
  type RunChecksOptions,
  type RunChecksResult,
  readFoldedChecks,
  runPreMergeChecks,
} from './run.js'
export {
  BUILTIN_CHECKS,
  type BuiltinCheck,
  blocksMerge,
  CHECK_MODES,
  CHECK_STATUSES,
  type CheckConfig,
  type CheckMode,
  type CheckResult,
  type CheckStatus,
  type CustomCheck,
  DEFAULT_MODE,
  type DocstringsConfig,
  isConclusive,
  MAX_CUSTOM_INSTRUCTIONS,
  MAX_CUSTOM_NAME,
  modeOf,
  type PreMergeConfig,
  STATUS_BADGE,
  statusFor,
} from './types.js'

export const PACKAGE_NAME = '@veriqo/checks' as const
