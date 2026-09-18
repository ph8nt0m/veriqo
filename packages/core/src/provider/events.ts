/**
 * Claude Code `--output-format stream-json` 이벤트 정규화 (ADR-0001).
 *
 * 한 줄에 JSON 객체 하나씩 온다. 알 수 없는 타입은 **무시**한다 —
 * 업스트림이 이벤트를 추가해도 깨지지 않아야 한다.
 */

/** `system/api_retry` 의 error 카테고리 (headless 문서) */
export const RETRY_CATEGORIES = [
  'authentication_failed',
  'oauth_org_not_allowed',
  'account_on_hold',
  'billing_error',
  'rate_limit',
  'overloaded',
  'invalid_request',
  'model_not_found',
  'server_error',
  'max_output_tokens',
  'cloud_credential_error',
  'unknown',
] as const
export type RetryCategory = (typeof RETRY_CATEGORIES)[number]

export type ProviderEvent =
  | {
      type: 'init'
      sessionId: string
      model?: string
      tools: string[]
      /** 버전 문자열 비교 대신 기능 감지에 쓴다 (ADR-0001) */
      capabilities: string[]
      /** 툴 락 검증에 쓴다: --strict-mcp-config 인데 서버가 떠 있으면 위반이다 */
      mcpServers: Array<{ name: string; status: string }>
      mcpServerErrors: Array<{ name: string; type: string; message: string }>
      pluginErrors: Array<{ plugin: string; type: string; message: string }>
    }
  | { type: 'text'; text: string; parentToolUseId?: string }
  | { type: 'thinking'; text: string }
  | { type: 'tool_use'; name: string; parentToolUseId?: string }
  | {
      type: 'retry'
      attempt: number
      maxRetries: number
      delayMs: number
      category: RetryCategory
      httpStatus?: number
    }
  | { type: 'permission_denied'; tool: string }
  | {
      /**
       * 계정 사용 한도 상태 (`rate_limit_event`).
       *
       * **CLI 가 이걸 주지만 우리는 버리고 있었다.** 한도에 걸리면 `claude` 는
       * `exit 1` 에 **stderr 도 없이** 죽는데, 그러면 우리 쪽에는 단서가
       * 남지 않는다 — 실제로 하루에 8건이 그렇게 `error` 로 기록됐고
       * 원인을 알 수 없었다.
       */
      type: 'rate_limit'
      /** `allowed` · `allowed_warning` · 그 외(차단) */
      status: string
      /** 0~1. 이 창에서 얼마나 썼나 */
      utilization?: number
      /** 한도가 풀리는 시각 (epoch 초). **되돌아올 시점을 정확히 안다** */
      resetsAt?: number
      /** `five_hour` · `seven_day` 등 */
      window?: string
      /** 초과분 과금 중인가 */
      usingOverage?: boolean
    }
  | {
      type: 'result'
      subtype: string
      /** 구조화 출력. `--json-schema` 를 쓰면 채워진다 */
      structuredOutput?: unknown
      text?: string
      costUsd?: number
      durationMs?: number
      /** 0 이면 API 호출이 없었다 — 프롬프트가 슬래시 커맨드에 삼켜진 경우 */
      numTurns?: number
      usage?: {
        inputTokens?: number
        outputTokens?: number
        cacheReadInputTokens?: number
        cacheCreationInputTokens?: number
      }
      isError: boolean
    }
  | { type: 'unknown'; raw: unknown }

type Json = Record<string, unknown>

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)
const num = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined)
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const obj = (v: unknown): Json | undefined =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Json) : undefined

function asRetryCategory(v: unknown): RetryCategory {
  const s = str(v)
  return (RETRY_CATEGORIES as readonly string[]).includes(s ?? '')
    ? (s as RetryCategory)
    : 'unknown'
}

