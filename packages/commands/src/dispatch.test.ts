import { describe, expect, it, vi } from 'vitest'
import { type CommandContext, type CommandResult, dispatch, type HandlerMap } from './dispatch.js'
import { parseCommand } from './parse.js'
import type { CommandSite } from './registry.js'

const base = {
  site: 'pr_comment' as CommandSite,
  commentId: 101,
  prNumber: 7,
  author: 'dongjun',
  raw: '',
}

const ok = async (): Promise<CommandResult> => ({ acted: true, reply: '했다' })

const run = async (text: string, handlers: HandlerMap = {}, site: CommandSite = 'pr_comment') =>
  await dispatch(parseCommand(text, { site }), { ...base, site, raw: text }, { handlers })

describe('디스패치', () => {
  it('우리에게 온 것이 아니면 undefined 다', () => {
    return expect(run('LGTM')).resolves.toBeUndefined()
  })

  it('핸들러를 부르고 결과를 돌려준다', async () => {
    const handler = vi.fn(ok)
    const r = await run('@veriqo review', { review: handler })
    expect(handler).toHaveBeenCalledOnce()
    expect(r?.acted).toBe(true)
    expect(r?.reply).toBe('했다')
  })

  it('핸들러에 인자와 플래그를 넘긴다', async () => {
    let seen: CommandContext | undefined
    await run('@veriqo skip post-merge actions --name "Deploy Docs"', {
      'skip post-merge actions': async (ctx) => {
        seen = ctx
        return { acted: true }
      },
    })
    expect(seen?.flags.name).toEqual(['Deploy Docs'])
    expect(seen?.args).toBe('--name "Deploy Docs"')
    expect(seen?.commentId).toBe(101)
  })

  it('help 는 핸들러 없이도 동작한다', async () => {
    const r = await run('@veriqo help')
    expect(r?.reply).toContain('@veriqo review')
    expect(r?.acted).toBe(false)
  })

  it('자리가 틀리면 실행하지 않고 안내한다', async () => {
    const handler = vi.fn(ok)
    const r = await run('@veriqo ignore', { ignore: handler })
    expect(handler).not.toHaveBeenCalled()
    expect(r?.acted).toBe(false)
    expect(r?.reply).toContain('PR 설명')
  })

  it('인자가 없으면 실행하지 않고 안내한다', async () => {
    const handler = vi.fn(ok)
    const r = await run('@veriqo run', { run: handler })
    expect(handler).not.toHaveBeenCalled()
    expect(r?.reply).toContain('인자가 필요하다')
  })

  it('핸들러가 없으면 언제 오는지 말한다 — 침묵하지 않는다', async () => {
    const r = await run('@veriqo autofix')
    expect(r?.acted).toBe(false)
    expect(r?.reply).toContain('아직 구현되지 않았다')
    expect(r?.reply).toContain('P14')
  })

  it('아직 계획도 없는 명령이면 그 사실을 말한다', async () => {
    // `pause` 에는 `needs` 가 없으므로 "핸들러가 없다"가 정확한 설명이다.
    const r = await run('@veriqo pause')
    expect(r?.reply).toContain('핸들러가 등록되지 않았다')
  })

  it('핸들러가 던져도 루프를 죽이지 않는다', async () => {
    const r = await run('@veriqo review', {
      review: async () => {
        throw new Error('gh 가 없다')
      },
    })
    expect(r?.acted).toBe(false)
    expect(r?.reply).toContain('gh 가 없다')
    expect(r?.reply).toContain('review')
  })

  it('알 수 없는 옵션을 알리되 실행은 막지 않는다', async () => {
    const handler = vi.fn(ok)
    const r = await run('@veriqo run recipe --nope', { run: handler })
    expect(handler).toHaveBeenCalledOnce()
    expect(r?.reply).toContain('--nope')
    expect(r?.reply).toContain('했다')
  })

  it('자연어는 핸들러가 있을 때만 처리한다', async () => {
    expect(await run('@veriqo 이 코드 왜 이래?')).toBeUndefined()

    const onNatural = vi.fn(async () => ({ acted: true, reply: '답' }))
    const r = await dispatch(
      parseCommand('@veriqo 이 코드 왜 이래?', { site: 'pr_comment' }),
      { ...base, raw: '' },
      { handlers: {}, onNatural },
    )
    expect(onNatural).toHaveBeenCalledOnce()
    expect(r?.reply).toBe('답')
  })

  it('자연어 핸들러가 던져도 안전하다', async () => {
    const r = await dispatch(
      parseCommand('@veriqo 질문', { site: 'pr_comment' }),
      { ...base, raw: '' },
      {
        handlers: {},
        onNatural: async () => {
          throw new Error('모델 실패')
        },
      },
    )
    expect(r?.reply).toContain('모델 실패')
  })

  it('스레드 답글의 autofix 가 핸들러에 자리를 알린다', async () => {
    // 스레드 답글이면 그 스레드만, PR 대화면 전체다 — 핸들러가 구분해야 한다.
    let seen: CommandSite | undefined
    await run(
      '@veriqo autofix',
      {
        autofix: async (ctx) => {
          seen = ctx.site
          return { acted: true }
        },
      },
      'review_thread_reply',
    )
    expect(seen).toBe('review_thread_reply')
  })
})
