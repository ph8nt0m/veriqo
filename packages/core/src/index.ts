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
  currentBranch,
  defaultBranch,
  GitError,
  type GitOptions,
  git,
  gitWithInput,
  headSha,
  mergeBase,
  repoRoot,
} from './git/run.js'

export const PACKAGE_NAME = '@veriqo/core' as const