/** stream-json 한 줄을 정규화한다. 파싱 불가면 undefined. */
export function parseEventLine(line: string): ProviderEvent | undefined {
  const trimmed = line.trim()
  if (trimmed === '') return undefined
  let raw: unknown
  try {
    raw = JSON.parse(trimmed)
  } catch {
    return undefined
  }
  const e = obj(raw)
  if (e === undefined) return undefined

  const type = str(e.type)
  const subtype = str(e.subtype)

  if (type === 'system' && subtype === 'init') {
    return {
      type: 'init',
      sessionId: str(e.session_id) ?? '',
      ...(str(e.model) !== undefined ? { model: str(e.model) as string } : {}),
      tools: arr(e.tools).filter((t): t is string => typeof t === 'string'),
      capabilities: arr(e.capabilities).filter((c): c is string => typeof c === 'string'),
      mcpServers: arr(e.mcp_servers).map((x) => {
        const o = obj(x) ?? {}
        return { name: str(o.name) ?? '', status: str(o.status) ?? 'unknown' }
      }),
      mcpServerErrors: arr(e.mcp_server_errors).map((x) => {
        const o = obj(x) ?? {}
        return {
          name: str(o.name) ?? '',
          type: str(o.type) ?? 'unknown',
          message: str(o.message) ?? '',
        }
      }),
      pluginErrors: arr(e.plugin_errors).map((x) => {
        const o = obj(x) ?? {}
        return {
          plugin: str(o.plugin) ?? '',
          type: str(o.type) ?? 'unknown',
          message: str(o.message) ?? '',
        }
      }),
    }
  }

  if (type === 'system' && subtype === 'api_retry') {
    return {
      type: 'retry',
      attempt: num(e.attempt) ?? 0,
      maxRetries: num(e.max_retries) ?? 0,
      delayMs: num(e.retry_delay_ms) ?? 0,
      category: asRetryCategory(e.error),
      ...(num(e.error_status) !== undefined ? { httpStatus: num(e.error_status) as number } : {}),
    }
  }

  if (type === 'rate_limit_event') {
    const info = obj(e.rate_limit_info)
    return {
      type: 'rate_limit',
      // 모르는 모양이면 **차단으로 읽지 않는다.** 한도 정보를 못 읽었다는
      // 이유로 리뷰를 멈추면, 형식이 바뀌는 날 전부가 선다.
      status: str(info?.status) ?? 'unknown',
      ...(num(info?.utilization) !== undefined
        ? { utilization: num(info?.utilization) as number }
        : {}),
      ...(num(info?.resetsAt) !== undefined ? { resetsAt: num(info?.resetsAt) as number } : {}),
      ...(str(info?.rateLimitType) !== undefined
        ? { window: str(info?.rateLimitType) as string }
        : {}),
      ...(info?.isUsingOverage === true ? { usingOverage: true } : {}),
    }
  }

  if (type === 'system' && subtype === 'permission_denied') {
    return { type: 'permission_denied', tool: str(e.tool_name) ?? str(e.tool) ?? 'unknown' }
  }

  if (type === 'assistant') {
    const msg = obj(e.message)
    const content = arr(msg?.content)
    // 하나의 assistant 메시지에 여러 블록이 온다. 첫 텍스트·툴 블록을 대표로 쓴다.
    for (const block of content) {
      const b = obj(block)
      if (b === undefined) continue
      const bt = str(b.type)
      const parent = str(e.parent_tool_use_id)
      if (bt === 'text' && str(b.text) !== undefined) {
        return {
          type: 'text',
          text: str(b.text) as string,
          ...(parent !== undefined ? { parentToolUseId: parent } : {}),
        }
      }
      if (bt === 'thinking') {
        return { type: 'thinking', text: str(b.thinking) ?? '' }
      }
      if (bt === 'tool_use') {
        return {
          type: 'tool_use',
          name: str(b.name) ?? 'unknown',
          ...(parent !== undefined ? { parentToolUseId: parent } : {}),
        }
      }
    }
    return { type: 'unknown', raw }
  }

  if (type === 'result') {
    const usage = obj(e.usage)
    const modelUsage = obj(e.modelUsage)
    // usage 는 최상위 또는 modelUsage 하위에 온다. 둘 다 본다.
    const pick = (k: string): number | undefined => {
      const direct = num(usage?.[k])
      if (direct !== undefined) return direct
      for (const v of Object.values(modelUsage ?? {})) {
        const mu = obj(v)
        const n = num(mu?.[k])
        if (n !== undefined) return n
      }
      return undefined
    }
    const u = {
      ...(pick('input_tokens') !== undefined
        ? { inputTokens: pick('input_tokens') as number }
        : {}),
      ...(pick('output_tokens') !== undefined
        ? { outputTokens: pick('output_tokens') as number }
        : {}),
      ...(pick('cache_read_input_tokens') !== undefined
        ? { cacheReadInputTokens: pick('cache_read_input_tokens') as number }
        : {}),
      ...(pick('cache_creation_input_tokens') !== undefined
        ? { cacheCreationInputTokens: pick('cache_creation_input_tokens') as number }
        : {}),
    }
    return {
      type: 'result',
      subtype: subtype ?? 'unknown',
      ...(e.structured_output !== undefined ? { structuredOutput: e.structured_output } : {}),
      ...(str(e.result) !== undefined ? { text: str(e.result) as string } : {}),
      ...(num(e.total_cost_usd) !== undefined ? { costUsd: num(e.total_cost_usd) as number } : {}),
      ...(num(e.duration_ms) !== undefined ? { durationMs: num(e.duration_ms) as number } : {}),
      ...(num(e.num_turns) !== undefined ? { numTurns: num(e.num_turns) as number } : {}),
      ...(Object.keys(u).length > 0 ? { usage: u } : {}),
      isError: e.is_error === true || subtype === 'error',
    }
  }

  return { type: 'unknown', raw }
}

