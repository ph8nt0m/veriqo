/**
 * @veriqo/store — SQLite + Drizzle · reviewKey 멱등성 · 벡터 스토어
 *
 * `reviewKey` UNIQUE 가 "같은 변경을 두 번 리뷰하지 않는다"를 DB 레벨에서 강제한다 (ADR-0003).
 */

export {
  type AcceptanceCounts,
  acceptanceCounts,
  type DismissalRow,
  dismissalHistory,
  type FeedbackKind,
  feedbackKinds,
  type PriorFindingRow,
  priorFindings,
  recordFeedback,
} from './acceptance.js'
export {
  type CommentKind,
  forgetPrs,
  getPrState,
  isProcessed,
  markProcessed,
  type ProcessedComment,
  type PrStatePatch,
  type PrStateRow,
  processedIds,
  setPrState,
} from './commands.js'
export {
  appliedMigrations,
  blobsDir,
  closeDb,
  type Db,
  dataDir,
  dbPath,
  type OpenOptions,
  openDb,
  SCHEMA_VERSION,
} from './db.js'
export {
  addLearning,
  candidateLearnings,
  deleteLearning,
  findLearning,
  type LearningRow,
  type LearningStats,
  type LearningUpdate,
  type ListFilter as LearningListFilter,
  learningStats,
  listLearnings,
  type NewLearning,
  neverUsedLearnings,
  promoteMergedPr,
  purgeLearnings,
  recordUsage,
  sourcePrs,
  updateLearning,
} from './learnings.js'
export { latestPlan, type NewPlan, type PlanRow, planHistory, savePlan } from './plans.js'
export { markRead, markUnread, readIds } from './read.js'
export {
  findRepo,
  isTrusted,
  listRepos,
  type RepoRow,
  setTrusted,
  upsertRepo,
} from './repos.js'
export {
  activeFindings,
  cancelRunningByTrigger,
  cancelStaleRunning,
  clearDimensionResults,
  deleteReview,
  dismissFinding,
  type FindingRow,
  type FinishInput,
  findByKey,
  findingCounts,
  findLastReviewed,
  findReusable,
  findReviewById,
  finishReview,
  heldFindings,
  isDismissed,
  loadCheckVerdict,
  loadDimensionResult,
  type NewFinding,
  type NewReview,
  precisionStats,
  prune,
  type RepoSummary,
  type ReviewFindingCount,
  type ReviewRow,
  type ReviewStatus,
  recentReviews,
  repoSummaries,
  saveCheckVerdict,
  saveDimensionResult,
  saveFindings,
  saveRejected,
  startReview,
  type TriggerKind,
} from './reviews.js'
export {
  agentTranscripts,
  changeStacks,
  checkVerdicts,
  dismissals,
  feedback,
  findings,
  firedTriggers,
  learnings,
  plans,
  processedComments,
  prState,
  readFindings,
  rejectedCandidates,
  repos,
  reviews,
  schema,
  securityLearnings,
  watchedOrgs,
} from './schema.js'
export {
  buildIndex,
  type Doc,
  DUPLICATE_RATIO,
  type Hit,
  type Index,
  partitionHits,
  search as similaritySearch,
  tokenize,
} from './similarity.js'
export {
  deleteStack,
  findStack,
  MAX_SNAPSHOTS,
  type NewStack,
  recentStacks,
  type StackRow,
  saveStack,
} from './stacks.js'
export {
  type FiredTrigger,
  firedKeys,
  forgetFired,
  forgetPrTriggers,
  markFired,
} from './triggers.js'
export {
  activeWatchedOrgs,
  getWatchedOrg,
  listWatchedOrgs,
  recordPoll,
  removeWatchedOrg,
  upsertWatchedOrg,
  type WatchedOrgInput,
  type WatchedOrgRow,
} from './watch.js'

export const PACKAGE_NAME = '@veriqo/store' as const
