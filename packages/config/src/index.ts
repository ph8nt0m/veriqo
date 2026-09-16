/**
 * @veriqo/config — CodeRabbit 설정 스키마 소비 · 계층 병합 · 출처 추적
 *
 * 설정의 정본은 `schema/coderabbit-schema.v2.json` 이다 (ADR-0006).
 * 값을 손으로 전사하지 않는다. 타입과 기본값은 전부 그 스키마에서 나온다.
 */

export {
  compileFilters,
  DEFAULT_PATH_FILTERS,
  decidePath,
  type FilterDecision,
  type FilterRule,
  filterPaths,
  instructionsFor,
  type PathInstruction,
} from './filters.js'
export type { CodeRabbitConfig } from './generated/types.js'
export {
  DEFAULT_GUIDELINE_PATTERNS,
  detectGuidelineMisuse,
  detectGuidelines,
  type GuidelineDoc,
  type GuidelinePattern,
  guidelinesFor,
  isCrossRepoRef,
} from './guidelines.js'
export {
  CONFIG_FILENAMES,
  findConfigFile,
  formatWithProvenance,
  LAYER_NAMES,
  type LoadedFile,
  type LoadOptions,
  loadConfig,
  type ResolvedConfig,
} from './load.js'
export {
  DEFAULTS_LAYER,
  type Json,
  type Layer,
  mergeLayer,
  mergeLayers,
  type Provenance,
  resolveInheritanceChain,
} from './merge.js'
export {
  type ConfigPreview,
  configPreview,
  type PreviewInput,
  type PreviewRow,
  searchConfigKeys,
} from './preview.js'
export {
  type ConfigIssue,
  formatIssue,
  rawSchema,
  schemaDefaults,
  type ValidationResult,
  validateConfig,
} from './schema.js'

export const PACKAGE_NAME = '@veriqo/config' as const
