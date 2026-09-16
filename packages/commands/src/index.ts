/**
 * @veriqo/commands — `@veriqo` 명령 표면 (ADR-0016).
 *
 * 25개 명령 × 위치 제약 × 별칭. **선언적 테이블 하나가 정본**이고 파서·안내·
 * `help` 가 모두 그것을 읽는다 — 구현과 안내가 벌어질 수 없다.
 *
 * 여기 있는 것은 전부 순수 함수다. 진입 경로(PR 코멘트 폴링·웹훅·CLI)에
 * 독립적이어야 같은 핸들러를 셋 다 쓸 수 있다 (ADR-0003).
 */

export {
  type AutoReviewInput,
  type AutoReviewState,
  autoReviewState,
  type IgnoreSnapshot,
  ignoreLines,
  resumeDecision,
} from './autoreview.js'
export {
  type CheckboxComment,
  type CheckboxDeps,
  type CheckboxOutcome,
  type CheckboxPlan,
  type PlanInput,
  planCheckboxRun,
  runCheckboxes,
  triggerKey,
} from './checkbox.js'
export {
  type CommentLike,
  type Detected,
  type DetectOptions,
  detectCommands,
  NONE_PROCESSED,
  ownCommentIds,
  type ProcessedIds,
  siteOf,
} from './detect.js'
export {
  type CommandContext,
  type CommandResult,
  type DispatchOptions,
  dispatch,
  type Handler,
  type HandlerMap,
} from './dispatch.js'
export { type Flags, parseFlags, tokenize, unknownFlagMessage } from './flags.js'
export {
  buildHandlers,
  type CommandServices,
  type DiagramReport,
  formatQuota,
  type ImportOutcome,
  importPath,
  type PlanReport,
  type QuotaInfo,
  type TextReport,
  type TouchReport,
  type TouchRequest,
  triggerSiteOf,
} from './handlers.js'
export { helpText } from './help.js'
export {
  ALLOWED_OVERRIDE_KEYS,
  extractYamlFence,
  type OverrideResult,
  overrideRejectionMessage,
  validateOverride,
  yamlKeyPaths,
} from './override.js'
export {
  afterHandle,
  DEFAULT_HANDLE,
  missingArgsMessage,
  type ParsedCommand,
  type ParseOptions,
  type ParseResult,
  parseCommand,
  sliceArgs,
  stripFences,
  wrongSiteMessage,
} from './parse.js'
export {
  DEFAULT_COMMAND_INTERVAL_SECONDS,
  type PollDeps,
  type PollOutcome,
  pollCommands,
} from './poll.js'
export {
  ALIASES_LONGEST_FIRST,
  COMMANDS,
  type CommandName,
  type CommandSite,
  type CommandSpec,
  findCommand,
  notImplementedMessage,
  SITE_LABEL,
} from './registry.js'

export const PACKAGE_NAME = '@veriqo/commands' as const
