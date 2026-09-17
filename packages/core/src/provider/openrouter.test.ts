import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { git } from '../git/run.js'
import type { ProviderEvent } from './events.js'
import { MAX_TURNS, OpenRouterError, runOpenRouter, STRUCTURED_TOOL } from './openrouter.js'

/**
 * OpenRouter 어댑터.
 *
 * `fetch` 를 주입해 **실제 호출 없이** 에이전트 루프를 검증한다 — 무료 모델은
 * 1주일 뒤 사라지므로 그 모델에 의존하는 테스트는 그때 전부 깨진다.
 */

let repo: string

beforeEach(async () => {
  repo = await mkdtemp(join(tmpdir(), 'veriqo-or-'))
  await git(['init', '-b', 'main'], { cwd: repo })
  await git(['config', 'user.email', 't@example.com'], { cwd: repo })
  await git(['config', 'user.name', 'T'], { cwd: repo })
  await writeFile(join(repo, 'a.ts'), 'export const a = 1\n')
  await git(['add', '-A'], { cwd: repo })
  await git(['commit', '-m', 'init'], { cwd: repo })
})

/** 정해진 응답을 순서대로 돌려주는 가짜 서버. 보낸 요청도 기록한다 */
function fakeApi(responses: unknown[]): {
  fetch: typeof globalThis.fetch
  sent: Array<Record<string, unknown>>
  headers: Array<Record<string, string>>
} {
  const sent: Array<Record<string, unknown>> = []
  const headers: Array<Record<string, string>> = []
  let i = 0
  const f = (async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)) as Record<string, unknown>)
    headers.push(init.headers as Record<string, string>)
    const body = responses[i]
    i += 1
    if (body === undefined) throw new Error('응답이 모자란다')
    if (typeof body === 'number') {
      return { ok: false, status: body, text: async () => 'limit', json: async () => ({}) }
    }
    return { ok: true, status: 200, json: async () => body, text: async () => '' }
  }) as unknown as typeof globalThis.fetch
  return { fetch: f, sent, headers }
}

const toolCall = (name: string, args: unknown) => ({
  choices: [
    {
      message: {
        role: 'assistant',
        tool_calls: [
          { id: `c${name}`, type: 'function', function: { name, arguments: JSON.stringify(args) } },
        ],
      },
    },
  ],
  usage: { prompt_tokens: 10, completion_tokens: 5 },
})

async function collect(h: { events: AsyncIterableIterator<ProviderEvent> }): Promise<{
  events: ProviderEvent[]
  error?: unknown
}> {
  const events: ProviderEvent[] = []
  try {
    for await (const e of h.events) events.push(e)
  } catch (error) {
    return { events, error }
  }
  return { events }
}

const SCHEMA = { type: 'object', properties: { findings: { type: 'array' } } }