/**
 * 재시도 카테고리가 사용자 개입을 요구하는지.
 * `rate_limit` 은 기다리면 풀리지만 인증·과금 문제는 사람이 고쳐야 한다 (ADR-0014 §4).
 */
/**
 * 이 한도 상태가 **지금 호출을 막는가.**
 *
 * `allowed*` 는 통과다 — `allowed_warning` 은 "많이 썼다"는 경고일 뿐
 * 호출은 된다. 경고를 차단으로 읽으면 멀쩡한 리뷰를 스스로 멈춘다.
 *
 * 모르는 값은 **막지 않는다.** 형식이 바뀌었을 때 전부 서는 것보다,
 * 한 번 더 시도해 보고 CLI 가 실패하면 그때 판정하는 편이 안전하다.
 */
export function isRateLimitBlocking(status: string): boolean {
  return status !== 'unknown' && !status.startsWith('allowed')
}

export function needsUserAction(c: RetryCategory): boolean {
  return (
    c === 'authentication_failed' ||
    c === 'oauth_org_not_allowed' ||
    c === 'account_on_hold' ||
    c === 'billing_error'
  )
}

/**
 * 결과가 "아무 일도 하지 않았다"인지.
 *
 * `-p` 프롬프트가 슬래시 커맨드로 시작하면 커맨드가 프롬프트 전체를 삼키고
 * API 호출 없이 끝난다: `num_turns` 0, `total_cost_usd` 0, `model` `<synthetic>`.
 * 종료 코드는 0 이고 `is_error` 도 false 여서 이 검사 없이는 조용히 통과한다.
 *
 * ## 사용량을 모르는 것은 사용량이 0 인 것이 아니다
 *
 * Devin CLI 는 토큰 수를 알려 주지 않아서 결과에 `usage` 가 없다. 예전에는
 * 그것을 `?? 0` 으로 뭉개 "0 토큰 → 아무 일도 안 했다"로 판정했다. 그 결과
 * **13분 동안 57개 노드를 쓰고 코드까지 실행해 결함 3개를 확인한 리뷰가
 * 통째로 버려졌다.**
 *
 * 그래서 `usage` 가 없으면 토큰을 판정 근거로 쓰지 않는다. 그 경우 "일을
 * 했는가"는 프로바이더가 따로 답해야 한다 — Devin 어댑터는 출력이 비었으면
 * 스스로 실패한다.
 */
export function didNoWork(r: Extract<ProviderEvent, { type: 'result' }>): boolean {
  if (r.numTurns === 0) return true
  const u = r.usage
  // **모르면 판정하지 않는다.** 0 으로 채우면 모름이 "안 함"이 된다.
  if (u === undefined) return false
  const tokens =
    (u.inputTokens ?? 0) +
    (u.outputTokens ?? 0) +
    (u.cacheReadInputTokens ?? 0) +
    (u.cacheCreationInputTokens ?? 0)
  return tokens === 0
}
