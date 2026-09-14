/**
 * Post-merge actions (ADR-0017 · research/04 §post-merge-actions).
 *
 * **pre-merge 의 머지 시점 대응물이다.** pre 는 랜딩 *전에* 게이트하고,
 * post 는 랜딩한 *후에* 작업한다.
 *
 * 위험한 지점이 둘이다:
 * - **재귀**. 후속 PR 이 머지될 때 또 돌면 무한히 PR 이 생긴다.
 * - **기본 브랜치가 아닌 머지**. feature → feature 머지마다 돌면 액션이 수십 번 돈다.
 *
 * 둘 다 실행 판정에서 막는다. 액션 지시문이 아니라 **코드가** 막아야 한다.
 */

export const MAX_ACTIONS = 5
export const MAX_ACTION_NAME = 100
export const MAX_ACTION_PROMPT = 10_000

/** 후속 PR 제목 접두어. 재귀 판정의 표식이기도 하다 */
export const RECIPE_PREFIX = '🔧 Veriqo Post-Merge Recipe:'

/** 워크스루의 섹션 제목 */
export const SECTION_TITLE = '🚀 Post-Merge Actions'

export type PostMergeAction = {
  /** 기본 true */
  enabled?: boolean
  /** **대소문자 무시 유일**, ≤100자 */
  name: string
  /** 결정론적 자연어 지시문, ≤10,000자. 라벨·경로·브랜치 필터를 담을 수 있다 */
  prompt: string
}

/** 액션이 고르는 출력 모드 3 */
export type OutputMode = 'follow_up_pr' | 'inline_report' | 'integration'

export const OUTPUT_MODE_LABEL: Record<OutputMode, string> = {
  follow_up_pr: '기본 브랜치 대상 후속 PR',
  inline_report: '결과 코멘트에 인라인',
  integration: '연동으로 전달',
}

export type ActionIssue = { name: string; problem: string }

/**
 * 설정을 검증한다.
 *
 * 이름이 **대소문자 무시로 유일**해야 하는 이유: `skip post-merge actions
 * --name "A"` 가 이름 정확 일치로 고르는데, 대소문자만 다른 둘이 있으면
 * 사용자가 어느 것을 건너뛰었는지 알 수 없다.
 */
export function validateActions(actions: readonly PostMergeAction[]): ActionIssue[] {
  const issues: ActionIssue[] = []
  if (actions.length > MAX_ACTIONS) {
    issues.push({
      name: '(전체)',
      problem: `액션은 최대 ${MAX_ACTIONS}개다 (${actions.length}개)`,
    })
  }
  const seen = new Set<string>()
  for (const a of actions) {
    const name = a.name.trim()
    if (name === '') issues.push({ name: a.name, problem: '이름이 비어 있다' })
    else if (name.length > MAX_ACTION_NAME) {
      issues.push({ name, problem: `이름이 ${MAX_ACTION_NAME}자를 넘는다 (${name.length}자)` })
    }
    const key = name.toLowerCase()
    if (seen.has(key)) issues.push({ name, problem: '이름이 겹친다 (대소문자 무시)' })
    seen.add(key)

    const p = a.prompt.trim()
    if (p === '') issues.push({ name, problem: '지시문이 비어 있다' })
    else if (p.length > MAX_ACTION_PROMPT) {
      issues.push({ name, problem: `지시문이 ${MAX_ACTION_PROMPT}자를 넘는다 (${p.length}자)` })
    }
  }
  return issues
}

/**
 * 워크스루 체크박스 상태.
 *
 * **해당성을 판정할 수 없으면 미체크로 남긴다.** 체크해 두면 사용자가 지우지
 * 않는 한 돌고, 근거 없이 도는 액션은 노이즈다 — 기본값이 "안 함"이어야 한다.
 */
export type ActionSelection = {
  name: string
  /** 이 PR 변경에 해당한다고 판정했나 */
  applicable: boolean
  /** 왜 그렇게 판정했나 */
  reason: string
  /** 사용자가 `skip` 으로 해제했나 */
  skipped?: boolean
}

export function renderSelections(selections: readonly ActionSelection[]): string {
  if (selections.length === 0) return ''
  const out = [`### ${SECTION_TITLE}`, '']
  for (const s of selections) {
    const checked = s.applicable && s.skipped !== true ? 'x' : ' '
    const tail = s.skipped === true ? ' `[SKIPPED]`' : ''
    out.push(`- [${checked}] **${s.name}**${tail} — ${s.reason}`)
  }
  out.push('', '머지 전에 체크를 해제하거나 `@veriqo skip post-merge actions` 를 쓰면 건너뛴다.')
  return out.join('\n')
}

