/**
 * @veriqo/tools — 정적분석 2계층 (ADR-0005 · 0010).
 *
 * 두 규칙이 이 패키지의 전부다:
 * 1. 프로젝트 설정이 있으면 **그대로** 쓴다. 없으면 profile 기반으로 만든다.
 * 2. 리포가 통제하는 실행 가능 코드는 **절대 로드하지 않는다.** 그런 설정이
 *    보이면 그 툴을 스킵한다 — 린터 설정 하나가 임의 코드 실행 경로다.
 */

export {
  CI_CONFIG_PATHS,
  type CiFile,
  type CiToolMatch,
  detectCiTools,
  isCiConfigPath,
  stripYamlComments,
} from './ci.js'
export {
  type CiError,
  DEFAULT_CI_ERROR_LIMIT,
  normalizePath as normalizeCiPath,
  type ParseOptions as CiParseOptions,
  parseCiLog,
  stripAnsi,
} from './ci-log.js'
export {
  type ChangedLines,
  type Diagnostic,
  dedupeDiagnostics,
  filterToChangedLines,
  qualifyRule,
  renderToolSection,
  type Severity as DiagnosticSeverity,
  sortDiagnostics,
} from './diagnostics.js'
export {
  availableRunners,
  COMMANDS,
  type CommandSpec,
  DEFAULT_TOOL_TIMEOUT_MS,
  type ExecuteOptions,
  executeTool,
  type RunResult,
  resolveRunner,
} from './execute.js'
export {
  findExecutable,
  type InstallOutcome,
  installBinary,
  unsafeMembers,
} from './install.js'
export {
  hasParser,
  normalizePath,
  normalizeSeverity,
  PARSERS,
  type ParseContext,
  type Parser,
  parseActionlint,
  parseAstGrep,
  parseBiome,
  parseEslint,
  parseFlake8,
  parseGolangci,
  parseHadolint,
  parseMarkdownlint,
  parseOxlint,
  parsePylint,
  parseRubocop,
  parseRuff,
  parseSarif,
  parseShellcheck,
  parseSqlfluff,
  parseStylelint,
  parseYamllint,
} from './parse.js'
export {
  applyProfile,
  type FilterResult as ProfileFilterResult,
  PROFILE_RULES,
  type ProfileRules,
  type RuleFilter,
} from './profile.js'
export {
  type ArchiveKind,
  type Availability,
  binaryUrl,
  consentText,
  MANIFESTS,
  manifestFor,
  type OsArch,
  PLATFORMS,
  type PlanInput as ProvisionPlanInput,
  type Platform as ToolPlatform,
  planProvision,
  platformKey,
  type ResolvedAsset,
  RUNNERS,
  type RunCommand,
  type Runner,
  resolveAsset,
  runCommandFor,
  type ToolManifest,
} from './provision.js'
export {
  matchesTool,
  type Profile,
  TOOLS,
  type ToolSpec,
  targetsFor,
  toolById,
} from './registry.js'
export {
  checkAstGrepConfig,
  checkBiomeConfig,
  checkEslintConfig,
  checkGolangciConfig,
  checkOxlintConfig,
  checkPylintConfig,
  checkRubocopConfig,
  checkSwiftlintConfig,
  compareVersions,
  ESLINT_PLUGIN_ALLOWLIST,
  extractEslintPlugins,
  RUBOCOP_ALLOWLIST,
  type SafetyVerdict,
} from './safety.js'
export {
  formatSkip,
  type PlanInput,
  planTool,
  planTools,
  type SkipReason,
  type ToolPlan,
} from './skip.js'

export const PACKAGE_NAME = '@veriqo/tools' as const
