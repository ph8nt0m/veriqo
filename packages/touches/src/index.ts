/**
 * @veriqo/touches — Finishing Touches (ADR-0018).
 *
 * **리뷰는 읽기 전용이고 수정은 별도 세션이다.** 두 세션을 섞지 않는 것이
 * 이 패키지의 설계 전제다 (ADR-0010).
 */

export {
  ACTION_SPECS,
  type ActionSpec,
  type CustomRecipe,
  disabledMessage,
  findRecipe,
  MAX_RECIPE_INSTRUCTIONS,
  MAX_RECIPE_NAME,
  MAX_RECIPES,
  type RecipeIssue,
  TOUCH_ACTIONS,
  type TouchAction,
  type TouchConfig,
  touchesFrom,
  validateRecipes,
} from './actions.js'
export { conflictFiles, type MergeSimulation, simulateMerge } from './conflict.js'
export {
  type BranchPlan,
  type CleanCheck,
  type CommitInput,
  type CommitResult,
  commitChanges,
  createStackedPr,
  currentBranch,
  DeliverError,
  deliveryLabel,
  ensureCleanStart,
  type GitOptions,
  headSha,
  planBranch,
  type StackedPrInput,
  type StackedPrResult,
  type WorkingTree,
  workingTree,
} from './deliver.js'
export {
  type ExecuteInput,
  executeTouch,
  type TouchOutcome,
} from './execute.js'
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
export {
  type AutofixInput,
  buildTouchPrompt,
  COMMON_RULES,
  commitMessage,
  type DocstringsInput,
  type FixCiInput,
  type PromptContext,
  type RecipeInput,
  type TouchPromptInput,
  type UnitTestsInput,
} from './prompt.js'
export {
  type CheckedTrigger,
  conflictingTriggers,
  conflictMessage,
  decodeTrigger,
  encodeTrigger,
  findChecked,
  type RenderInput,
  recipeNames,
  renderTouches,
  SECTION_TITLE,
  TRIGGER_MARKER,
  type TriggerId,
} from './render.js'
export {
  type BuildCommand,
  DEFAULT_VERIFY_TIMEOUT_MS,
  detectBuildCommand,
  type VerifyOptions,
  verifyBuild,
} from './verify.js'

export const PACKAGE_NAME = '@veriqo/touches' as const
