import type { CommandContext, CommandResult, HandlerMap } from './dispatch.js'
import { extractYamlFence, overrideRejectionMessage, validateOverride } from './override.js'

/**
 * 이미 있는 기능에 붙는 핸들러들.
 *
 * **서비스를 주입받는다.** 핸들러는 진입 경로에 독립적이어야 하고(ADR-0003),
 * SCM·저장소·리뷰 파이프라인을 직접 부르면 그럴 수 없다. 주입하지 않은 명령은
 * 맵에 들어가지 않으므로 디스패처가 "아직 없다"고 답한다.
 */

export type QuotaInfo = {
  /** 남은 것을 알 수 있으면 쓴다. 모르면 비운다 */
  remaining?: number
  limit?: number
  /** ISO */
  resetsAt?: string
  /** 알 수 없을 때 사용자에게 설명할 한 줄 */
  note?: string
}

export type CommandServices = {
  /** 리뷰를 돌린다. `full` 이면 이미 단 코멘트를 무시하고 전부 다시 본다 */
  review?: (input: {
    prNumber: number
    full: boolean
  }) => Promise<{ findings: number; skipped?: string }>
  /** 자동 리뷰 on/off 를 저장한다 */
  setPaused?: (input: { prNumber: number; paused: boolean }) => Promise<void>
  /** 모든 스레드를 resolve 한다. 처리한 수를 돌려준다 */
  resolveAll?: (prNumber: number) => Promise<number>
  /** PR 을 승인한다 */
  approve?: (prNumber: number) => Promise<void>
  /** 구독 한도를 조회한다. **리뷰를 소모하지 않는다** */
  quota?: () => Promise<QuotaInfo>
  /** 해석된 설정을 출처 주석과 함께 렌더한다 */
  configurationText?: () => Promise<string>
  /** 설정을 파일로 내보내는 PR 을 연다. PR 번호나 URL 을 돌려준다 */
  exportConfiguration?: (prNumber: number) => Promise<string>
  /** 이 PR 만의 설정 오버라이드를 저장한다 */
  applyOverride?: (input: { prNumber: number; yaml: string; keys: string[] }) => Promise<void>
  /** 설명의 `ignore` 를 반영한다 */
  setIgnored?: (input: { prNumber: number; ignored: boolean }) => Promise<void>
  /** pre-merge 체크를 다시 돌린다. 요약 한 줄을 돌려준다 */
  runChecks?: (prNumber: number) => Promise<{ summary: string; blocking: number }>
  /** 저장 전에 커스텀 체크를 시험한다 */
  evaluateCheck?: (input: {
    prNumber: number
    name: string
    instructions: string
    mode?: 'error' | 'warning'
  }) => Promise<{ status: string; explanation: string }>
  /** 실패한 체크를 무시해 언블록한다 */
  ignoreChecks?: (input: { prNumber: number; by: string }) => Promise<{ ignored: number }>
  /** post-merge 액션을 건너뛴다. 맞지 않은 이름을 돌려준다 */
  skipPostMerge?: (input: {
    prNumber: number
    names: string[]
  }) => Promise<{ skipped: number; unmatched: string[] }>
}

