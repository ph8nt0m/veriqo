/**
 * Pre-merge checks (ADR-0017).
 *
 * **상태 4개를 흐리지 않는다.** `Inconclusive` 는 `Passed` 가 아니다 — 판정할
 * 수 없었다는 뜻이고, 차단하지도 않는다. 둘을 같이 칠하면 사용자가 "검사했고
 * 괜찮았다"로 읽는다 (ADR-0020 의 조용한 화면 문제와 같은 뿌리다).
 */

/** 내장 체크 4종 */
export const BUILTIN_CHECKS = ['docstrings', 'title', 'description', 'issue_assessment'] as const
export type BuiltinCheck = (typeof BUILTIN_CHECKS)[number]

/** 시행 모드 3단계. 기본은 `warning` — 비차단이다 */
export const CHECK_MODES = ['off', 'warning', 'error'] as const
export type CheckMode = (typeof CHECK_MODES)[number]

export const CHECK_STATUSES = ['passed', 'warning', 'error', 'inconclusive'] as const
export type CheckStatus = (typeof CHECK_STATUSES)[number]

export const STATUS_BADGE: Record<CheckStatus, string> = {
  error: '❌ Error',
  warning: '⚠️ Warning',
  passed: '✅ Passed',
  inconclusive: '❓ Inconclusive',
}

/**
 * 이 상태가 머지를 막나.
 *
 * **`error` 하나뿐이다.** `inconclusive` 는 판정 실패이지 위반이 아니므로
 * 막지 않는다 — 막으면 분석할 수 없는 파일 하나가 PR 을 인질로 잡는다.
 */
export function blocksMerge(status: CheckStatus): boolean {
  return status === 'error'
}

/** 판정이 실제로 났나. `inconclusive` 는 나지 않은 것이다 */
export function isConclusive(status: CheckStatus): boolean {
  return status === 'passed' || status === 'warning' || status === 'error'
}

export type CheckResult = {
  /** 체크 이름. 커스텀이면 사용자가 지은 이름 */
  name: string
  /** 무엇을 확인했나. 테이블의 `Objective` 열 */
  objective: string
  status: CheckStatus
  /** 왜 이 판정인가. 테이블에는 앞부분만, 전체는 `Full details` 에 */
  explanation: string
  /** 어떻게 고치나. 통과했으면 비어도 된다 */
  resolution?: string
  /** 이 PR 에서 무시되었나. 무시해도 **결과를 지우지 않는다** */
  ignored?: boolean
  /** 누가 무시했나 */
  ignoredBy?: string
}

export type CheckConfig = {
  mode?: CheckMode
}

export type DocstringsConfig = CheckConfig & {
  /** 커버리지 임계(%). 기본 80 */
  threshold?: number
}

export type CustomCheck = {
  /** ≤50자, 유일 */
  name: string
  mode?: CheckMode
  /** ≤1000자 자연어 */
  instructions: string
  /**
   * 빌드·테스트 실행을 허용한다. **기본 false.**
   *
   * 로컬 실행이면 기술적으로 가능하지만 막는다 — CodeRabbit 과 판정이 달라지면
   * 패리티가 아니다 (ADR-0017). 완화는 이 옵트인 키로만 한다.
   */
  allowBuild?: boolean
}

export const MAX_CUSTOM_NAME = 50
export const MAX_CUSTOM_INSTRUCTIONS = 1000

export type PreMergeConfig = {
  docstrings?: DocstringsConfig
  title?: CheckConfig & { requirements?: string }
  description?: CheckConfig
  issue_assessment?: CheckConfig
  custom_checks?: CustomCheck[]
}

/** 모드 기본값. **`warning` 이다** — 켜자마자 머지를 막으면 아무도 안 켠다 */
export const DEFAULT_MODE: CheckMode = 'warning'

export function modeOf(config: CheckConfig | undefined): CheckMode {
  return config?.mode ?? DEFAULT_MODE
}

/**
 * 위반을 모드에 따라 상태로 바꾼다.
 *
 * 판정 로직과 시행 강도를 **분리한다**. 체크는 "위반인가"만 답하고, 그것이
 * 머지를 막을지는 모드가 정한다 — 섞으면 모드를 바꿀 때 판정까지 흔들린다.
 */
export function statusFor(violated: boolean, mode: CheckMode): CheckStatus {
  if (!violated) return 'passed'
  return mode === 'error' ? 'error' : 'warning'
}
