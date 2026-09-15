import type { CodeRabbitConfig } from '@veriqo/config'
import type { Delivery } from './pipeline.js'

/**
 * Finishing Touches 7종 (ADR-0018 Part 2).
 *
 * **기본값을 손으로 정하지 않는다** — 공식 스키마가 갖고 있고 `loadConfig` 가
 * 채운다 (ADR-0006). 여기서 하는 일은 그것을 우리 모양으로 옮기는 것뿐이다.
 *
 * 하나만 기본이 꺼져 있다: `simplify`. 스키마가 그렇게 정했고, 취향 변경을
 * 자동으로 밀어 넣는 액션이라 그럴 만하다.
 */

export const TOUCH_ACTIONS = [
  'autofix',
  'fix_ci',
  'docstrings',
  'resolve_merge_conflict',
  'unit_tests',
  'simplify',
] as const
export type TouchAction = (typeof TOUCH_ACTIONS)[number]

export type ActionSpec = {
  action: TouchAction
  /** 사용자에게 보이는 이름 */
  label: string
  /** 이 액션을 부르는 명령 (ADR-0016) */
  command: string
  /** 전달 방식 기본값 */
  defaultDelivery: Delivery
  /** 사용자가 전달 방식을 고를 수 있나 */
  deliveryChoosable: boolean
  /** 워크스루 체크박스에 쓸 한 줄 */
  summary: string
}

/**
 * 액션 정의.
 *
 * `defaultDelivery` 가 액션마다 다른 데는 이유가 있다:
 * - **Autofix 는 커밋**이다. 지적을 고치는 것이므로 같은 PR 에 있어야 리뷰어가
 *   한 번에 본다
 * - **Fix CI 는 스택 PR**이다. CI 수정은 본 변경과 관심사가 다르고, 잘못되면
 *   원본 브랜치까지 깨진다
 * - **docstrings 는 별도 PR**이다. 문서 추가가 기능 변경 diff 에 섞이면
 *   리뷰가 불가능해진다
 * - **충돌 해결은 커밋**이다. 브랜치에 머지 커밋으로 남아야 의미가 있다
 */
export const ACTION_SPECS: Record<TouchAction, ActionSpec> = {
  autofix: {
    action: 'autofix',
    label: 'Autofix',
    command: 'autofix',
    defaultDelivery: 'commit',
    deliveryChoosable: true,
    summary: '미해결 지적을 고친다',
  },
  fix_ci: {
    action: 'fix_ci',
    label: 'Fix CI failures',
    command: 'fix-ci',
    // 본 변경과 관심사가 다르고, 잘못되면 원본 브랜치까지 깨진다.
    defaultDelivery: 'stacked_pr',
    deliveryChoosable: true,
    summary: '실패한 CI 를 고친다',
  },
  docstrings: {
    action: 'docstrings',
    label: 'Generate docstrings',
    command: 'generate docstrings',
    // 문서 추가가 기능 변경 diff 에 섞이면 리뷰가 불가능해진다.
    defaultDelivery: 'stacked_pr',
    deliveryChoosable: false,
    summary: '문서 주석을 생성한다',
  },
  resolve_merge_conflict: {
    action: 'resolve_merge_conflict',
    label: 'Resolve merge conflicts',
    command: 'resolve merge conflict',
    defaultDelivery: 'commit',
    deliveryChoosable: false,
    summary: '머지 충돌을 푼다',
  },
  unit_tests: {
    action: 'unit_tests',
    label: 'Generate unit tests',
    command: 'generate unit tests',
    defaultDelivery: 'stacked_pr',
    deliveryChoosable: true,
    summary: '단위 테스트를 생성한다 (프로젝트의 기존 프레임워크를 쓴다)',
  },
  simplify: {
    action: 'simplify',
    label: 'Simplify code',
    command: 'simplify',
    defaultDelivery: 'stacked_pr',
    deliveryChoosable: true,
    summary: '코드를 단순화한다',
  },
}

export type CustomRecipe = {
  /** ≤100자, 대소문자 무시 유일 */
  name: string
  instructions: string
  enabled: boolean
}

export type TouchConfig = {
  enabled: Record<TouchAction, boolean>
  custom: CustomRecipe[]
}

type Reviews = NonNullable<CodeRabbitConfig['reviews']>
type RawTouches = NonNullable<Reviews['finishing_touches']>

