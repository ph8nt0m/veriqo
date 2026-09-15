import { ACTION_SPECS, type CustomRecipe, type TouchAction, type TouchConfig } from './actions.js'
import type { Delivery } from './pipeline.js'

/**
 * 워크스루의 ✨ Finishing Touches 섹션 (ADR-0018 Part 4).
 *
 * 체크박스가 트리거다. 사용자가 체크하면 웹훅·폴링이 그 편집을 보고 액션을
 * 돌린다 — 명령을 외우지 않아도 되는 경로다.
 *
 * **꺼진 액션은 체크박스를 숨긴다.** 보이는데 안 되면 고장으로 읽히고,
 * 사용자가 체크해 놓고 기다린다.
 */

export const SECTION_TITLE = '✨ Finishing Touches'

/** 체크박스 한 줄을 다시 알아보기 위한 표식 */
export const TRIGGER_MARKER = 'veriqo:touch'

export type TriggerId =
  | { kind: 'action'; action: TouchAction; delivery: Delivery }
  | { kind: 'recipe'; name: string }

/**
 * 체크박스 표식을 만든다.
 *
 * 본문 글자가 아니라 **표식으로 식별한다.** 글자로 맞추면 번역·오타·사용자
 * 편집에 깨지고, 그러면 체크해도 아무 일이 없다.
 */
export function encodeTrigger(id: TriggerId): string {
  const value =
    id.kind === 'action' ? `${id.action}:${id.delivery}` : `recipe:${encodeURIComponent(id.name)}`
  return `<!-- ${TRIGGER_MARKER}:${value} -->`
}

export function decodeTrigger(line: string): TriggerId | undefined {
  const m = new RegExp(`<!--\\s*${TRIGGER_MARKER}:([^\\s>]+)\\s*-->`).exec(line)
  const raw = m?.[1]
  if (raw === undefined) return undefined
  if (raw.startsWith('recipe:')) {
    return { kind: 'recipe', name: decodeURIComponent(raw.slice('recipe:'.length)) }
  }
  const [action, delivery] = raw.split(':')
  if (action === undefined || (delivery !== 'commit' && delivery !== 'stacked_pr')) return undefined
  if (!(action in ACTION_SPECS)) return undefined
  return { kind: 'action', action: action as TouchAction, delivery }
}

export type RenderInput = {
  config: TouchConfig
  /** 미해결 finding 이 있나. 없으면 Autofix 체크박스를 내지 않는다 */
  hasUnresolved: boolean
  /** 실패한 CI 체크가 있나. **감지됐을 때만** Fix CI 를 낸다 */
  hasFailingChecks: boolean
  /** 머지 충돌이 있나 */
  hasConflicts: boolean
}

/**
 * 섹션을 그린다.
 *
 * **할 수 있는 것만 낸다.** 미해결 지적이 없는데 Autofix 체크박스를 두면
 * 체크해도 "고칠 것이 없다"가 돌아오고, 그것은 버그처럼 보인다.
 */
export function renderTouches(input: RenderInput): string {
  const lines: string[] = []

  if (input.config.enabled.autofix && input.hasUnresolved) {
    lines.push(
      box('Push a commit to this branch', {
        kind: 'action',
        action: 'autofix',
        delivery: 'commit',
      }),
      box('Create a new PR with the fixes', {
        kind: 'action',
        action: 'autofix',
        delivery: 'stacked_pr',
      }),
    )
  }

  // **실패 체크가 감지됐을 때만** 낸다 (ADR-0018 Part 4).
  if (input.config.enabled.fix_ci && input.hasFailingChecks) {
    lines.push(
      box('Commit on current branch', { kind: 'action', action: 'fix_ci', delivery: 'commit' }),
      box('Create stacked PR', { kind: 'action', action: 'fix_ci', delivery: 'stacked_pr' }),
    )
  }

  if (input.config.enabled.resolve_merge_conflict && input.hasConflicts) {
    lines.push(
      box('Resolve merge conflicts', {
        kind: 'action',
        action: 'resolve_merge_conflict',
        delivery: 'commit',
      }),
    )
  }

  for (const a of ['docstrings', 'unit_tests', 'simplify'] as const) {
    if (!input.config.enabled[a]) continue
    const spec = ACTION_SPECS[a]
    lines.push(
      box(`${spec.label} — ${spec.summary}`, {
        kind: 'action',
        action: a,
        delivery: spec.defaultDelivery,
      }),
    )
  }

  for (const r of input.config.custom) {
    if (!r.enabled || r.name.trim() === '') continue
    lines.push(box(`Run \`${r.name}\``, { kind: 'recipe', name: r.name }))
  }

  if (lines.length === 0) return ''
  return [
    `### ${SECTION_TITLE}`,
    '',
    ...lines,
    '',
    '체크하면 실행된다. 명령으로도 부를 수 있다 — `@veriqo help` 참고.',
  ].join('\n')
}

function box(label: string, id: TriggerId): string {
  return `- [ ] ${label} ${encodeTrigger(id)}`
}

export type CheckedTrigger = { id: TriggerId; label: string }

/**
 * 편집된 본문에서 **체크된** 항목을 찾는다.
 *
 * 이전 본문과 비교하지 않는다 — 우리가 그린 것은 항상 미체크이므로, 체크된
 * 것이 있다는 사실 자체가 사용자의 행동이다. 처리 후에는 코멘트를 다시 그려
 * 미체크로 되돌린다.
 */
export function findChecked(body: string): CheckedTrigger[] {
  const out: CheckedTrigger[] = []
  for (const line of body.split('\n')) {
    if (!/^\s*-\s*\[[xX]\]/.test(line)) continue
    const id = decodeTrigger(line)
    if (id === undefined) continue
    const label = line
      .replace(/^\s*-\s*\[[xX]\]\s*/, '')
      .replace(/<!--[^>]*-->/g, '')
      .trim()
    out.push({ id, label })
  }
  return out
}

/**
 * 상호배타 검사.
 *
 * Autofix 의 두 체크박스를 **둘 다 켜면 실행하지 않는다.** 하나를 골라
 * 돌리면 사용자가 고르지 않은 쪽이 일어나고, 커밋은 되돌리기 번거롭다.
 */
export function conflictingTriggers(checked: readonly CheckedTrigger[]): TouchAction[] {
  const byAction = new Map<TouchAction, number>()
  for (const c of checked) {
    if (c.id.kind !== 'action') continue
    byAction.set(c.id.action, (byAction.get(c.id.action) ?? 0) + 1)
  }
  return [...byAction.entries()].filter(([, n]) => n > 1).map(([a]) => a)
}

export function conflictMessage(actions: readonly TouchAction[]): string {
  const names = actions.map((a) => ACTION_SPECS[a].label).join(', ')
  return `${names} 의 전달 방식을 둘 다 체크했다. 하나만 남기고 다시 체크하라 — 어느 쪽인지 추측하지 않는다.`
}

/** 레시피 이름을 사람이 읽는 목록으로. `help` 와 거부 안내가 쓴다 */
export function recipeNames(recipes: readonly CustomRecipe[]): string[] {
  return recipes.filter((r) => r.enabled && r.name.trim() !== '').map((r) => r.name.trim())
}