export type MergeEvent = {
  /** 머지된 대상 브랜치 */
  targetBranch: string
  /** 리포의 기본 브랜치 */
  defaultBranch: string
  /** 머지된 PR 의 제목 */
  prTitle: string
}

export type RunDecision = { run: true } | { run: false; reason: string }

/**
 * 이 머지에서 액션을 돌릴 것인가.
 *
 * 두 가지를 **코드로** 막는다:
 * - 기본 브랜치가 아닌 머지 — feature → feature 마다 돌면 수십 번 돈다
 * - 우리가 만든 후속 PR 의 머지 — **재귀 금지**
 *
 * 액션 지시문에 "후속 PR 에서는 돌지 마라"를 쓰게 하지 않는다. 모델이 그것을
 * 지킬지는 확률이고, 재귀는 확률로 막을 문제가 아니다.
 */
export function shouldRunActions(event: MergeEvent): RunDecision {
  if (event.targetBranch !== event.defaultBranch) {
    return { run: false, reason: `기본 브랜치(${event.defaultBranch}) 머지가 아니다` }
  }
  if (isRecipePr(event.prTitle)) {
    return { run: false, reason: '후속 PR 의 머지다 — 재귀하지 않는다' }
  }
  return { run: true }
}

/** 우리가 만든 후속 PR 인가. 제목 접두어가 표식이다 */
export function isRecipePr(title: string): boolean {
  return title.trimStart().startsWith(RECIPE_PREFIX)
}

/** 후속 PR 제목 */
export function recipeTitle(actionName: string): string {
  return `${RECIPE_PREFIX} ${actionName}`
}

/**
 * 후속 PR 브랜치 이름.
 *
 * **액션별 접미어**를 붙인다 — 여러 액션이 각자 PR 을 만드는데 브랜치가
 * 같으면 서로 덮어쓴다.
 */
export function recipeBranch(base: string, actionName: string): string {
  const slug = actionName
    .toLowerCase()
    .replace(/[^a-z0-9가-힣]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
  return `veriqo/post-merge/${base}-${slug === '' ? 'action' : slug}`
}

export type ActionOutcome = {
  name: string
  ok: boolean
  mode?: OutputMode
  /** 성공: 후속 PR 링크·리포트 본문·전달 노트. 실패: 짧은 이유 */
  detail: string
}

/**
 * 결과 코멘트.
 *
 * **실패하면 PR 작성자를 최상단에 멘션한다.** 액션은 머지 뒤에 도는데 그때
 * 사람은 이미 PR 을 떠났다 — 알리지 않으면 실패를 아무도 모른다.
 *
 * 이 코멘트는 **단일 실행의 기록**이다. 재트리거를 지원하지 않으므로 "다시
 * 돌리라"는 안내를 쓰지 않는다.
 */
export function renderOutcomes(outcomes: readonly ActionOutcome[], author?: string): string {
  if (outcomes.length === 0) return ''
  const failed = outcomes.filter((o) => !o.ok)
  const out: string[] = []
  if (failed.length > 0 && author !== undefined && author !== '') {
    out.push(`@${author} post-merge 액션 ${failed.length}개가 실패했다.`, '')
  }
  out.push(`### ${SECTION_TITLE}`, '')
  for (const o of outcomes) {
    const head = o.ok ? '✅' : '❌'
    const mode = o.mode === undefined ? '' : ` (${OUTPUT_MODE_LABEL[o.mode]})`
    out.push(`- ${head} **${o.name}**${mode} — ${o.detail}`)
  }
  return out.join('\n')
}

/**
 * `skip post-merge actions [--name "A"]` 를 적용한다.
 *
 * **이름 정확 일치, 대소문자 보존**이다. 느슨하게 맞추면 사용자가 의도하지
 * 않은 액션을 건너뛰고, 그 사실은 머지 뒤에야 드러난다.
 *
 * 이름을 주지 않으면 전부 건너뛴다.
 */
export function applySkip(
  selections: readonly ActionSelection[],
  names: readonly string[],
): { selections: ActionSelection[]; unmatched: string[] } {
  if (names.length === 0) {
    return { selections: selections.map((s) => ({ ...s, skipped: true })), unmatched: [] }
  }
  const wanted = new Set(names)
  const matched = new Set<string>()
  const out = selections.map((s) => {
    if (!wanted.has(s.name)) return s
    matched.add(s.name)
    return { ...s, skipped: true }
  })
  // **맞지 않은 이름을 조용히 버리지 않는다.** 오타면 사용자는 건너뛴 줄 안다.
  return { selections: out, unmatched: names.filter((n) => !matched.has(n)) }
}
