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
export {
  DECAY_FLOOR,
  DECAY_MIN_DISMISSALS,
  DECAY_PER_DISMISSAL,
  DECAY_WINDOW_DAYS,
  type DecayMap,
  type DismissalEvent,
  decayByCategory,
  decayedConfidence,
  decayNote,
} from './decay.js'
export {
  type AddressedVerdict,
  type DetectInput,
  detectAddressed,
  type PriorFinding,
  signalsFrom,
} from './detect.js'
export {
  buildChatPrompt,
  CHAT_OUTPUT_SCHEMA,
  type ChatAnswer,
  type ChatPromptInput,
  type ExtractedLearning,
  type ParsedChat,
  parseChatOutput,
} from './extract.js'
export {
  type ImportedLearning,
  type ImportResult,
  MAX_IMPORT_LEARNINGS,
  parseCsv,
  parseLearningCsv,
  parseLearningFile,
} from './import.js'
export {
  LEARNED_FILE,
  needsWrite,
  type RenderOptions as LearnedFileOptions,
  renderLearnedFile,
} from './learned-file.js'
export {
  DEFAULT_TOLERANCE,
  type DetectionRate,
  detectionRate,
  detectMissed,
  type HumanComment,
  MIN_SAMPLE,
  type MissedHit,
  type MissedInput,
  type MissedResult,
  type OurFinding,
} from './missed.js'
export {
  type Applicability,
  type ApplicabilityInput,
  approvalDelayOf,
  autoApproveAt,
  configuredScope,
  isApplicable,
  isOptedOut,
  type KnowledgeConfig,
  LEARNING_SCOPES,
  LEARNING_SOURCES,
  LEARNING_STATUSES,
  type Learning,
  type LearningScope,
  type LearningSource,
  type LearningStatus,
  MAX_APPROVAL_DELAY_DAYS,
  matchesFilePattern,
  normalizeFilePattern,
  type ResolvedScope,
  resolveLearningScope,
  rowToLearning,
  sanitizeLearningText,
} from './record.js'
export {
  type AddedLearning,
  LEARNINGS_ADDED_TITLE,
  learningSummary,
  renderLearningsAdded,
  renderLearningsBlock,
} from './render.js'
export {
  MAX_PROMPT_LEARNINGS,
  type SelectInput,
  type Selection,
  selectLearnings,
  toRuleEntries,
} from './select.js'
export {
  buildVocabPrompt,
  type FeedbackSample,
  MAX_VOCABULARY,
  MIN_REPEATS,
  type ParsedVocab,
  type PathProposal,
  parseVocabulary,
  proposePathInstructions,
  renderProposals,
  renderProposalYaml,
  renderVocabulary,
  type Term,
  VOCAB_OUTPUT_SCHEMA,
} from './vocabulary.js'

export const PACKAGE_NAME = '@veriqo/learnings' as const
