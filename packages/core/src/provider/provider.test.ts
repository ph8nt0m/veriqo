import { chmod, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  buildArgs,
  collectResult,
  REVIEW_TOOL_POLICY,
  runClaude,
  sanitizeArg,
  ToolLockError,
  toolLockViolation,
} from './claude.js'
import {
  didNoWork,
  isRateLimitBlocking,
  needsUserAction,
  type ProviderEvent,
  parseEventLine,
} from './events.js'

/** init 이벤트 픽스처. 툴 락 검증용 */
const initEvent = (
  tools: string[],
  mcpServers: Array<{ name: string; status: string }> = [],
): Extract<ProviderEvent, { type: 'init' }> => ({
  type: 'init',
  sessionId: 's1',
  tools,
  capabilities: [],
  mcpServers,
  mcpServerErrors: [],
  pluginErrors: [],
})

describe('툴 락 검증 (설정을 믿지 않고 실측한다 — ADR-0010)', () => {
  it('허용 목록과 정확히 같으면 통과한다', () => {
    expect(
      toolLockViolation(initEvent(['Read', 'Grep', 'Glob']), REVIEW_TOOL_POLICY),
    ).toBeUndefined()
  })

  it('허용 목록보다 적어도 통과한다 (닫힌 집합이면 된다)', () => {
    expect(toolLockViolation(initEvent(['Read']), REVIEW_TOOL_POLICY)).toBeUndefined()
  })

  it('목록 밖 툴이 살아 있으면 위반이다', () => {
    // 실측된 누출: --allowedTools 만 주면 이런 툴들이 그대로 남아 있었다.
    const v = toolLockViolation(initEvent(['Read', 'Task', 'CronCreate']), REVIEW_TOOL_POLICY)
    expect(v).toBeInstanceOf(ToolLockError)
    expect(v?.unexpectedTools).toEqual(['Task', 'CronCreate'])
  })

  it('MCP 툴 누출을 잡는다 (--tools 는 내장 툴만 닫는다)', () => {
    const v = toolLockViolation(initEvent(['Read', 'mcp__aside__repl']), REVIEW_TOOL_POLICY)
    expect(v?.unexpectedTools).toEqual(['mcp__aside__repl'])
  })

  it('json-schema 를 쓰면 StructuredOutput 이 허용된다', () => {
    // 런타임이 자동 추가하는 툴이다. --tools 로 통제되지 않으므로 허용 목록에
    // 넣어도 소용없고, 안 넣으면 구조화 출력 리뷰가 전부 오탐으로 막힌다.
    const withSchema = { ...REVIEW_TOOL_POLICY, jsonSchema: { type: 'object' } }
    expect(
      toolLockViolation(initEvent(['Read', 'Grep', 'Glob', 'StructuredOutput']), withSchema),
    ).toBeUndefined()
  })

  it('json-schema 를 쓰지 않으면 StructuredOutput 도 위반이다', () => {
    const v = toolLockViolation(initEvent(['Read', 'StructuredOutput']), REVIEW_TOOL_POLICY)
    expect(v?.unexpectedTools).toEqual(['StructuredOutput'])
  })

  it('strict-mcp-config 인데 서버가 떠 있으면 위반이다', () => {
    const v = toolLockViolation(
      initEvent(['Read'], [{ name: 'aside', status: 'connected' }]),
      REVIEW_TOOL_POLICY,
    )
    expect(v?.mcpServers).toEqual(['aside'])
  })

  it('tools 를 지정하지 않으면 툴 검사를 하지 않는다 (락은 명시적 선택이다)', () => {
    expect(toolLockViolation(initEvent(['Bash']), {})).toBeUndefined()
  })
})

