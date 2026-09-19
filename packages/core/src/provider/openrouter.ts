import type { ProviderEvent } from './events.js'
import { READ_ONLY_TOOLS, runTool } from './tools.js'

/**
 * OpenRouter 프로바이더 (OpenAI 호환 `/chat/completions`).
 *
 * `claude` CLI 는 3P provider 로 Bedrock·Vertex·Foundry 만 받는다. OpenRouter 를
 * 쓰려면 **에이전트 루프를 우리가 돌려야 한다** — Veriqo 의 리뷰는 diff 만
 * 주는 것이 아니라 "판단에 파일을 더 봐야 하면 읽어라"이기 때문이다.
 *
 * ## 무엇이 밖으로 나가는가
 *
 * 리뷰 대상 코드가 OpenRouter 를 거쳐 모델 제공자에게 간다. 무료 티어는
 * **프롬프트가 로깅되고 학습에 쓰인다** (OpenRouter 문서). 비밀 마스킹은
 * 프롬프트 조립 단계에서 이미 걸리지만(ADR-0005), 그것이 "코드가 나가지
 * 않는다"는 뜻은 아니다. 프로바이더를 고르는 것은 **그 사실을 받아들이는
 * 결정**이고, 그래서 기본값이 아니라 명시적 설정이다.
 *
 * ## 스트리밍을 쓰지 않는다
 *
 * 우리가 쓰는 것은 최종 결과뿐이고, 스트리밍은 부분 JSON 을 조립해야 한다.
 * 턴이 끝날 때마다 이벤트를 내면 진행 상황은 그대로 보인다 — 조립 버그를
 * 떠안을 이유가 없다.
 */

/** 구조화 출력을 받는 통로. 모델이 이것을 부르면 그 인자가 최종 결과다 */
export const STRUCTURED_TOOL = 'StructuredOutput'

/**
 * 한 호출에서 도는 최대 턴 수.
 *
 * **무한 루프를 막는다.** 모델이 같은 파일을 반복해 읽으면서 결론을 내지
 * 않을 수 있고, 무료 모델이라 비용이 안 든다고 해서 영원히 돌게 두면 리뷰가
 * 끝나지 않는다.
 */
export const MAX_TURNS = 24

export type OpenRouterOptions = {
  /** 리뷰 대상 리포. 툴이 이 밖으로 나가지 못한다 */
  cwd: string
  apiKey: string
  model: string
  /** 구조화 출력 스키마. 주면 `StructuredOutput` 툴이 생긴다 */
  jsonSchema?: unknown
  baseUrl?: string
  maxTurns?: number
  fetch?: typeof globalThis.fetch
  /** 상위 호출자가 붙이는 신원. OpenRouter 가 권장한다 */
  referer?: string
  title?: string
}

/** 모델에게 보내는 툴 정의 (OpenAI function calling) */
type ToolDef = {
  type: 'function'
  function: { name: string; description: string; parameters: Record<string, unknown> }
}

type Message = {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content?: string | null
  tool_calls?: Array<{
    id: string
    type: 'function'
    function: { name: string; arguments: string }
  }>
  tool_call_id?: string
}

export type OpenRouterHandle = {
  events: AsyncIterableIterator<ProviderEvent>
  cancel: () => Promise<void>
}

export class OpenRouterError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message)
    this.name = 'OpenRouterError'
  }
}

/**
 * 프롬프트를 돌리고 이벤트를 낸다.
 *
 * `runClaude` 와 **같은 모양**을 돌려준다 — 호출부가 프로바이더를 몰라도 된다.
 */
export function runOpenRouter(prompt: string, opts: OpenRouterOptions): OpenRouterHandle {
  const controller = new AbortController()
  return {
    events: iterate(prompt, opts, controller),
    cancel: async () => {
      controller.abort()
    },
  }
}

