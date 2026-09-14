import { type CommentLike, detectCommands, ownCommentIds, type ProcessedIds } from './detect.js'
import { type CommandContext, type CommandResult, dispatch, type HandlerMap } from './dispatch.js'
import { DEFAULT_HANDLE, parseCommand } from './parse.js'
import type { CommandSite } from './registry.js'

/**
 * 명령 폴링 1회 (ADR-0016).
 *
 * **순수하게 유지한다.** SCM 과 저장소는 콜백으로 주입받으므로 이 함수는
 * 폴링·웹훅·CLI 어디서든 같은 판단을 한다 (ADR-0003).
 *
 * 명령 감지 주기는 리뷰 폴링보다 짧아야 한다 — 리뷰는 기다리는 것이 당연하지만
 * **명령은 사람이 답을 기다리는 상호작용**이라 60초 지연이 체감으로 훨씬 나쁘다.
 */

export const DEFAULT_COMMAND_INTERVAL_SECONDS = 15

export type PollDeps = {
  /** 우리 봇 계정 로그인. 우리 코멘트에 반응하면 무한 루프가 된다 */
  selfLogin: string
  handle?: string
  /** 이미 처리한 코멘트 id (종류별) */
  processed: ProcessedIds
  handlers: HandlerMap
  /** 명령이 아닌 자연어. 없으면 지나간다 */
  onNatural?: (text: string, ctx: CommandContext) => Promise<CommandResult>
  /** 응답을 어디에 달지는 호출자가 안다 — 스레드 답글인지 PR 대화인지 */
  reply: (input: {
    body: string
    site: CommandSite
    /** 스레드 답글이면 답할 코멘트 id */
    inReplyToId?: number
  }) => Promise<void>
  /** 처리했다고 기록한다. **응답을 보낸 뒤에 부른다** */
  markProcessed: (input: {
    comment: CommentLike
    command?: string
    acted: boolean
  }) => Promise<void>
  /** 자동 리뷰가 꺼져 있나. `ignore`·`pause` 중에도 명령은 동작한다 */
  onLog?: (line: string) => void
}

export type PollOutcome = {
  /** 처리한 코멘트 수 */
  handled: number
  /** 부수효과를 낸 수 */
  acted: number
  /** 응답을 보낸 수 */
  replied: number
}

/**
 * 코멘트 목록에서 명령을 찾아 처리한다.
 *
 * 오래된 것부터, **하나씩 순서대로** 처리한다. 병렬로 돌리면 `pause` 와
 * `resume` 이 뒤집히고, 같은 PR 에 리뷰가 두 번 돌 수 있다.
 */
export async function pollCommands(
  input: { repoId: string; prNumber: number; comments: readonly CommentLike[] },
  deps: PollDeps,
): Promise<PollOutcome> {
  const handle = deps.handle ?? DEFAULT_HANDLE
  const own = ownCommentIds(input.comments, deps.selfLogin)
  const detected = detectCommands(input.comments, {
    selfLogin: deps.selfLogin,
    ownCommentIds: own,
    processed: deps.processed,
  })

  const out: PollOutcome = { handled: 0, acted: 0, replied: 0 }

  for (const d of detected) {
    const parsed = parseCommand(d.comment.body, {
      site: d.site,
      handle,
      alsoAllow: d.alsoAllow,
      // 우리 코멘트 답글은 맥락상 우리에게 온 것이다.
      ...(d.site === 'veriqo_comment_reply' ? { autoReply: true } : {}),
    })

    const base: Omit<CommandContext, 'args' | 'flags'> = {
      site: d.site,
      commentId: d.comment.id,
      prNumber: input.prNumber,
      author: d.comment.author ?? 'unknown',
      raw: d.comment.body,
    }

    const result = await dispatch(parsed, base, {
      handlers: deps.handlers,
      handle,
      ...(deps.onNatural !== undefined ? { onNatural: deps.onNatural } : {}),
    })

    // 우리에게 온 것이 아니다. **기록하지 않는다** — 나중에 이 코멘트가
    // 편집되어 명령이 될 수 있고, 그때 처리 못 하면 안 된다.
    if (result === undefined) continue

    out.handled += 1
    if (result.acted) out.acted += 1

    if (result.reply !== undefined && result.reply !== '') {
      try {
        await deps.reply({
          body: result.reply,
          site: d.site,
          ...(d.comment.inReplyToId !== undefined || d.comment.kind === 'review'
            ? { inReplyToId: d.comment.inReplyToId ?? d.comment.id }
            : {}),
        })
        out.replied += 1
      } catch (e) {
        // 응답 실패가 멱등성 기록을 막으면 같은 명령이 다시 돈다.
        deps.onLog?.(`응답 실패: ${e instanceof Error ? e.message : String(e)}`)
      }
    }

    // **응답 뒤에 기록한다.** 먼저 기록하고 응답에서 죽으면 사용자는 명령이
    // 삼켜진 것으로 본다. 반대 순서면 최악이라도 응답이 두 번 갈 뿐이다.
    await deps.markProcessed({
      comment: d.comment,
      ...(parsed.kind === 'command' ? { command: parsed.command.name } : {}),
      acted: result.acted,
    })
  }

  return out
}