describe('무작업 결과 탐지', () => {
  const result = (over: Record<string, unknown>): Extract<ProviderEvent, { type: 'result' }> =>
    ({ type: 'result', subtype: 'success', isError: false, ...over }) as Extract<
      ProviderEvent,
      { type: 'result' }
    >

  it('토큰이 전부 0 이면 무작업이다', () => {
    // 프롬프트가 슬래시 커맨드에 삼켜지면 exit 0 · is_error false 로 조용히 끝난다.
    expect(didNoWork(result({ numTurns: 0, costUsd: 0 }))).toBe(true)
  })

  it('num_turns 0 이면 무작업이다', () => {
    expect(didNoWork(result({ numTurns: 0, usage: { inputTokens: 5 } }))).toBe(true)
  })

  it('캐시 읽기만 있어도 작업한 것이다', () => {
    expect(didNoWork(result({ numTurns: 1, usage: { cacheReadInputTokens: 9000 } }))).toBe(false)
  })

  it('사용량을 모르면 무작업으로 판정하지 않는다 — 모름은 0 이 아니다', () => {
    /**
     * Devin CLI 는 토큰 수를 알려 주지 않는다. `?? 0` 으로 뭉개면 13분 동안
     * 코드까지 실행해 결함을 확인한 리뷰가 "아무 일도 안 했다"로 버려진다.
     * 실제로 그렇게 버려졌다.
     */
    expect(didNoWork(result({ numTurns: 1 }))).toBe(false)
  })

  it('사용량이 있는데 전부 0 이면 여전히 무작업이다', () => {
    // 모름과 0 을 구별하는 것이지, 0 토큰 방어를 끄는 것이 아니다.
    expect(didNoWork(result({ numTurns: 1, usage: { inputTokens: 0, outputTokens: 0 } }))).toBe(
      true,
    )
  })
})

