import type { CommandSite } from './registry.js'

/**
 * 어느 코멘트가 새 명령인가.
 *
 * 순수 함수다 — SCM 에서 읽어 온 코멘트 목록과 "이미 처리한 id" 를 받아
 * 처리할 것만 돌려준다. 저장소 접근은 호출자의 일이다 (ADR-0003).
 */

export type CommentLike = {
  id: number
  body: string
  kind: 'review' | 'issue'
  author?: string
  authorIsBot?: boolean
  createdAt?: string
  inReplyToId?: number
}

/**
 * 이미 처리한 코멘트 id — **종류별로 나눈다.**
 *
 * GitHub 의 issue comment 와 review comment 는 id 공간이 다르다. 한 집합에
 * 섞으면 issue 500 을 처리했다는 이유로 review 500 을 건너뛰고, 사용자는
 * 명령이 삼켜진 것을 보게 된다.
 */
export type ProcessedIds = Readonly<Record<'review' | 'issue', ReadonlySet<number>>>

export const NONE_PROCESSED: ProcessedIds = { review: new Set(), issue: new Set() }

export type DetectOptions = {
  /** 우리 봇 계정의 로그인. **우리 코멘트에 우리가 반응하면 무한 루프다** */
  selfLogin: string
  /** 이미 처리한 코멘트. 멱등성의 전부다 */
  processed?: ProcessedIds
  /** 우리가 쓴 코멘트 id. 답글의 자리를 가리는 데 쓴다 */
  ownCommentIds?: ReadonlySet<number>
  /** 봇이 쓴 명령도 받을 것인가. 기본 false — 봇끼리 명령을 주고받으면 멈추지 않는다 */
  includeBots?: boolean
}

export type Detected = {
  comment: CommentLike
  site: CommandSite
  /** 이 자리가 겸하는 다른 자리 */
  alsoAllow: CommandSite[]
}

/**
 * 코멘트의 자리를 정한다.
 *
 * 우리 코멘트에 달린 답글은 **가장 구체적인 자리**(`veriqo_comment_reply`)로
 * 보되, 인라인 스레드 안이면 `review_thread_reply` 도 겸한다고 알린다.
 */
export function siteOf(
  c: CommentLike,
  ownCommentIds: ReadonlySet<number>,
): { site: CommandSite; alsoAllow: CommandSite[] } {
  if (c.kind === 'issue') {
    // PR 대화의 최상위 코멘트. 스레드 개념이 없다.
    return { site: 'pr_comment', alsoAllow: [] }
  }
  const parent = c.inReplyToId
  if (parent !== undefined && ownCommentIds.has(parent)) {
    return { site: 'veriqo_comment_reply', alsoAllow: ['review_thread_reply'] }
  }
  // 인라인 코멘트는 스레드 루트든 답글이든 스레드 안이다.
  return { site: 'review_thread_reply', alsoAllow: [] }
}

/**
 * 처리할 명령 후보를 고른다.
 *
 * 거르는 순서는 **싼 것부터**다: 이미 처리한 것 → 우리 것 → 봇 → 빈 본문.
 */
export function detectCommands(comments: readonly CommentLike[], opts: DetectOptions): Detected[] {
  const processed = opts.processed ?? NONE_PROCESSED
  const own = opts.ownCommentIds ?? new Set<number>()
  const self = opts.selfLogin.toLowerCase()

  const out: Detected[] = []
  for (const c of comments) {
    if (processed[c.kind].has(c.id)) continue
    // 우리 코멘트에 우리가 반응하면 무한 루프가 된다.
    if (c.author !== undefined && c.author.toLowerCase() === self) continue
    if (c.authorIsBot === true && opts.includeBots !== true) continue
    if (c.body.trim() === '') continue
    out.push({ comment: c, ...siteOf(c, own) })
  }
  // 오래된 것부터 처리한다 — `pause` 뒤에 `resume` 이 왔으면 그 순서여야 한다.
  return out.sort((a, b) => orderKey(a.comment) - orderKey(b.comment))
}

function orderKey(c: CommentLike): number {
  if (c.createdAt === undefined) return c.id
  const t = Date.parse(c.createdAt)
  return Number.isNaN(t) ? c.id : t
}

/**
 * 우리가 쓴 코멘트의 id 집합.
 *
 * 로그인으로 가린다 — 본문 마커로 가리면 사용자가 우리 코멘트를 인용했을 때
 * 그 코멘트도 우리 것으로 잡힌다.
 */
export function ownCommentIds(comments: readonly CommentLike[], selfLogin: string): Set<number> {
  const self = selfLogin.toLowerCase()
  return new Set(comments.filter((c) => c.author?.toLowerCase() === self).map((c) => c.id))
}