describe('에이전트 루프', () => {
  it('StructuredOutput 을 최종 결과로 낸다', async () => {
    const api = fakeApi([toolCall(STRUCTURED_TOOL, { findings: [] })])
    const { events, error } = await collect(
      runOpenRouter('리뷰하라', {
        cwd: repo,
        apiKey: 'k',
        model: 'm',
        jsonSchema: SCHEMA,
        fetch: api.fetch,
      }),
    )
    expect(error).toBeUndefined()
    const result = events.find((e) => e.type === 'result')
    expect(result).toMatchObject({ structuredOutput: { findings: [] } })
  })

  it('툴을 실행하고 결과를 다시 보낸다', async () => {
    const api = fakeApi([
      toolCall('Read', { path: 'a.ts' }),
      toolCall(STRUCTURED_TOOL, { findings: [] }),
    ])
    const { events } = await collect(
      runOpenRouter('리뷰하라', {
        cwd: repo,
        apiKey: 'k',
        model: 'm',
        jsonSchema: SCHEMA,
        fetch: api.fetch,
      }),
    )
    expect(events.some((e) => e.type === 'tool_use' && e.name === 'Read')).toBe(true)
    // 두 번째 요청에 툴 결과가 들어 있어야 모델이 그것을 보고 판단한다.
    const second = api.sent[1]?.messages as Array<{ role: string; content?: string }>
    const toolMsg = second.find((m) => m.role === 'tool')
    expect(toolMsg?.content).toContain('export const a = 1')
  })

  it('툴이 거부해도 그 사실을 모델에게 돌려준다', async () => {
    // 조용히 빈 결과를 주면 모델이 "파일이 비었다"로 읽는다.
    const api = fakeApi([
      toolCall('Read', { path: '../../../etc/passwd' }),
      toolCall(STRUCTURED_TOOL, { findings: [] }),
    ])
    await collect(
      runOpenRouter('리뷰하라', {
        cwd: repo,
        apiKey: 'k',
        model: 'm',
        jsonSchema: SCHEMA,
        fetch: api.fetch,
      }),
    )
    const second = api.sent[1]?.messages as Array<{ role: string; content?: string }>
    expect(second.find((m) => m.role === 'tool')?.content).toContain('리포 밖')
  })

  it('쓰기 툴을 주지 않는다 — 목록에 없으면 모델에게 존재하지 않는다', async () => {
    const api = fakeApi([toolCall(STRUCTURED_TOOL, { findings: [] })])
    await collect(
      runOpenRouter('리뷰하라', {
        cwd: repo,
        apiKey: 'k',
        model: 'm',
        jsonSchema: SCHEMA,
        fetch: api.fetch,
      }),
    )
    const tools = api.sent[0]?.tools as Array<{ function: { name: string } }>
    const names = tools.map((t) => t.function.name)
    expect(names).toEqual(['Read', 'Grep', 'Glob', STRUCTURED_TOOL])
    for (const bad of ['Write', 'Edit', 'Bash']) expect(names).not.toContain(bad)
  })

  it('구조화 출력을 요구했는데 안 오면 실패다', async () => {
    // 텍스트만 돌려주면 호출부가 그것을 finding 으로 읽을 방법이 없다.
    const api = fakeApi([{ choices: [{ message: { role: 'assistant', content: '음 괜찮네요' } }] }])
    const { error } = await collect(
      runOpenRouter('리뷰하라', {
        cwd: repo,
        apiKey: 'k',
        model: 'm',
        jsonSchema: SCHEMA,
        fetch: api.fetch,
      }),
    )
    expect(error).toBeInstanceOf(OpenRouterError)
  })

  it('턴을 다 쓰면 결과인 척하지 않고 실패한다', async () => {
    const api = fakeApi(
      Array.from({ length: MAX_TURNS + 1 }, () => toolCall('Read', { path: 'a.ts' })),
    )
    const { error } = await collect(
      runOpenRouter('리뷰하라', {
        cwd: repo,
        apiKey: 'k',
        model: 'm',
        jsonSchema: SCHEMA,
        fetch: api.fetch,
        maxTurns: 3,
      }),
    )
    expect(error).toBeInstanceOf(OpenRouterError)
    expect((error as Error).message).toContain('턴')
  })

  it('429 는 한도 이벤트를 낸다 — 일반 실패와 구별되어야 한다', async () => {
    const api = fakeApi([429])
    const { events, error } = await collect(
      runOpenRouter('리뷰하라', {
        cwd: repo,
        apiKey: 'k',
        model: 'm',
        jsonSchema: SCHEMA,
        fetch: api.fetch,
      }),
    )
    expect(events.some((e) => e.type === 'rate_limit')).toBe(true)
    expect(error).toBeInstanceOf(OpenRouterError)
  })

  it('init 이 툴 목록을 보고한다 — 툴 락 검증이 이것을 본다', async () => {
    const api = fakeApi([toolCall(STRUCTURED_TOOL, { findings: [] })])
    const { events } = await collect(
      runOpenRouter('리뷰하라', {
        cwd: repo,
        apiKey: 'k',
        model: 'm',
        jsonSchema: SCHEMA,
        fetch: api.fetch,
      }),
    )
    const init = events.find((e) => e.type === 'init')
    expect(init).toMatchObject({ tools: ['Read', 'Grep', 'Glob', STRUCTURED_TOOL] })
  })

  it('토큰을 누적한다 — 실패해도 돈은 나갔다', async () => {
    const api = fakeApi([
      toolCall('Read', { path: 'a.ts' }),
      toolCall(STRUCTURED_TOOL, { findings: [] }),
    ])
    const { events } = await collect(
      runOpenRouter('리뷰하라', {
        cwd: repo,
        apiKey: 'k',
        model: 'm',
        jsonSchema: SCHEMA,
        fetch: api.fetch,
      }),
    )
    const result = events.find((e) => e.type === 'result')
    expect(result).toMatchObject({ usage: { inputTokens: 20, outputTokens: 10 } })
  })

  it('키를 헤더로만 보낸다', async () => {
    const api = fakeApi([toolCall(STRUCTURED_TOOL, { findings: [] })])
    await collect(
      runOpenRouter('리뷰하라', {
        cwd: repo,
        apiKey: 'sk-secret',
        model: 'm',
        jsonSchema: SCHEMA,
        fetch: api.fetch,
      }),
    )
    expect(api.headers[0]?.Authorization).toBe('Bearer sk-secret')
    // 본문에 실리면 로그·디버그 덤프에 섞여 나간다.
    expect(JSON.stringify(api.sent[0])).not.toContain('sk-secret')
  })
})