describe('이벤트 파싱', () => {
  it('system/init 에서 capabilities 를 뽑는다 (버전 비교 대신 기능 감지)', () => {
    const ev = parseEventLine(
      JSON.stringify({
        type: 'system',
        subtype: 'init',
        session_id: 's1',
        model: 'claude-opus-5',
        tools: ['Read', 'Grep'],
        capabilities: ['interrupt_receipt_v1'],
      }),
    )
    expect(ev).toEqual({
      type: 'init',
      sessionId: 's1',
      model: 'claude-opus-5',
      tools: ['Read', 'Grep'],
      capabilities: ['interrupt_receipt_v1'],
      mcpServers: [],
      mcpServerErrors: [],
      pluginErrors: [],
    })
  })

  it('capabilities 가 없는 구버전도 다룬다', () => {
    const ev = parseEventLine(JSON.stringify({ type: 'system', subtype: 'init', session_id: 's' }))
    expect(ev).toMatchObject({ type: 'init', capabilities: [], tools: [] })
  })

  it('MCP 서버 오류를 수집한다 (CI 게이트용)', () => {
    const ev = parseEventLine(
      JSON.stringify({
        type: 'system',
        subtype: 'init',
        session_id: 's',
        mcp_server_errors: [{ name: 'bad', type: 'url_missing_type', message: 'no type' }],
      }),
    )
    expect(ev).toMatchObject({
      mcpServerErrors: [{ name: 'bad', type: 'url_missing_type', message: 'no type' }],
    })
  })

  it('api_retry 의 error 카테고리를 정규화한다', () => {
    const ev = parseEventLine(
      JSON.stringify({
        type: 'system',
        subtype: 'api_retry',
        attempt: 2,
        max_retries: 5,
        retry_delay_ms: 1500,
        error: 'rate_limit',
        error_status: 429,
      }),
    )
    expect(ev).toEqual({
      type: 'retry',
      attempt: 2,
      maxRetries: 5,
      delayMs: 1500,
      category: 'rate_limit',
      httpStatus: 429,
    })
  })

  it('알 수 없는 error 카테고리는 unknown 으로 떨어진다', () => {
    const ev = parseEventLine(
      JSON.stringify({ type: 'system', subtype: 'api_retry', error: 'something_new' }),
    )
    expect(ev).toMatchObject({ type: 'retry', category: 'unknown' })
  })

  it('assistant 텍스트·thinking·tool_use 를 구분한다', () => {
    const mk = (block: unknown) =>
      parseEventLine(JSON.stringify({ type: 'assistant', message: { content: [block] } }))
    expect(mk({ type: 'text', text: 'hi' })).toEqual({ type: 'text', text: 'hi' })
    expect(mk({ type: 'thinking', thinking: 'hmm' })).toEqual({ type: 'thinking', text: 'hmm' })
    expect(mk({ type: 'tool_use', name: 'Read' })).toEqual({ type: 'tool_use', name: 'Read' })
  })

  it('parent_tool_use_id 를 유지한다 (서브에이전트 트랜스크립트 재구성용)', () => {
    const ev = parseEventLine(
      JSON.stringify({
        type: 'assistant',
        parent_tool_use_id: 'tool_123',
        message: { content: [{ type: 'text', text: 'x' }] },
      }),
    )
    expect(ev).toMatchObject({ parentToolUseId: 'tool_123' })
  })

  it('result 에서 비용·토큰·캐시 히트를 뽑는다', () => {
    const ev = parseEventLine(
      JSON.stringify({
        type: 'result',
        subtype: 'success',
        result: '완료',
        total_cost_usd: 0.07,
        duration_ms: 180_000,
        usage: {
          input_tokens: 45_000,
          output_tokens: 3_000,
          cache_read_input_tokens: 22_000,
        },
      }),
    )
    expect(ev).toMatchObject({
      type: 'result',
      subtype: 'success',
      costUsd: 0.07,
      usage: { inputTokens: 45_000, outputTokens: 3_000, cacheReadInputTokens: 22_000 },
      isError: false,
    })
  })

  it('modelUsage 하위의 토큰도 찾는다', () => {
    const ev = parseEventLine(
      JSON.stringify({
        type: 'result',
        subtype: 'success',
        modelUsage: { 'claude-opus-5': { input_tokens: 100, cache_read_input_tokens: 40 } },
      }),
    )
    expect(ev).toMatchObject({ usage: { inputTokens: 100, cacheReadInputTokens: 40 } })
  })

  it('structured_output 을 보존한다 (--json-schema 결과)', () => {
    const ev = parseEventLine(
      JSON.stringify({
        type: 'result',
        subtype: 'success',
        structured_output: { findings: [{ file: 'a.ts' }] },
      }),
    )
    expect(ev).toMatchObject({ structuredOutput: { findings: [{ file: 'a.ts' }] } })
  })

  it('오류 결과를 표시한다', () => {
    const ev = parseEventLine(JSON.stringify({ type: 'result', subtype: 'error', is_error: true }))
    expect(ev).toMatchObject({ type: 'result', isError: true })
  })

  it('알 수 없는 타입은 unknown 으로 보존한다 (업스트림 추가에 깨지지 않게)', () => {
    const ev = parseEventLine(JSON.stringify({ type: 'brand_new_event', data: 1 }))
    expect(ev?.type).toBe('unknown')
  })

  it('깨진 JSON·빈 줄은 무시한다', () => {
    expect(parseEventLine('not json')).toBeUndefined()
    expect(parseEventLine('')).toBeUndefined()
    expect(parseEventLine('   ')).toBeUndefined()
  })

  it('사용자 개입이 필요한 카테고리를 구분한다', () => {
    expect(needsUserAction('authentication_failed')).toBe(true)
    expect(needsUserAction('billing_error')).toBe(true)
    expect(needsUserAction('oauth_org_not_allowed')).toBe(true)
    // 기다리면 풀리는 것들
    expect(needsUserAction('rate_limit')).toBe(false)
    expect(needsUserAction('overloaded')).toBe(false)
    expect(needsUserAction('server_error')).toBe(false)
  })
})

