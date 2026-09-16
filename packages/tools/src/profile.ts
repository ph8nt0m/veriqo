import type { Diagnostic, Severity } from './diagnostics.js'
import type { Profile } from './registry.js'

/**
 * profile(chill/assertive)의 **툴별 룰 매핑** (research/04 §tools④ 전수표).
 *
 * 조사에서 확인한 것: 프로파일 차이는 대부분 **설정 파일 생성이 아니라 출력
 * 필터**다. Flake8 은 chill 에서 error 만 남기고, RuboCop 은 양쪽 프로파일에서
 * `Naming` cop 을 빼고, SQLFluff 는 chill 에서 좁은 룰셋만 본다.
 *
 * 그래서 설정을 만들어 리포에 떨어뜨리는 대신 **진단을 걸러낸다.** 이유:
 * - 사용자 리포에 파일을 만들지 않는다 (ADR-0005 의 "놀라움을 만들지 않는다")
 * - 프로젝트 설정이 있으면 그대로 쓰는 1계층과 충돌하지 않는다
 * - 툴이 CLI 로 룰 선택을 지원하면 **그쪽이 먼저다** (`profileArgs`) —
 *   애초에 안 도는 것이 걸러내는 것보다 빠르다. 여기는 CLI 로 표현할 수
 *   없는 것만 맡는다
 *
 * **설정 파일을 생성해야만 되는 툴**(detekt·Regal·PHPStan)은 아직 레지스트리에
 * 없다. 없는 툴의 설정 생성기를 미리 쓰지 않는다.
 */

/** 룰 코드 패턴. `*` 로 끝나면 접두사, 아니면 완전 일치 */
export type RulePattern = string

export type RuleFilter = {
  /** 이 심각도 미만은 버린다 */
  minSeverity?: Severity
  /** 이 패턴에 맞는 룰을 버린다 */
  drop?: readonly RulePattern[]
  /** 이 패턴에 맞는 것만 남긴다. `drop` 보다 강하다 */
  keepOnly?: readonly RulePattern[]
}

export type ProfileRules = {
  /** 두 프로파일 모두에 적용한다 */
  always?: RuleFilter
  chill?: RuleFilter
  assertive?: RuleFilter
}

const SEVERITY_RANK: Record<Severity, number> = { error: 3, warning: 2, info: 1 }

/**
 * 툴별 프로파일 규칙.
 *
 * 여기 **없는 툴은 필터하지 않는다.** 조사표에 없는 툴을 추측해서 거르면
 * 사용자는 왜 지적이 사라졌는지 알 수 없다.
 */
export const PROFILE_RULES: Readonly<Record<string, ProfileRules>> = {
  flake8: {
    // 조사표: chill 은 warning·convention 을 걸러 **error 만** 남긴다.
    // `parseFlake8` 이 `F`·`E9` 만 error 로 매긴다 — 그 정의와 한 쌍이다.
    chill: { minSeverity: 'error' },
  },
  pylint: {
    chill: {
      minSeverity: 'error',
      // 조사표: chill 은 warning·convention 에 더해 `E0401`·`C0301` 도 뺀다.
      // `E0401`(import 불가)은 error 라서 심각도만으로는 안 걸러진다 — 우리는
      // 의존성을 설치하지 않고 보므로 거의 항상 오탐이다.
      // 파서가 `symbol` 을 쓰므로 코드와 symbol 을 둘 다 적는다.
      drop: ['E0401', 'import-error', 'C0301', 'line-too-long'],
    },
  },
  rubocop: {
    // 조사표: **양 프로파일에서** 이 cop 들을 뺀다. 순수 취향 문제라
    // 리포마다 답이 다르고, 지적해 봐야 논쟁만 생긴다.
    always: { drop: ['Naming/*', 'Style/StringLiterals', 'Layout/IndentationStyle'] },
    // chill 은 security + 확정 런타임 버그, assertive 는 거기에 버그·deprecation.
    chill: { minSeverity: 'error' },
    assertive: { minSeverity: 'warning' },
  },
  sqlfluff: {
    // 조사표: layout·capitalization·style-preference·고노이즈 reference 룰은
    // **양쪽에서** 제외한다.
    always: {
      drop: [
        'LT*', // layout — 포매터의 일이다
        'CP*', // capitalisation — 취향이다
        'RF*', // references — 고노이즈
        'AL01', // 암묵적/명시적 alias 취향
        'AL02',
        'AL07',
        'CV01', // `!=` vs `<>`
        'CV08', // LEFT vs RIGHT JOIN
        'CV10', // 따옴표 취향
        'CV11', // 캐스팅 표기 취향
        'ST06', // select 대상 순서
        'ST07', // USING vs ON
      ],
    },
    // chill 은 **잘못된 결과·런타임 실패를 유발하는** 좁은 룰셋만 본다.
    // 다섯 코드는 sqlfluff 4.3.0 `rules` 출력에서 뜻을 확인했다.
    chill: {
      keepOnly: [
        'AM02', // bare UNION
        'AM07', // set 연산의 컬럼 수 불일치
        'AM08', // 암묵적 cross join
        'AL04', // 중복 테이블 alias
        'CV05', // `=`/`!=` 로 NULL 비교
      ],
    },
  },
}

export type FilterResult = {
  kept: Diagnostic[]
  /**
   * 프로파일 때문에 버린 수.
   *
   * **숨기지 않는다.** 툴이 조용한 이유가 "깨끗해서"인지 "우리가 걸러서"인지
   * 구별되지 않으면, 사용자는 툴이 안 도는 줄 안다.
   */
  dropped: number
}

/**
 * 프로파일 규칙으로 진단을 거른다.
 *
 * `always` 를 먼저 적용하고 프로파일별 규칙을 뒤에 적용한다 — `always` 가
 * "어느 프로파일에서도 보고 싶지 않다"는 뜻이기 때문이다.
 */
export function applyProfile(
  toolId: string,
  profile: Profile,
  diagnostics: readonly Diagnostic[],
): FilterResult {
  const rules = PROFILE_RULES[toolId]
  if (rules === undefined) return { kept: [...diagnostics], dropped: 0 }

  const filters = [rules.always, rules[profile]].filter((f): f is RuleFilter => f !== undefined)
  if (filters.length === 0) return { kept: [...diagnostics], dropped: 0 }

  const kept = diagnostics.filter((d) => filters.every((f) => passes(d, toolId, f)))
  return { kept, dropped: diagnostics.length - kept.length }
}

function passes(d: Diagnostic, toolId: string, f: RuleFilter): boolean {
  if (f.minSeverity !== undefined && SEVERITY_RANK[d.severity] < SEVERITY_RANK[f.minSeverity]) {
    return false
  }
  const code = bareRule(d.rule, toolId)
  if (f.keepOnly?.some((p) => matches(code, p)) === false) return false
  if (f.drop?.some((p) => matches(code, p)) === true) return false
  return true
}

/** `flake8:F401` → `F401`. 접두사가 없으면 그대로 */
function bareRule(rule: string, toolId: string): string {
  return rule.startsWith(`${toolId}:`) ? rule.slice(toolId.length + 1) : rule
}

/**
 * `*` 로 끝나면 접두사 일치, 아니면 완전 일치.
 *
 * **접두사를 기본으로 두지 않는다.** `E` 를 적으면 `E0401` 뿐 아니라 모든
 * `E*` 가 사라진다 — 의도한 것보다 훨씬 많이 지운다.
 */
function matches(code: string, pattern: RulePattern): boolean {
  return pattern.endsWith('*') ? code.startsWith(pattern.slice(0, -1)) : code === pattern
}
