/**
 * @veriqo/core — 리뷰 엔진 · 프로바이더 어댑터 · diff 정규화 · Finding 스키마
 *
 * diff 정규화와 patchId 가 멱등성의 전부다 (ADR-0003).
 * "같은 변경을 두 번 리뷰하지 않는다"가 이 패키지의 계약이다.
 */

export {
  type NormalizeOptions,
  normalizeDiff,
  normalizeFile,
  patchId,
  type ReviewKeyParts,
  reviewKey,
  stableHash,
} from './diff/normalize.js'
export {
  type ChangeKind,
  changedLineCount,
  type FileDiff,
  type Hunk,
  type HunkLine,
  parseUnifiedDiff,
} from './diff/parse.js'
export {
  baseOf,
  type CollectedDiff,
  collectDiff,
  collectDiffWithScope,
  type ResolvedScope,
  resolveScope,
  ScopeError,
  type ScopeFlags,
  validateScope,
} from './diff/scope.js'
export {
  CONTEXT_EXPAND_LINES,
  type ExpandedLine,
  type ExpandRequest,
  expandContext,
  type FileView,
  fileIsWhitespaceOnly,
  fileView,
  isWhitespaceOnly,
  lastNewLine,
  RICH_KINDS,
  type RichKind,
  richKind,
  type SplitRow,
  sameIgnoringWhitespace,
  splitRows,
} from './diff/view.js'
export {
  adjustSeverity,
  CATEGORIES,
  CATEGORY_BADGE,
  type Category,
  type Effort,
  EXPLOITABILITY,
  type Exploitability,
  effortLabel,
  FINDING_SCHEMA_VERSION,
  FINDING_TYPES,
  type Finding,
  type FindingType,
  findingFingerprint,
  findingId,
  type Provenance as FindingProvenance,
  REACHABILITY,
  type Reachability,
  SEVERITIES,
  SEVERITY_BADGE,
  type Severity,
  severityRank,
  VERDICTS,
  type Verdict,
} from './finding.js'
export {
  currentBranch,
  defaultBranch,
  GitError,
  type GitOptions,
  git,
  gitWithInput,
  headSha,
  mergeBase,
  normalizeRemote,
  repoIdentity,
  repoRoot,
} from './git/run.js'
export {
  type HookOptions,
  hookBlock,
  hooksDir,
  type InstallResult,
  installPrePushHook,
  isHookInstalled,
  uninstallPrePushHook,
} from './hook.js'
export {
  type AssembledPrompt,
  type AssembleOptions,
  assemblePrompt,
  auditPrefix,
  type BuiltPrefix,
  buildPrefix,
  type ContextPack,
  DIMENSION_INSTRUCTIONS,
  DIMENSIONS,
  type Dimension,
  type LinterDiagnostic,
  type PrefixIssue,
  type PrMeta,
  type ReferenceDoc,
  type RuleEntry,
  renderFileDiff,
  type SectionOrigin,
  withSuffix,
} from './prompt/assemble.js'
export {
  formatMaskHits,
  isConfigPath,
  knownSecretValues,
  looksLikeLiteralSecret,
  type MaskHit,
  type MaskKind,
  type MaskOptions,
  type MaskResult,
  MIN_ASSIGNED_SECRET_LENGTH,
  marker as maskMarker,
  maskAll,
  maskDeep,
  maskFileDiffs,
  maskSecrets,
  SECRET_ENV_NAME,
} from './prompt/mask.js'
export {
  beginShutdown,
  interruptAllChildren,
  isShuttingDown,
  liveChildCount,
  trackChild,
  waitForChildren,
} from './provider/children.js'
export {
  BUILD_CHECK_TOOL_POLICY,
  buildArgs,
  type ClaudeOptions,
  collectResult,
  ProviderError,
  REVIEW_DISALLOWED,
  REVIEW_TOOL_POLICY,
  type RunHandle,
  runClaude,
  ToolLockError,
  type ToolLockPolicy,
  toolLockViolation,
} from './provider/claude.js'
export {
  DEVIN_MAX_SESSIONS,
  DEVIN_PERMISSIONS,
  DEVIN_RESTORE_STEP_MS,
  DEVIN_TIMEOUT_MS,
  DEVIN_TOOL_NOTE,
  DevinError,
  type DevinOptions,
  devinSlots,
  extractJson,
  normalizeOutput,
  normalizeSeverity,
  noteDevinRateLimit,
  parseDevinRateLimit,
  restoreDevinSession,
  runDevin,
  stripRepoConfig,
} from './provider/devin.js'
export {
  didNoWork,
  needsUserAction,
  type ProviderEvent,
  parseEventLine,
  RETRY_CATEGORIES,
  type RetryCategory,
} from './provider/events.js'
export {
  enterSessionDir,
  type SweptProcess,
  sweepLeftovers,
  sweepLeftoversUnder,
} from './provider/leftovers.js'
export { lightProvider, type ModelHandle, runModel } from './provider/model.js'
export {
  defaultDevinLightModel,
  MAX_TURNS as OPENROUTER_MAX_TURNS,
  OpenRouterError,
  type OpenRouterOptions,
  type ProviderChoiceLike,
  providerFromEnv,
  runOpenRouter,
  STRUCTURED_TOOL,
} from './provider/openrouter.js'
export {
  globTool,
  grepTool,
  MAX_READ_BYTES,
  READ_ONLY_TOOLS,
  readTool,
  resolveInside,
  runTool,
  TOOL_NAMES,
  ToolDenied,
  type ToolResult,
} from './provider/tools.js'
export {
  type ActiveReview,
  activeReviews,
  beginDrain,
  cancelReview,
  isDraining,
  pendingWork,
  trackReview,
  trackWork,
  waitForReviews,
} from './review/active.js'
export {
  type AnalyzeOptions,
  changedLineNumbers,
  runStaticAnalysis,
  type StaticAnalysisResult,
  toolProfile,
} from './review/analyze.js'
export {
  applyGate,
  DEFAULT_MIN_CONFIDENCE,
  DEFAULT_STRICTNESS,
  formatHeld,
  type GateConfig,
  type GateResult,
  type HeldFinding,
  isBotAuthor,
  type Strictness,
  skipReason,
  thresholdsFor,
} from './review/gate.js'
export {
  carryForward,
  type IncrementalPlan,
  planIncremental,
} from './review/incremental.js'
export { languageInstruction } from './review/language.js'
export {
  findLocalCheckouts,
  type LinkedSpec,
  type LinkResolution,
  MAX_LINKED,
  parseLinkedRefs,
  type ResolvedRef,
  remoteMatches,
  renderLinkInfo,
  resolveLinkedRepos,
} from './review/linked.js'
export {
  changedSymbols,
  MAX_SYMBOLS,
  renderUsages,
  scanUsages,
  type Usage,
  type UsageScan,
} from './review/linked-usage.js'
export { mapPool, Semaphore } from './review/pool.js'
export {
  MAX_SIZE_PENALTY_MS,
  queuePriority,
  sizePenaltyMs,
  withQueuePriority,
} from './review/priority.js'
export {
  type RenderOptions,
  renderJson,
  renderText,
  severityCounts,
  sortFindings,
} from './review/render.js'
export {
  configHash,
  DEFAULT_CONCURRENCY,
  ENGINE_VERSION,
  type ExtraSection,
  type FindingRowLike,
  findingToRow,
  type ProgressEvent,
  type ProviderChoice,
  REVIEW_EFFORT,
  REVIEW_MODEL,
  ReviewError,
  type ReviewErrorCode,
  type ReviewRequest,
  type ReviewResult,
  type ReviewUsage,
  rowToFinding,
  runReview,
  STALE_RUNNING_SECONDS,
  systemPrompt,
} from './review/run.js'
export {
  type CandidateFinding,
  type FindingContext,
  type ParsedOutput,
  parseReviewOutput,
  REVIEW_OUTPUT_SCHEMA,
  type RejectedCandidate,
  type ReviewOutput,
  toFinding,
} from './review/schema.js'
export {
  assembleSummaryPrompt,
  parseSummaryOutput,
  SUMMARY_OUTPUT_SCHEMA,
  summarySuffix,
} from './review/summarize.js'
export {
  applyVerdict,
  assembleVerifyPrompt,
  parseVerifyOutput,
  VERIFY_OUTPUT_SCHEMA,
  VERIFY_SYSTEM_PROMPT,
  VERIFY_VERDICTS,
  type VerifyResult,
  type VerifyVerdict,
  verifySuffix,
} from './review/verify.js'
export {
  type AnchorCheck,
  type AnchorIndex,
  buildAnchorIndex,
  type LineRange,
  resolveAnchor,
} from './scm/anchor.js'
export {
  type AppCredentials,
  type AppToken,
  AppTokenSource,
  AppTokens,
  appCredentialsFrom,
  appJwt,
  fetchInstallationToken,
  maskCredentials,
} from './scm/app-auth.js'
export {
  CODEOWNERS_PATHS,
  matchesPattern,
  type OwnerRule,
  ownersFor,
  parseCodeowners,
} from './scm/codeowners.js'
export {
  applyCredentials,
  CredentialsError,
  defaultCredentialsPath,
  loadCredentialsFile,
  type StoredCredentials,
} from './scm/credentials-file.js'
export {
  applySummary,
  DEFAULT_SUMMARY_PLACEHOLDER,
  DEFAULT_TITLE_PLACEHOLDER,
  SUMMARY_BEGIN,
  SUMMARY_END,
  shouldWriteSummary,
  shouldWriteTitle,
  stripSummary,
  summaryPlaceholder,
  titlePlaceholder,
} from './scm/description.js'
export {
  configuredReviewersFrom,
  type GatherDeps,
  gatherSuggestions,
  type Suggestions,
} from './scm/gather.js'
export {
  decideCheck,
  GithubAdapter,
  GithubError,
  type GithubOptions,
  ghLinkLookups,
  parsePrUrl,
  VERIQO_CHECK_CONTEXT,
} from './scm/github.js'
export {
  autoApplyLabels,
  autoAssignReviewers,
  type ConstrainResult,
  constrainLabels,
  exclusiveGroupsFrom,
  type LabelRule,
  labelRulesFrom,
} from './scm/labels.js'
export {
  decideQueueCheck,
  type PriorReview as QueuePriorReview,
  parseQueueRef,
  QUEUE_PREFIX,
  type QueueDecision,
  type QueuedGroup,
  type SyncResult as MergeQueueSyncResult,
  syncMergeQueue,
} from './scm/merge-queue.js'
export {
  listOrgOpenPrs,
  listOrgRepos,
  OrgError,
  type OrgPr,
  type OrgRepo,
  SEARCH_PAGE,
  type SearchNode,
  toOrgPrs,
  validateOrg,
} from './scm/org.js'
export {
  buildSuggestion,
  patchApplies,
  patchToSuggestion,
  type SuggestionResult,
} from './scm/patch.js'
export {
  FINDING_MARKER,
  findingMarker,
  type RenderCommentOptions,
  readMarker,
  renderInlineComment,
  renderRateLimitComment,
  renderReviewFailedComment,
  renderWalkthrough,
  sortForDisplay,
  stripHtmlComments,
  WALKTHROUGH_MARKER,
  type WalkthroughInput,
  walkthroughMarker,
} from './scm/render.js'
export {
  isBot,
  MAX_RELATED_ISSUES,
  MAX_RELATED_PRS,
  MAX_REVIEWERS,
  REVIEWER_BASES,
  type RelatedItem,
  type ReviewerBasis,
  type ReviewerEvidence,
  relatedIssues,
  relatedPrs,
  type SuggestedReviewer,
  suggestReviewers,
} from './scm/suggest.js'
export {
  type CheckState,
  type ExistingComment,
  type FailingCheck,
  type IssueSummary,
  type PostResult,
  // SCM 이 돌려주는 PR 정보. 컨텍스트 팩의 `PrMeta`(assemble.ts)와 다른 타입이다 —
  // 전자는 API 응답, 후자는 프롬프트에 넣을 것.
  type PrMeta as ScmPrMeta,
  type PrRef,
  prSlug,
  type ScmAdapter,
} from './scm/types.js'
export {
  type ChangedFilesRow,
  FILE_CHANGE_LIMIT,
  overFileLimit,
  type Profile as ReviewProfile,
  partitionByProfile,
  profileOf,
  type RenderWalkthroughOptions,
  type ReviewEffort,
  renderFullWalkthrough,
  type SectionToggles,
  togglesFrom,
  type WalkthroughData,
} from './scm/walkthrough.js'
export {
  baseRefFor,
  defaultWorkspaceRoot,
  ensureRepo,
  isLocked,
  lockedRepos,
  PR_REF_PREFIX,
  preparePr,
  preparePrWorktree,
  prLockKey,
  prunePrWorktrees,
  prWorktreeDir,
  repoDir,
  repoLockKey,
  type WorkspaceOptions,
  withRepoLock,
} from './scm/workspace.js'
export {
  applyFilter,
  axesOf,
  type DriverStatus,
  type FindingAxes,
  type MergeReadiness,
  mergeReadiness,
  producedFindings,
  type ReadinessBand,
  type ReadinessConfidence,
  type ReadinessDriver,
  type ReadinessInput,
  RUN_STATUS_LABEL,
  type RunStatus,
  ro,
  SECTION_HINT,
  SECTION_LABEL,
  severityBuckets,
  TRIAGE_ORDER,
  type Triaged,
  type TriageSection,
  triage,
  type ViewableFinding,
  type ViewFilter,
  type ViewStatus,
} from './triage.js'
export {
  RISKY_REPO_FILES,
  scanRiskyFiles,
  type TrustFinding,
  trustWarning,
} from './trust.js'
export {
  CLUSTER_THRESHOLD,
  CLUSTER_WINDOW_MS,
  detectPushCluster,
  type GateDecision,
  type GatingConfig,
  gatingFrom,
  isSuperseded,
  type PrSnapshot,
  shouldReview,
} from './watch/gating.js'

export const PACKAGE_NAME = '@veriqo/core' as const