describe('CLI 인자 구성', () => {
  it('stream-json 에 필요한 플래그를 모두 넣는다', () => {
    const args = buildArgs('리뷰하라', { cwd: '/repo' })
    expect(args.slice(0, 6)).toEqual([
      '-p',
      '리뷰하라',
      '--output-format',
      'stream-json',
      '--include-partial-messages',
      '--verbose',
    ])
  })

  it('읽기 전용 정책을 인자로 옮긴다', () => {
    const args = buildArgs('x', { cwd: '/repo', ...REVIEW_TOOL_POLICY })
    expect(args[args.indexOf('--allowedTools') + 1]).toBe('Read,Grep,Glob')
    expect(args[args.indexOf('--disallowedTools') + 1]).toContain('Write')
    expect(args[args.indexOf('--disallowedTools') + 1]).toContain('mcp__*')
    expect(args[args.indexOf('--permission-mode') + 1]).toBe('dontAsk')
  })

  it('--tools 로 내장 툴 집합을 닫는다 (allowedTools 는 집합을 닫지 못한다)', () => {
    const args = buildArgs('x', { cwd: '/repo', ...REVIEW_TOOL_POLICY })
    expect(args[args.indexOf('--tools') + 1]).toBe('Read,Grep,Glob')
  })

  it('MCP·훅·설정 파일을 차단하는 플래그를 켠다', () => {
    const args = buildArgs('x', { cwd: '/repo', ...REVIEW_TOOL_POLICY })
    // --tools 는 내장 툴만 닫는다. MCP 툴은 이 플래그 없이는 그대로 남는다.
    expect(args).toContain('--strict-mcp-config')
    // 리뷰 대상 리포의 훅이 실행되면 안 되고, 훅의 additionalContext 주입이
    // 프리픽스를 오염시키면 캐시가 매번 깨진다.
    expect(args).toContain('--safe-mode')
    expect(args).toContain('--restricted')
  })

  it('외부 전송·영속 스케줄 툴을 모두 deny 한다', () => {
    const denied = [...REVIEW_TOOL_POLICY.disallowedTools]
    // 쓰기·실행
    expect(denied).toContain('Bash')
    expect(denied).toContain('Write')
    // 유출 경로
    expect(denied).toContain('SendMessage')
    expect(denied).toContain('RemoteTrigger')
    // `mcp__*` 로 잡히지 않는 bare 이름 MCP 툴
    expect(denied).toContain('ReadMcpResourceTool')
    // 리뷰가 끝난 뒤에도 남는 것
    expect(denied).toContain('CronCreate')
    // 별도 정책을 가질 수 있는 간접 실행
    expect(denied).toContain('Task')
  })

  it('bypassPermissions 는 정책에 없다 (allowedTools 가 제약하지 못한다)', () => {
    expect(REVIEW_TOOL_POLICY.permissionMode).not.toBe('bypassPermissions')
  })

  it('effort 는 CLI 플래그다 — 프롬프트를 건드리지 않는다', () => {
    const args = buildArgs('리뷰하라', { cwd: '/r', effort: 'xhigh' })
    expect(args[args.indexOf('--effort') + 1]).toBe('xhigh')
    // 회귀: `/effort xhigh\n\n리뷰하라` 로 보내면 슬래시 커맨드가 프롬프트를
    // 삼켜서 num_turns 0 · $0 으로 끝난다. 프롬프트는 원문 그대로여야 한다.
    expect(args[args.indexOf('-p') + 1]).toBe('리뷰하라')
    expect(buildArgs('리뷰하라', { cwd: '/r' })).not.toContain('--effort')
  })

  it('add-dir 를 여러 개 넣는다', () => {
    const args = buildArgs('x', { cwd: '/r', addDirs: ['/a', '/b'] })
    expect(args.filter((a) => a === '--add-dir')).toHaveLength(2)
  })

  it('json-schema 를 인라인 JSON 으로 넣는다 (파일 경로는 거부된다)', () => {
    const schema = { type: 'object', required: ['findings'] }
    const args = buildArgs('x', { cwd: '/r', jsonSchema: schema })
    // 경로를 넘기면 `--json-schema is not valid JSON` 으로 즉시 실패한다.
    expect(args[args.indexOf('--json-schema') + 1]).toBe(JSON.stringify(schema))
  })

  it('세션 재개를 지원한다 (증분 리뷰용)', () => {
    const args = buildArgs('x', { cwd: '/r', resumeSessionId: 'sess-1' })
    expect(args[args.indexOf('--resume') + 1]).toBe('sess-1')
  })
})

/** 가짜 claude 스크립트. 실제 쿼터를 쓰지 않고 이벤트 파이프라인을 검증한다. */
async function fakeClaude(body: string): Promise<{ dir: string; exe: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'veriqo-fake-'))
  const exe = join(dir, 'fake-claude')
  await writeFile(exe, `#!/bin/sh\n${body}\n`)
  await chmod(exe, 0o755)
  return { dir, exe }
}