export function buildHandlers(services: CommandServices): HandlerMap {
  const map: HandlerMap = {}

  if (services.review !== undefined) {
    const run =
      (full: boolean) =>
      async (ctx: CommandContext): Promise<CommandResult> => {
        const r = await services.review?.({ prNumber: ctx.prNumber, full })
        if (r === undefined) return { acted: false }
        if (r.skipped !== undefined) {
          // **건너뛴 것과 결함이 없는 것은 다르다** (ADR-0020). 이유를 말한다.
          return { acted: false, reply: `리뷰를 건너뛰었다: ${r.skipped}` }
        }
        return {
          acted: true,
          reply:
            r.findings === 0
              ? `${full ? '전체' : '증분'} 리뷰를 마쳤다 — 게시 기준을 넘은 결함이 없다.`
              : `${full ? '전체' : '증분'} 리뷰를 마쳤다 — finding ${r.findings}개.`,
        }
      }
    map.review = run(false)
    map['full review'] = run(true)
  }

  if (services.setPaused !== undefined) {
    map.pause = async (ctx) => {
      await services.setPaused?.({ prNumber: ctx.prNumber, paused: true })
      return { acted: true, reply: '자동 리뷰를 멈췄다. `@veriqo resume` 으로 재개한다.' }
    }
    map.resume = async (ctx) => {
      await services.setPaused?.({ prNumber: ctx.prNumber, paused: false })
      return { acted: true, reply: '자동 리뷰를 재개했다.' }
    }
  }

  if (services.setIgnored !== undefined) {
    map.ignore = async (ctx) => {
      await services.setIgnored?.({ prNumber: ctx.prNumber, ignored: true })
      return {
        acted: true,
        // 되돌리는 법과 **언제** 되돌아오는지를 함께 말한다.
        reply:
          '이 PR 의 자동 리뷰를 끈다. 설명에서 이 줄을 지우면 **다음 커밋부터** 재개한다. chat 과 다른 명령은 계속 동작한다.',
      }
    }
  }

  if (services.resolveAll !== undefined) {
    map.resolve = async (ctx) => {
      const n = await services.resolveAll?.(ctx.prNumber)
      return {
        acted: true,
        // **수락으로 세지 않는다** — 메트릭이 이 구분에 기댄다 (ADR-0008).
        reply: `스레드 ${n ?? 0}개를 resolve 했다. 이것은 수락으로 세지 않는다 — 머지 블로커만 치운다.`,
      }
    }
  }

  if (services.approve !== undefined) {
    map.approve = async (ctx) => {
      await services.approve?.(ctx.prNumber)
      return { acted: true, reply: '스레드를 정리하고 승인했다.' }
    }
  }

  if (services.quota !== undefined) {
    map['rate limit'] = async () => {
      const q = await services.quota?.()
      return { acted: false, reply: formatQuota(q) }
    }
  }

  if (services.runChecks !== undefined) {
    map['run pre-merge checks'] = async (ctx) => {
      const r = await services.runChecks?.(ctx.prNumber)
      if (r === undefined) return { acted: false }
      return {
        acted: true,
        reply:
          r.blocking > 0
            ? `pre-merge 체크를 다시 돌렸다 — ${r.summary}. ${r.blocking}개가 머지를 막는다.`
            : `pre-merge 체크를 다시 돌렸다 — ${r.summary}.`,
      }
    }
  }

  if (services.evaluateCheck !== undefined) {
    map['evaluate custom pre-merge check'] = async (ctx) => {
      const name = ctx.flags.name[0]
      const instructions = ctx.flags.instructions
      // **저장 전 시험이므로 둘 다 필요하다.** 하나만 주고 돌리면 무엇을
      // 시험했는지 알 수 없다.
      if (name === undefined || instructions === undefined) {
        return {
          acted: false,
          reply: '`--name` 과 `--instructions` 가 모두 필요하다 — 저장 전 시험이다.',
        }
      }
      const r = await services.evaluateCheck?.({
        prNumber: ctx.prNumber,
        name,
        instructions,
        ...(ctx.flags.mode !== undefined ? { mode: ctx.flags.mode } : {}),
      })
      if (r === undefined) return { acted: false }
      return {
        acted: false,
        reply: [
          `\`${name}\` 시험 결과: **${r.status}**`,
          '',
          r.explanation,
          '',
          '설정에 저장하지 않았다 — `.coderabbit.yaml` 의 `custom_checks` 에 직접 넣으라.',
        ].join('\n'),
      }
    }
  }

  if (services.ignoreChecks !== undefined) {
    map['ignore pre-merge checks'] = async (ctx) => {
      const r = await services.ignoreChecks?.({ prNumber: ctx.prNumber, by: ctx.author })
      if (r === undefined) return { acted: false }
      if (r.ignored === 0) {
        return { acted: false, reply: '무시할 실패 체크가 없다.' }
      }
      return {
        acted: true,
        // **이 PR 에만 적용된다**를 말한다. 설정을 바꾼 것으로 오해하면 안 된다.
        reply: `실패한 체크 ${r.ignored}개를 무시한다. **이 PR 에만** 적용되며 결과는 \`[IGNORED]\` 로 남는다.`,
      }
    }
  }

  if (services.skipPostMerge !== undefined) {
    map['skip post-merge actions'] = async (ctx) => {
      const r = await services.skipPostMerge?.({ prNumber: ctx.prNumber, names: ctx.flags.name })
      if (r === undefined) return { acted: false }
      const lines = [
        r.skipped === 0
          ? '건너뛸 post-merge 액션이 없다.'
          : `post-merge 액션 ${r.skipped}개를 건너뛴다.`,
      ]
      // 맞지 않은 이름을 조용히 버리지 않는다 — 오타면 건너뛴 줄 안다.
      if (r.unmatched.length > 0) {
        lines.push(
          '',
          `이름이 맞지 않았다: ${r.unmatched.map((n) => `\`${n}\``).join(', ')}`,
          '이름은 정확히 일치해야 하며 대소문자를 구분한다.',
        )
      }
      return { acted: r.skipped > 0, reply: lines.join('\n') }
    }
  }

  if (services.configurationText !== undefined) {
    map.configuration = async () => {
      const text = await services.configurationText?.()
      return { acted: false, reply: text ?? '설정을 읽지 못했다' }
    }
  }

  if (services.exportConfiguration !== undefined) {
    map['generate configuration'] = async (ctx) => {
      const where = await services.exportConfiguration?.(ctx.prNumber)
      return { acted: true, reply: `설정을 내보내는 PR 을 열었다: ${where ?? ''}`.trim() }
    }
  }

  if (services.applyOverride !== undefined) {
    map['configuration override'] = async (ctx) => {
      const yaml = extractYamlFence(ctx.raw)
      if (yaml === undefined) {
        return {
          acted: false,
          reply: '`configuration override` 뒤에 YAML 코드 펜스가 있어야 한다.',
        }
      }
      const v = validateOverride(yaml)
      if (!v.ok) return { acted: false, reply: overrideRejectionMessage(v) }
      await services.applyOverride?.({ prNumber: ctx.prNumber, yaml: v.yaml, keys: v.keys })
      return { acted: true, reply: `이 PR 에만 설정을 덮었다: ${v.keys.join(', ')}` }
    }
  }

  return map
}

/**
 * 한도 표시.
 *
 * **모르는 것은 모른다고 쓴다.** 구독제에서는 남은 리뷰 수가 노출되지 않을 수
 * 있는데, 그때 `0` 이나 `무제한` 을 쓰면 둘 다 거짓이다.
 */
export function formatQuota(q: QuotaInfo | undefined): string {
  if (q === undefined) return '한도를 조회하지 못했다.'
  const parts: string[] = []
  if (q.remaining !== undefined) {
    parts.push(
      q.limit === undefined ? `남은 리뷰 ${q.remaining}` : `남은 리뷰 ${q.remaining}/${q.limit}`,
    )
  }
  if (q.resetsAt !== undefined) parts.push(`초기화 ${q.resetsAt}`)
  if (parts.length === 0) {
    return q.note ?? '남은 리뷰 수를 알 수 없다 — 구독 한도가 수치로 노출되지 않는다.'
  }
  const line = parts.join(' · ')
  return q.note === undefined ? line : `${line}\n${q.note}`
}
