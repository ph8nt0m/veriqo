import { type Flags, parseFlags, unknownFlagMessage } from './flags.js'
import { helpText } from './help.js'
import { missingArgsMessage, type ParseResult, wrongSiteMessage } from './parse.js'
import { type CommandName, type CommandSite, notImplementedMessage } from './registry.js'

/**
 * 명령 디스패치.
 *
 * **핸들러는 진입 경로에 독립적이다** (ADR-0003). 같은 함수가 PR 코멘트 폴링·
 * 웹훅·CLI 에서 불린다. 그래서 여기에는 SCM 호출이 없고, 필요한 것은 전부
 * `CommandContext` 로 들어온다.
 *
 * 멱등성(`comment_id` 중복 처리 금지)은 **호출자의 일**이다 — 저장소 접근이
 * 필요하고, 그것을 여기 넣으면 이 파일이 순수하지 않게 된다.
 */

export type CommandContext = {
  site: CommandSite
  /** 명령이 달린 코멘트. 호출자가 멱등성 키로 쓴다 */
  commentId: number
  prNumber: number
  /** 명령을 쓴 사람 */
  author: string
  /** 명령 뒤 원문. 대소문자가 보존되어 있다 */
  args: string
  /** 파싱된 플래그 */
  flags: Flags
  /** 코멘트·설명 전체 원문. YAML 펜스가 필요한 명령이 읽는다 */
  raw: string
}

export type CommandResult = {
  /** 사용자에게 돌려줄 마크다운 */
  reply?: string
  /**
   * 부수효과를 실제로 냈나.
   *
   * 안내만 돌려준 것과 리뷰를 돌린 것을 구분한다 — 호출자가 이 값으로
   * "명령을 처리했다"를 기록할지 정한다.
   */
  acted: boolean
}

export type Handler = (ctx: CommandContext) => Promise<CommandResult>
export type HandlerMap = Partial<Record<CommandName, Handler>>

export type DispatchOptions = {
  handlers: HandlerMap
  handle?: string
  /** 명령이 아닌 자연어를 처리한다. 없으면 조용히 지나간다 */
  onNatural?: (text: string, ctx: CommandContext) => Promise<CommandResult>
}

/**
 * `ParseResult` 를 응답으로 바꾼다.
 *
 * `undefined` 는 **우리에게 온 것이 아니다**라는 뜻이다. 그 외에는 항상 무언가
 * 돌려준다 — 명령을 받고 침묵하면 사용자는 도구가 죽었다고 생각한다.
 */
export async function dispatch(
  parsed: ParseResult,
  base: Omit<CommandContext, 'args' | 'flags'>,
  opts: DispatchOptions,
): Promise<CommandResult | undefined> {
  switch (parsed.kind) {
    case 'none':
      return undefined

    case 'wrong_site':
      return { acted: false, reply: wrongSiteMessage(parsed.name, parsed.allowed, parsed.got) }

    case 'missing_args':
      return { acted: false, reply: missingArgsMessage(parsed.name, parsed.hint) }

    case 'natural': {
      if (opts.onNatural === undefined) return undefined
      const ctx: CommandContext = { ...base, args: parsed.text, flags: parseFlags('') }
      return await runSafely(() => opts.onNatural?.(parsed.text, ctx), '자연어 처리')
    }

    case 'command': {
      const { command } = parsed
      const flags = parseFlags(command.args)
      const ctx: CommandContext = { ...base, args: command.args, flags }

      if (command.name === 'help') {
        return { acted: false, reply: helpText(opts.handle) }
      }

      const handler = opts.handlers[command.name]
      if (handler === undefined) {
        // 기능이 아직 없다. **조용히 넘기지 않는다.**
        const pending = notImplementedMessage(command.spec)
        return {
          acted: false,
          reply: pending ?? `\`${command.name}\` 를 처리할 핸들러가 등록되지 않았다`,
        }
      }

      // 알 수 없는 옵션을 알리되 실행은 막지 않는다 — 사용자가 오타 하나로
      // 명령 전체를 잃는 것보다, 무시된 것을 아는 편이 낫다.
      const warn = unknownFlagMessage(flags.unknown)
      const result = await runSafely(() => handler(ctx), `\`${command.name}\``)
      if (warn === undefined) return result
      return { ...result, reply: [warn, result.reply].filter((s) => s !== undefined).join('\n\n') }
    }
  }
}

/**
 * 핸들러 실패가 **폴링 루프를 죽이면 안 된다.**
 *
 * 명령 하나가 던졌다고 나머지 PR 의 명령을 못 읽게 되면, 사용자는 왜 아무것도
 * 동작하지 않는지 알 수 없다. 실패를 그 명령의 응답으로 돌린다.
 */
async function runSafely(
  fn: () => Promise<CommandResult> | undefined,
  what: string,
): Promise<CommandResult> {
  try {
    const r = await fn()
    return r ?? { acted: false }
  } catch (e) {
    return {
      acted: false,
      reply: `${what} 처리 중 실패했다: ${e instanceof Error ? e.message : String(e)}`,
    }
  }
}