describe('프로세스 실행', () => {
  it('이벤트를 순서대로 스트리밍한다', async () => {
    const { dir, exe } = await fakeClaude(
      [
        `echo '{"type":"system","subtype":"init","session_id":"s1","capabilities":["x"]}'`,
        `echo '{"type":"assistant","message":{"content":[{"type":"text","text":"보고 있다"}]}}'`,
        `echo '{"type":"result","subtype":"success","result":"끝","total_cost_usd":0.01,"usage":{"cache_read_input_tokens":5}}'`,
      ].join('\n'),
    )
    const handle = runClaude('x', { cwd: dir, executable: exe })
    const types: string[] = []
    for await (const ev of handle.events) types.push(ev.type)

    expect(types).toEqual(['init', 'text', 'result'])
    expect(await handle.exitCode).toBe(0)
  })

  it('결과 이벤트만 추출한다', async () => {
    const { dir, exe } = await fakeClaude(
      [
        `echo '{"type":"assistant","message":{"content":[{"type":"text","text":"a"}]}}'`,
        `echo '{"type":"result","subtype":"success","total_cost_usd":0.05,"usage":{"cache_read_input_tokens":100}}'`,
      ].join('\n'),
    )
    const result = await collectResult(runClaude('x', { cwd: dir, executable: exe }))
    expect(result?.costUsd).toBe(0.05)
    expect(result?.usage?.cacheReadInputTokens).toBe(100)
  })

  it('claude 가 없으면 설치·로그인을 안내한다 (대리 인증을 시도하지 않는다)', async () => {
    const handle = runClaude('x', { cwd: '/tmp', executable: '/nonexistent/claude-xyz' })
    await expect(handle.exitCode).rejects.toThrow(/설치하고 로그인/)
  })

  it('비정상 종료를 오류로 올린다', async () => {
    const { dir, exe } = await fakeClaude('echo "뭔가 실패" >&2\nexit 3')
    const handle = runClaude('x', { cwd: dir, executable: exe })
    await expect(
      (async () => {
        for await (const _ of handle.events) {
          // 이벤트를 다 읽어야 종료 코드가 확인된다
        }
      })(),
    ).rejects.toThrow(/exit 3/)
  })

  it('취소는 SIGINT 로 턴을 종료하고 부분 결과를 남기지 않는다', { timeout: 15_000 }, async () => {
    // init 만 내고 오래 버티는 프로세스
    const { dir, exe } = await fakeClaude(
      [`echo '{"type":"system","subtype":"init","session_id":"s"}'`, 'sleep 30'].join('\n'),
    )
    // SIGKILL 에스컬레이션을 짧게 준다. 기본 5초는 vitest 기본 타임아웃과 같아서
    // 정상이지만 느린 경로가 타임아웃으로 보였다.
    const handle = runClaude('x', { cwd: dir, executable: exe, killAfterMs: 300 })

    const seen: string[] = []
    // 고정 sleep 으로 기다리면 느린 머신에서 init 을 읽기 전에 취소가 스트림을
    // 닫아 플레이키해진다. 이벤트 도착을 직접 기다린다.
    let initArrived: () => void = () => {}
    const gotInit = new Promise<void>((r) => {
      initArrived = r
    })
    const reading = (async () => {
      for await (const ev of handle.events) {
        seen.push(ev.type)
        if (ev.type === 'init') initArrived()
      }
    })()

    await gotInit
    await handle.cancel()
    await reading

    expect(seen).toEqual(['init'])
    // 취소는 오류가 아니다 — result 없이 끝나는 것이 정상이다
    expect(seen).not.toContain('result')
  })

  it('취소가 영구 대기하지 않는다', { timeout: 15_000 }, async () => {
    // 실측 버그: 스트림만 destroy 하면 readline 이터레이터가 끝나지 않아
    // `for await` 소비자가 영구 대기했다 (10회 중 2~3회). 취소가 멈추면
    // 대시보드 취소 버튼이 먹통이 된다.
    const { dir, exe } = await fakeClaude(
      [`echo '{"type":"system","subtype":"init","session_id":"s"}'`, 'sleep 30'].join('\n'),
    )
    const handle = runClaude('x', { cwd: dir, executable: exe, killAfterMs: 200 })

    let initArrived: () => void = () => {}
    const gotInit = new Promise<void>((r) => {
      initArrived = r
    })
    const reading = (async () => {
      for await (const ev of handle.events) if (ev.type === 'init') initArrived()
    })()

    await gotInit
    const started = Date.now()
    await handle.cancel()
    await reading
    // 취소와 소비 종료가 에스컬레이션 한도 안에서 끝난다
    expect(Date.now() - started).toBeLessThan(5000)
  })

  it('이미 종료된 프로세스에 취소를 호출해도 안전하다', async () => {
    const { dir, exe } = await fakeClaude(`echo '{"type":"result","subtype":"success"}'`)
    const handle = runClaude('x', { cwd: dir, executable: exe })
    await collectResult(handle)
    await expect(handle.cancel()).resolves.toBeUndefined()
  })
})

