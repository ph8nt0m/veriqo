import type { CommentLike } from './detect.js'
import { DEFAULT_HANDLE, parseCommand } from './parse.js'

/**
 * 자동 리뷰 on/off 상태.
 *
 * 두 가지가 따로 논다:
 * - **`ignore`** 는 PR 설명에 있다. 있는 동안 자동 리뷰를 하지 않고, 지우면
 *   **다음 커밋부터** 재개된다. 상태가 텍스트에 있으므로 되돌리기 쉽다.
 * - **`pause`/`resume`** 은 코멘트다. 마지막 것이 이긴다.
 *
 * **둘 다 chat 과 다른 명령은 막지 않는다.** `ignore` 중에도 `@veriqo help` 나
 * 질문은 동작해야 한다 — 리뷰를 끈 것이지 봇을 끈 것이 아니다.
 */

export type AutoReviewState = {
  /** 자동 리뷰를 돌려도 되나 */
  enabled: boolean
  /** 설명에 `ignore` 가 있나 */
  ignored: boolean
  /** `pause` 가 마지막인가 */
  paused: boolean
  /** 왜 꺼졌나. 사용자에게 그대로 보여준다 */
  reason?: string
}

export type AutoReviewInput = {
  description: string
  comments: readonly CommentLike[]
  handle?: string
  /** 봇이 쓴 pause/resume 도 셀 것인가. 기본 false */
  includeBots?: boolean
}

export function autoReviewState(input: AutoReviewInput): AutoReviewState {
  const handle = input.handle ?? DEFAULT_HANDLE
  const ignored =
    parseCommand(input.description, { site: 'pr_description', handle }).kind === 'command' &&
    isIgnore(input.description, handle)

  // 마지막 pause/resume 이 이긴다. 오래된 것부터 훑는다.
  let paused = false
  const ordered = [...input.comments].sort((a, b) => orderKey(a) - orderKey(b))
  for (const c of ordered) {
    if (c.authorIsBot === true && input.includeBots !== true) continue
    const r = parseCommand(c.body, { site: 'pr_comment', handle })
    if (r.kind !== 'command') continue
    if (r.command.name === 'pause') paused = true
    else if (r.command.name === 'resume') paused = false
  }

  if (ignored) {
    return {
      enabled: false,
      ignored,
      paused,
      reason: `설명에 \`${handle} ignore\` 가 있다 — 지우면 다음 커밋부터 재개한다`,
    }
  }
  if (paused) {
    return {
      enabled: false,
      ignored,
      paused,
      reason: `\`${handle} pause\` 로 멈춰 있다 — \`${handle} resume\` 으로 재개한다`,
    }
  }
  return { enabled: true, ignored, paused }
}

/**
 * 설명 안에 `ignore` 명령이 실제로 있는가.
 *
 * `parseCommand` 는 첫 멘션만 본다. 설명에 `@veriqo summary` 가 먼저 있고
 * `@veriqo ignore` 가 뒤에 있으면 `ignore` 를 놓친다 — 줄마다 확인한다.
 */
function isIgnore(description: string, handle: string): boolean {
  return ignoreLines(description, handle).length > 0
}

/** `ignore` 가 든 줄들. 여러 번 써도 하나로 본다 */
export function ignoreLines(description: string, handle = DEFAULT_HANDLE): string[] {
  const out: string[] = []
  for (const line of description.split('\n')) {
    const r = parseCommand(line, { site: 'pr_description', handle })
    if (r.kind === 'command' && r.command.name === 'ignore') out.push(line)
  }
  return out
}

function orderKey(c: CommentLike): number {
  if (c.createdAt === undefined) return c.id
  const t = Date.parse(c.createdAt)
  return Number.isNaN(t) ? c.id : t
}

export type IgnoreSnapshot = { ignored: boolean; headSha: string }

/**
 * `ignore` 를 지운 뒤 **언제** 재개하나.
 *
 * 지우자마자 현재 head 를 리뷰하면 사용자가 의도하지 않은 리뷰가 돈다 —
 * 설명을 정리하다 지웠을 수도 있다. CodeRabbit 도 **다음 커밋부터** 재개한다.
 *
 * @param prev 직전에 본 상태. 없으면 처음 보는 PR 이다
 */
export function resumeDecision(
  prev: IgnoreSnapshot | undefined,
  now: IgnoreSnapshot,
): { review: boolean; reason: string } {
  if (now.ignored) return { review: false, reason: '설명에 ignore 가 있다' }
  if (prev === undefined) {
    // 처음 보는 PR 이다. ignore 가 없으니 평소대로 판단한다.
    return { review: true, reason: '자동 리뷰가 켜져 있다' }
  }
  if (prev.ignored && prev.headSha === now.headSha) {
    // 방금 지웠고 아직 새 커밋이 없다.
    return { review: false, reason: 'ignore 를 지웠다 — 다음 커밋부터 재개한다' }
  }
  return { review: true, reason: '자동 리뷰가 켜져 있다' }
}
