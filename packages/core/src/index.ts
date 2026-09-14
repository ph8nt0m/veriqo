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
  collectDiff,
  type ResolvedScope,
  resolveScope,
  ScopeError,
  type ScopeFlags,
  validateScope,
} from './diff/scope.js'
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
  type SectionOrigin,
  withSuffix,
} from './prompt/assemble.js'

export {
  buildArgs,
  type ClaudeOptions,
  collectResult,
  ProviderError,
  REVIEW_TOOL_POLICY,
  type RunHandle,
  runClaude,
  ToolLockError,
  type ToolLockPolicy,
  toolLockViolation,
} from './provider/claude.js'

export {
  didNoWork,
  needsUserAction,
  type ProviderEvent,
  parseEventLine,
  RETRY_CATEGORIES,
  type RetryCategory,
} from './provider/events.js'

export {
  type AnalyzeOptions,
  changedLineNumbers,
  runStaticAnalysis,
  type StaticAnalysisResult,
  toolProfile,
} from './review/analyze.js'
export { languageInstruction } from './review/language.js'
export { mapPool, Semaphore } from './review/pool.js'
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
  type FindingRowLike,
  findingToRow,
  type ProgressEvent,
  REVIEW_EFFORT,
  REVIEW_MODEL,
  ReviewError,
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

export const PACKAGE_NAME = '@veriqo/core' as const
