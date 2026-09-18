/**
 * @veriqo/stack — Change Stack 구조 (ADR-0020).
 *
 * **range 가 핵심이다.** 요약·finding·앵커가 파일이 아니라 range 에 붙는다.
 */

export { type BuildInput, buildStack, deferred, synthetic } from './build.js'
export {
  type AnchoredFinding,
  allPaths,
  anchorFindings,
  type ChangeStack,
  DIAGRAM_KINDS,
  type Diagram,
  type DiagramKind,
  fileCount,
  isComplete,
  type Layer,
  type LayerFile,
  originLabel,
  RANGE_COMPLEXITY,
  type Range,
  type RangeComplexity,
  STACK_ORIGINS,
  type StackOrigin,
} from './model.js'
export {
  buildStackPrompt,
  STACK_DIFF_BUDGET,
  STACK_OUTPUT_SCHEMA,
  type StackPromptInput,
} from './prompt.js'
export {
  decideRecovery,
  keepOnFailure,
  RECOVERY_ACTIONS,
  RECOVERY_LABEL,
  type RecoveryAction,
  type RecoveryDecision,
  type RecoveryInput,
} from './recovery.js'
export {
  type ArchEdge,
  type ArchitectureImpact,
  architectureImpact,
  type BlastNode,
  type BlastRadius,
  blastRadius,
  findCycles,
  type LayerSummary,
  type Overview,
  overview,
  PRIMARY_VIEW_LABEL,
  PRIMARY_VIEWS,
  type PrimaryView,
} from './views.js'

export const PACKAGE_NAME = '@veriqo/stack' as const