/**
 * 설정에서 Finishing Touches 를 읽는다.
 *
 * 기본값은 스키마가 갖고 있으므로 여기서 다시 정하지 않는다. `loadConfig` 가
 * 채우지 않은 경우(스키마 없이 직접 만든 객체)만 `true` 로 떨어지는데,
 * **`simplify` 는 예외로 `false`** 다 — 유일하게 기본이 꺼진 액션이라
 * 잘못 켜지면 사용자가 요청하지 않은 변경이 생긴다.
 */
export function touchesFrom(config: CodeRabbitConfig): TouchConfig {
  const raw = (config.reviews?.finishing_touches ?? {}) as RawTouches
  const enabled = {} as Record<TouchAction, boolean>
  for (const a of TOUCH_ACTIONS) {
    const node = (raw as Record<string, { enabled?: boolean } | undefined>)[a]
    // `simplify` 만 기본 false 다 (ADR-0018). 나머지 6종은 켜져 있다.
    enabled[a] = node?.enabled ?? a !== 'simplify'
  }
  return { enabled, custom: toRecipes(raw.custom) }
}

/**
 * 커스텀 레시피를 옮긴다.
 *
 * **빠진 필드를 조용히 버리지 않는다.** 빈 문자열로 옮겨 검증이 잡게 한다 —
 * 여기서 버리면 사용자는 자기 레시피가 왜 안 도는지 알 수 없다.
 */
function toRecipes(raw: RawTouches['custom']): CustomRecipe[] {
  if (!Array.isArray(raw)) return []
  return (raw as Array<{ enabled?: boolean; name?: string; instructions?: string }>).map((r) => ({
    name: r?.name ?? '',
    instructions: r?.instructions ?? '',
    enabled: r?.enabled !== false,
  }))
}

export const MAX_RECIPE_NAME = 100
export const MAX_RECIPE_INSTRUCTIONS = 10_000
export const MAX_RECIPES = 20

export type RecipeIssue = { name: string; problem: string }

/**
 * 레시피 설정을 검증한다.
 *
 * 이름이 **대소문자 무시로 유일**해야 한다 — `run <name>` 이 이름으로 고르는데
 * 둘이 있으면 어느 것이 돌았는지 알 수 없고, 그 결과는 커밋으로 남는다.
 */
export function validateRecipes(recipes: readonly CustomRecipe[]): RecipeIssue[] {
  const issues: RecipeIssue[] = []
  if (recipes.length > MAX_RECIPES) {
    issues.push({
      name: '(전체)',
      problem: `레시피는 최대 ${MAX_RECIPES}개다 (${recipes.length}개)`,
    })
  }
  const seen = new Set<string>()
  for (const r of recipes) {
    const name = r.name.trim()
    if (name === '') issues.push({ name: r.name, problem: '이름이 비어 있다' })
    else if (name.length > MAX_RECIPE_NAME) {
      issues.push({ name, problem: `이름이 ${MAX_RECIPE_NAME}자를 넘는다 (${name.length}자)` })
    }
    const key = name.toLowerCase()
    if (seen.has(key)) issues.push({ name, problem: '이름이 겹친다 (대소문자 무시)' })
    seen.add(key)

    const inst = r.instructions.trim()
    if (inst === '') issues.push({ name, problem: '지시문이 비어 있다' })
    else if (inst.length > MAX_RECIPE_INSTRUCTIONS) {
      issues.push({
        name,
        problem: `지시문이 ${MAX_RECIPE_INSTRUCTIONS}자를 넘는다 (${inst.length}자)`,
      })
    }
  }
  return issues
}

/**
 * 이름으로 레시피를 찾는다. **대소문자를 무시한다** — 설정의 유일성 규칙과
 * 같은 기준이어야 사용자가 적은 대로 동작한다.
 */
export function findRecipe(
  recipes: readonly CustomRecipe[],
  name: string,
): CustomRecipe | undefined {
  const key = name.trim().toLowerCase()
  return recipes.find((r) => r.name.trim().toLowerCase() === key && r.enabled)
}

/**
 * 꺼진 액션을 요청했을 때의 안내.
 *
 * **어디를 고치면 되는지 가리킨다.** "지원하지 않는다"만 말하면 사용자는
 * 기능이 없는 것인지 꺼 둔 것인지 알 수 없다 (ADR-0018 Part 4).
 */
export function disabledMessage(action: TouchAction): string {
  return [
    `\`${ACTION_SPECS[action].label}\` 이 꺼져 있다.`,
    `\`.coderabbit.yaml\` 의 \`reviews.finishing_touches.${action}.enabled\` 를 \`true\` 로 바꾸면 켜진다.`,
  ].join(' ')
}