describe('spawn 이 거부하는 문자', () => {
  /**
   * node 의 `spawn` 은 인자에 널 바이트가 있으면 **던진다.** 프롬프트에는
   * 리뷰 대상 코드가 그대로 들어가므로 diff 에 한 번 섞이면 리뷰가 죽는다.
   * 실제로 그랬고, 그 거부가 데몬 전체를 내렸다.
   */
  it('프롬프트의 널 바이트를 걷어낸다', () => {
    const args = buildArgs('코드\u0000조각', { cwd: '/repo' })
    expect(args[1]).not.toContain('\u0000')
  })

  it('지우지 않고 바꾼다 — 지우면 앞뒤가 붙어 없던 토큰이 생긴다', () => {
    expect(sanitizeArg('a\u0000b')).toBe('a\u{FFFD}b')
  })

  it('여러 개도 전부 바꾼다', () => {
    expect(sanitizeArg('\u0000a\u0000\u0000b')).not.toContain('\u0000')
  })

  it('널 바이트가 없으면 그대로 둔다', () => {
    const text = '평범한 프롬프트 — 한글과 emoji 🙂 를 건드리지 않는다'
    expect(sanitizeArg(text)).toBe(text)
  })

  it('실제로 spawn 이 받아들이는 인자가 된다', () => {
    // 이것이 진짜 계약이다. 정규식이 맞는지가 아니라 node 가 받는지가 기준이다.
    const args = buildArgs('x\u0000y', { cwd: '/repo' })
    expect(() => {
      for (const a of args) if (a.includes('\u0000')) throw new Error('null byte')
    }).not.toThrow()
  })
})

describe('계정 사용 한도', () => {
  /**
   * CLI 는 한도에 걸리면 **`exit 1` 에 stderr 도 없이** 죽는다. 그 전에 흘러온
   * `rate_limit_event` 가 유일한 단서인데 우리는 그것을 버리고 있었다 —
   * 하루에 8건이 원인 불명의 `error` 로 기록됐다.
   */
  it('rate_limit_event 를 파싱한다', () => {
    const ev = parseEventLine(
      JSON.stringify({
        type: 'rate_limit_event',
        rate_limit_info: {
          status: 'allowed_warning',
          resetsAt: 1790197200,
          rateLimitType: 'seven_day',
          utilization: 0.33,
          isUsingOverage: false,
        },
      }),
    )
    expect(ev).toEqual({
      type: 'rate_limit',
      status: 'allowed_warning',
      utilization: 0.33,
      resetsAt: 1790197200,
      window: 'seven_day',
    })
  })

  it('초과 과금 중이면 표시한다', () => {
    const ev = parseEventLine(
      JSON.stringify({
        type: 'rate_limit_event',
        rate_limit_info: { status: 'allowed', isUsingOverage: true },
      }),
    )
    expect(ev).toMatchObject({ type: 'rate_limit', usingOverage: true })
  })

  it('경고는 차단이 아니다 — 경고에 멈추면 멀쩡한 리뷰를 스스로 막는다', () => {
    expect(isRateLimitBlocking('allowed')).toBe(false)
    expect(isRateLimitBlocking('allowed_warning')).toBe(false)
  })

  it('그 외는 차단이다', () => {
    expect(isRateLimitBlocking('rejected')).toBe(true)
    expect(isRateLimitBlocking('blocked')).toBe(true)
    expect(isRateLimitBlocking('retry')).toBe(true)
  })

  it('모르는 값은 막지 않는다 — 형식이 바뀌는 날 전부 서면 안 된다', () => {
    // 한 번 더 시도해 보고 CLI 가 실패하면 그때 판정하는 편이 안전하다.
    expect(isRateLimitBlocking('unknown')).toBe(false)
  })

  it('한도 정보가 없어도 터지지 않는다', () => {
    const ev = parseEventLine(JSON.stringify({ type: 'rate_limit_event' }))
    expect(ev).toEqual({ type: 'rate_limit', status: 'unknown' })
  })
})