async function* iterate(
  prompt: string,
  opts: OpenRouterOptions,
  controller: AbortController,
): AsyncIterableIterator<ProviderEvent> {
  const doFetch = opts.fetch ?? globalThis.fetch
  const url = `${opts.baseUrl ?? 'https://openrouter.ai/api/v1'}/chat/completions`
  // 구조화 출력 툴을 더해야 하므로 넓은 타입으로 받는다. `READ_ONLY_TOOLS` 는
  // 리터럴이라 추론이 좁게 잡힌다.
  const tools: ToolDef[] = [...READ_ONLY_TOOLS]
  if (opts.jsonSchema !== undefined) {
    tools.push({
      type: 'function',
      function: {
        name: STRUCTURED_TOOL,
        description: '리뷰 결과를 이 스키마로 제출한다. 결론이 서면 반드시 이것을 호출하라.',
        parameters: opts.jsonSchema as Record<string, unknown>,
      },
    })
  }

  const messages: Message[] = [{ role: 'user', content: prompt }]

  // **툴 이름을 보고한다.** 툴 락 검증이 이 목록을 본다 (ADR-0001).
  yield {
    type: 'init',
    sessionId: `openrouter-${Date.now()}`,
    model: opts.model,
    tools: tools.map((t) => t.function.name),
    capabilities: [],
    mcpServers: [],
    mcpServerErrors: [],
    pluginErrors: [],
  }

  const usage = { inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0 }
  const costUsd = 0
  const maxTurns = opts.maxTurns ?? MAX_TURNS

  for (let turn = 0; turn < maxTurns; turn += 1) {
    const res = await doFetch(url, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${opts.apiKey}`,
        'Content-Type': 'application/json',
        // OpenRouter 가 권장하는 신원 헤더. 없어도 동작한다.
        ...(opts.referer !== undefined ? { 'HTTP-Referer': opts.referer } : {}),
        ...(opts.title !== undefined ? { 'X-Title': opts.title } : {}),
      },
      body: JSON.stringify({ model: opts.model, messages, tools, tool_choice: 'auto' }),
    })

    if (!res.ok) {
      const body = await res.text().catch(() => '')
      // 429 는 한도다. 호출부가 일반 실패와 구별할 수 있어야 한다.
      if (res.status === 429) {
        yield { type: 'rate_limit', status: 'rejected' }
      }
      throw new OpenRouterError(
        `OpenRouter 가 HTTP ${res.status} 로 답했다: ${body.slice(0, 300)}`,
        res.status,
      )
    }

    const raw = (await res.json()) as {
      choices?: Array<{ message?: Message; finish_reason?: string }>
      usage?: { prompt_tokens?: number; completion_tokens?: number }
      error?: { message?: string }
    }
    if (raw.error !== undefined) {
      throw new OpenRouterError(`OpenRouter 오류: ${raw.error.message ?? '(내용 없음)'}`)
    }
    usage.inputTokens += raw.usage?.prompt_tokens ?? 0
    usage.outputTokens += raw.usage?.completion_tokens ?? 0

    const choice = raw.choices?.[0]
    const msg = choice?.message
    if (msg === undefined) {
      throw new OpenRouterError('응답에 message 가 없다')
    }
    messages.push(msg)

    const calls = msg.tool_calls ?? []
    if (calls.length === 0) {
      // 툴을 안 부르고 끝났다. 구조화 출력을 요구했는데 안 왔으면 **실패다** —
      // 텍스트만 돌려주면 호출부가 그것을 finding 으로 읽을 방법이 없다.
      if (opts.jsonSchema !== undefined) {
        throw new OpenRouterError(
          `모델이 ${STRUCTURED_TOOL} 을 부르지 않고 끝냈다 (turn ${turn + 1})`,
        )
      }
      yield {
        type: 'result',
        subtype: 'success',
        ...(msg.content != null ? { text: msg.content } : {}),
        costUsd,
        numTurns: turn + 1,
        usage,
        isError: false,
      }
      return
    }

    for (const call of calls) {
      if (call.function.name === STRUCTURED_TOOL) {
        let structured: unknown
        try {
          structured = JSON.parse(call.function.arguments)
        } catch {
          throw new OpenRouterError(`${STRUCTURED_TOOL} 인자가 올바른 JSON 이 아니다`)
        }
        yield {
          type: 'result',
          subtype: 'success',
          structuredOutput: structured,
          costUsd,
          numTurns: turn + 1,
          usage,
          isError: false,
        }
        return
      }

      yield { type: 'tool_use', name: call.function.name }
      const result = await runTool(opts.cwd, call.function.name, call.function.arguments)
      messages.push({
        role: 'tool',
        tool_call_id: call.id,
        // 실패도 그대로 전달한다 — 모델이 다음 수를 정해야 한다.
        content: result.content,
      })
    }
  }

  // 턴을 다 썼다. **결과인 척하지 않는다.**
  throw new OpenRouterError(`${maxTurns}턴 안에 결론을 내지 못했다`)
}

/**
 * 환경에서 프로바이더 선택을 읽는다.
 *
 * **`VERIQO_PROVIDER=openrouter` 를 명시해야 한다.** 키가 있다는 이유만으로
 * 바꾸지 않는다 — 프로바이더를 바꾸는 것은 "리뷰 대상 코드가 어디로 가는가"를
 * 바꾸는 결정이고, 그것이 설정 파일에 키를 넣은 부작용으로 일어나면 안 된다.
 *
 * 고르고도 키가 없으면 **던진다.** 조용히 `claude` 로 떨어지면 사용자는
 * OpenRouter 로 도는 줄 알고, 한도가 왜 계속 차는지 알 수 없다.
 */
export function providerFromEnv(env: Record<string, string | undefined>): ProviderChoiceLike {
  const kind = env.VERIQO_PROVIDER?.trim()
  if (kind === undefined || kind === '' || kind === 'claude') return { kind: 'claude' }
  if (kind === 'devin') {
    const model = env.VERIQO_DEVIN_MODEL?.trim()
    if (!model) throw new OpenRouterError('VERIQO_DEVIN_MODEL 이 없다 (예: swe-2-max)')
    const light = env.VERIQO_DEVIN_LIGHT_MODEL?.trim() || defaultDevinLightModel(model)
    return { kind: 'devin', model, ...(light !== model ? { lightModel: light } : {}) }
  }
  if (kind !== 'openrouter') {
    throw new OpenRouterError(`모르는 프로바이더다: ${kind} (claude | openrouter | devin)`)
  }
  const apiKey = env.VERIQO_OPENROUTER_API_KEY?.trim()
  const model = env.VERIQO_OPENROUTER_MODEL?.trim()
  if (!apiKey) throw new OpenRouterError('VERIQO_OPENROUTER_API_KEY 가 없다')
  if (!model) throw new OpenRouterError('VERIQO_OPENROUTER_MODEL 이 없다')
  return { kind: 'openrouter', apiKey, model }
}

/**
 * 쉬운 일(워크스루·pre-merge 체크)에 쓸 Devin 모델의 기본값.
 *
 * 시간은 모델이 생성하는 토큰 수에 비례하고, SWE-2 Max 가 내는 토큰은 대부분
 * 추론이다 (실측: 본 리뷰 세션 43~67k 토큰, 초당 37개). 제목·설명 판정과 요약에
 * 그만큼의 추론이 필요하지 않다. 같은 무료 계열의 한 단계 아래로 내린다.
 *
 * **Max 일 때만 내린다.** 사용자가 고른 모델이 이미 가볍거나 다른 계열이면 그대로
 * 둔다 — 더 무거운 쪽으로 바꾸거나 유료 모델을 조용히 섞으면 안 된다.
 */
export function defaultDevinLightModel(model: string): string {
  return model === 'swe-2-max' ? 'swe-2-high' : model
}

/** `ProviderChoice` 와 같은 모양. 순환 import 를 피하려고 여기 둔다 */
export type ProviderChoiceLike =
  | { kind: 'claude' }
  | {
      kind: 'devin'
      model: string
      /** 쉬운 일에 쓸 모델. 없으면 `model` */
      lightModel?: string
      timeoutMs?: number
    }
  | { kind: 'openrouter'; apiKey: string; model: string; baseUrl?: string; maxTurns?: number }
