import { type ChildProcess, spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { isShuttingDown, trackChild } from './children.js'
import { type ProviderEvent, parseEventLine } from './events.js'

/**
 * `claude` CLI 어댑터 (ADR-0001).
 *
 * 사용자가 **이미 설치·인증해 둔** `claude` 를 자식 프로세스로 실행한다.
 * OAuth 플로우를 구현하지 않고 토큰을 읽거나 저장하지 않는다.
 *
 * `--bare` 를 쓰지 않는다: 구독 자격증명이 필요하고, bare 모드는 OAuth·키체인을
 * 읽지 않는다. 대신 툴 락으로 공급망 위험을 막는다 (ADR-0010).
 */

export type ClaudeOptions = {
  /** 작업 디렉터리. 리뷰 대상 리포 */
  cwd: string
  /** 시스템 프롬프트에 덧붙일 파일 경로 */
  appendSystemPromptFile?: string
  /**
   * 구조화 출력 JSON Schema. **인라인 JSON 으로 전달된다** — 파일 경로가 아니다.
   * 경로를 주면 `--json-schema is not valid JSON` 으로 실패한다.
   */
  jsonSchema?: unknown
  /**
   * 내장 툴 집합 자체를 이 목록으로 **고정**한다 (`--tools`).
   *
   * `allowedTools` 와 다르다: `allowedTools` 는 "승인 없이 쓸 수 있는 툴"이고
   * 나머지 툴은 여전히 모델에게 보인다. `--tools` 는 집합을 닫는다 —
   * 페일클로즈드 정책의 유일한 수단이다 (ADR-0010).
   */
  tools?: readonly string[]
  /** 자동 승인할 툴. 리뷰는 읽기 전용이다 (ADR-0010) */
  allowedTools?: readonly string[]
  /** 툴 정의 자체를 요청에서 제거한다. bare 이름을 써야 모델이 보지 못한다 */
  disallowedTools?: readonly string[]
  /** 리뷰는 `dontAsk` — 프롬프트 대신 하드 deny */
  permissionMode?: 'default' | 'dontAsk' | 'acceptEdits' | 'plan' | 'auto'
  /**
   * MCP 서버를 아예 띄우지 않는다 (`--strict-mcp-config`).
   * `--tools` 는 **내장 툴만** 닫는다. MCP 툴은 이 플래그로만 막힌다.
   */
  strictMcpConfig?: boolean
  /**
   * CLAUDE.md·스킬·플러그인·훅·MCP·커스텀 커맨드/에이전트를 모두 끈다 (`--safe-mode`).
   *
   * 두 가지를 동시에 해결한다:
   * 1. 리뷰 대상 리포의 `.claude/settings.json` 훅이 실행되지 않는다 (ADR-0010)
   * 2. 훅의 `additionalContext` 주입이 프리픽스를 오염시키지 않는다 (ADR-0014 §5)
   */
  safeMode?: boolean
  /**
   * 코드 실행 툴 제거 + 파일 툴을 작업 디렉터리로 제한 + `bypassPermissions` 거부
   * + user/project/local 설정 파일 무시 (`--restricted`).
   */
  restricted?: boolean
  /** 추가로 읽을 디렉터리 */
  addDirs?: readonly string[]
  model?: string
  /** `low` ~ `max`. 리뷰는 `xhigh` 가 기본이다 (ADR-0014 §2) */
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  /** 세션 이어가기 */
  resumeSessionId?: string
  /** 프로세스 실행 파일. 테스트에서 가짜로 바꾼다 */
  executable?: string
  /** 추가 인자. 테스트·디버깅용 */
  extraArgs?: readonly string[]
  /**
   * SIGINT 후 이 시간이 지나도 살아 있으면 SIGKILL 한다. 기본 5초.
   *
   * 하드코딩하지 않는 이유: 기본값이 vitest 기본 타임아웃과 같아서, 정상이지만
   * 느린 취소 경로가 테스트에서 항상 타임아웃으로 보였다 (실측 — 플레이키의 원인).
   */
  killAfterMs?: number
}

export type RunHandle = {
  /** 정규화된 이벤트 스트림 */
  events: AsyncIterableIterator<ProviderEvent>
  /**
   * 턴을 종료하고 프로세스를 정리한다.
   *
   * **SIGINT 를 쓴다.** SIGTERM 은 진행 중 턴을 미완료로 남기고 exit 143 이 되며,
   * 재개 시 그 턴을 이어간다 — 취소 의미와 맞지 않는다 (ADR-0010).
   */
  cancel: () => Promise<void>
  /** 프로세스 종료 코드. 취소되면 null */
  exitCode: Promise<number | null>
}

/**
 * `spawn` 이 거부하는 문자를 걷어낸다.
 *
 * node 의 `spawn` 은 인자에 **널 바이트가 있으면 던진다.** 프롬프트에는 리뷰
 * 대상 코드가 그대로 들어가므로, diff 에 널 바이트가 한 번 섞이면 그 리뷰가
 * 죽는다. 실제로 그렇게 됐고 — 더 나쁜 것은 그 예외가 데몬 전체를 내렸다는
 * 것이다. 게이트가 켜진 상태에서 데몬이 죽으면 **조직 전체 머지가 선다.**
 *
 * 텍스트로 취급하기로 한 파일에 널 바이트가 있다는 것은 그 자체로 이상 신호
 * 이지만, **리뷰를 멈출 이유는 아니다.** 모델에게 보여 줄 수 없는 바이트일
 * 뿐이므로 눈에 보이는 기호로 바꿔 둔다 — 지워 버리면 앞뒤가 붙어 없던
 * 토큰이 생긴다.
 */
export function sanitizeArg(text: string): string {
  return text.replace(/\0/g, '\u{FFFD}')
}

export function buildArgs(prompt: string, opts: ClaudeOptions): string[] {
  const args: string[] = [
    '-p',
    sanitizeArg(prompt),
    '--output-format',
    'stream-json',
    '--include-partial-messages',
    // stream-json 은 --verbose 를 요구한다 (headless 문서)
    '--verbose',
  ]
  if (opts.model !== undefined) args.push('--model', opts.model)
  // effort 는 CLI 플래그다. 프롬프트에 `/effort low` 를 붙이면 슬래시 커맨드가
  // 프롬프트 전체를 삼켜 num_turns 0 · $0 으로 끝난다 — 리뷰가 돌지 않는다.
  if (opts.effort !== undefined) args.push('--effort', opts.effort)
  if (opts.appendSystemPromptFile !== undefined) {
    args.push('--append-system-prompt-file', opts.appendSystemPromptFile)
  }
  if (opts.jsonSchema !== undefined) {
    args.push('--json-schema', JSON.stringify(opts.jsonSchema))
  }
  if (opts.tools !== undefined) {
    // 빈 배열은 "모든 툴 비활성"을 뜻하는 빈 문자열로 보낸다.
    args.push('--tools', opts.tools.join(','))
  }
  if (opts.allowedTools !== undefined && opts.allowedTools.length > 0) {
    args.push('--allowedTools', opts.allowedTools.join(','))
  }
  if (opts.disallowedTools !== undefined && opts.disallowedTools.length > 0) {
    args.push('--disallowedTools', opts.disallowedTools.join(','))
  }
  if (opts.permissionMode !== undefined) args.push('--permission-mode', opts.permissionMode)
  if (opts.strictMcpConfig === true) args.push('--strict-mcp-config')
  if (opts.safeMode === true) args.push('--safe-mode')
  if (opts.restricted === true) args.push('--restricted')
  for (const d of opts.addDirs ?? []) args.push('--add-dir', d)
  if (opts.resumeSessionId !== undefined) args.push('--resume', opts.resumeSessionId)
  if (opts.extraArgs !== undefined) args.push(...opts.extraArgs)
  return args
}

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly stderr: string,
    readonly exitCode: number | null,
  ) {
    super(message)
    this.name = 'ProviderError'
  }
}

/**
 * 툴 락이 깨졌다. 설정이 의도와 다르게 적용되었으므로 리뷰를 중단한다.
 *
 * 설정을 **믿지 않고** init 이벤트가 보고한 실제 툴 목록으로 검증한다:
 * 플래그 이름이 바뀌거나 조용히 무시되면 설정만으로는 알 수 없다.
 */
export class ToolLockError extends Error {
  constructor(
    message: string,
    readonly unexpectedTools: string[],
    readonly mcpServers: string[],
  ) {
    super(message)
    this.name = 'ToolLockError'
  }
}

/** 락 검증에 필요한 최소 옵션. 전체 ClaudeOptions 를 요구하지 않는다 */
export type ToolLockPolicy = Pick<ClaudeOptions, 'tools' | 'strictMcpConfig' | 'jsonSchema'>

/**
 * `--json-schema` 를 주면 런타임이 이 툴을 **자동으로 추가**한다 — 모델이 결과
 * 객체를 내놓는 통로다. `--tools` 로 통제되지 않으므로 허용 목록에 넣어도 소용없고,
 * 넣지 않으면 락 검증이 오탐한다. 구조화 출력을 요청한 경우에만 허용한다.
 *
 * 부작용이 없는 툴이다: 파일·네트워크·프로세스에 접근하지 않는다.
 */
const STRUCTURED_OUTPUT_TOOL = 'StructuredOutput'

/** init 이벤트가 정책을 위반하는지 검사한다. 위반이 없으면 undefined. */
export function toolLockViolation(
  init: Extract<ProviderEvent, { type: 'init' }>,
  opts: ToolLockPolicy,
): ToolLockError | undefined {
  const allowed = new Set(opts.tools ?? [])
  if (opts.jsonSchema !== undefined) allowed.add(STRUCTURED_OUTPUT_TOOL)
  const unexpected = opts.tools === undefined ? [] : init.tools.filter((t) => !allowed.has(t))
  const servers = opts.strictMcpConfig === true ? init.mcpServers.map((s) => s.name) : []
  if (unexpected.length === 0 && servers.length === 0) return undefined
  const parts: string[] = ['툴 락이 깨졌다 — 리뷰를 중단한다.']
  if (unexpected.length > 0) {
    parts.push(`허용하지 않은 툴이 활성화됨: ${unexpected.join(', ')}`)
    parts.push(`허용 목록: ${[...allowed].join(', ') || '(없음)'}`)
  }
  if (servers.length > 0) {
    parts.push(`--strict-mcp-config 인데 MCP 서버가 떠 있음: ${servers.join(', ')}`)
  }
  return new ToolLockError(parts.join('\n'), unexpected, servers)
}

/** `claude` 를 실행하고 이벤트를 스트리밍한다. */
export function runClaude(prompt: string, opts: ClaudeOptions): RunHandle {
  // 종료가 시작된 뒤에 뜬 세션은 고아가 된다 — 리뷰 안의 줄에서 자리를 잡은
  // 검증 호출이 그렇게 뜰 수 있다.
  if (isShuttingDown())
    throw new ProviderError('데몬 종료 중이라 새 세션을 띄우지 않는다', '', null)
  const args = buildArgs(prompt, opts)
  const child: ChildProcess = spawn(opts.executable ?? 'claude', args, {
    cwd: opts.cwd,
    env: {
      ...process.env,
      // 페이저가 뜨면 무한 대기한다
      PAGER: 'cat',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    // 자기 프로세스 그룹의 리더로 만든다. claude 는 서브프로세스(툴 실행,
    // 서브에이전트)를 띄우므로 부모만 죽이면 자식이 stdout 파이프를 붙잡고
    // readline 이 EOF 를 받지 못해 취소가 영구 대기한다.
    detached: true,
  })
  // 부모가 죽어도 이 그룹은 살아남는다. 종료할 때 끊을 수 있게 적어 둔다.
  const untrack = trackChild(child.pid)
  child.once('exit', untrack)
  child.once('error', untrack)

  let stderr = ''
  child.stderr?.setEncoding('utf8')
  child.stderr?.on('data', (d: string) => {
    stderr += d
  })

  /**
   * `VERIQO_DEBUG_DIR` 이 설정되면 이 호출의 원시 stdout·stderr 를 남긴다.
   *
   * 프로바이더 문제는 "exit 1, stderr 없음" 처럼 단서가 없는 형태로 나타난다.
   * 그때 볼 것이 없으면 추측만 하게 된다 (ADR-0012 관측성).
   */
  const debugDir = process.env.VERIQO_DEBUG_DIR
  let debugLog: string[] | undefined
  if (debugDir !== undefined && debugDir !== '') {
    debugLog = [`$ ${opts.executable ?? 'claude'} ${args.map((a) => JSON.stringify(a)).join(' ')}`]
    const flush = (): void => {
      if (debugLog === undefined) return
      try {
        mkdirSync(debugDir, { recursive: true })
        const name = `claude-${Date.now()}-${child.pid ?? 'nopid'}.log`
        writeFileSync(join(debugDir, name), `${debugLog.join('\n')}\n`)
      } catch {
        // 디버그 기록 실패가 리뷰를 막아서는 안 된다
      }
    }
    child.stderr?.on('data', (d: string) => debugLog?.push(`[stderr] ${d.trimEnd()}`))
    child.on('exit', (code, signal) => {
      debugLog?.push(`[exit] code=${code} signal=${signal ?? 'none'}`)
      flush()
    })
  }

  /**
   * spawn 자체가 실패했을 때의 오류.
   *
   * `exitCode` 만 reject 하면 **`events` 소비자가 영구 대기한다** — stdout 은
   * 존재하지만 아무 데이터도 오지 않으므로 readline 이 끝나지 않는다.
   * 부하가 있으면 EAGAIN 으로 실제로 발생한다 (실측: 테스트가 4회 중 1회 멈췄다).
   * 그래서 오류를 기록하고 스트림을 닫아 `iterate()` 가 이 오류를 던지게 한다.
   */
  let spawnError: Error | undefined

  const exitCode = new Promise<number | null>((resolvePromise, reject) => {
    child.on('error', (e) => {
      const err = e as NodeJS.ErrnoException
      if (err.code === 'ENOENT') {
        // 사용자에게 무엇을 해야 하는지 알려준다. 대리 인증을 시도하지 않는다 (ADR-0001).
        spawnError = new ProviderError(
          [
            `\`${opts.executable ?? 'claude'}\` 를 찾을 수 없다.`,
            'Claude Code 를 설치하고 로그인하라: https://code.claude.com',
            'Veriqo 는 인증을 대신하지 않는다 — 이미 인증된 CLI 를 호출할 뿐이다.',
          ].join('\n'),
          stderr,
          null,
        )
      } else {
        spawnError = e
      }
      // 인터페이스와 스트림을 닫아 소비자가 멈추지 않게 한다.
      rl?.close()
      child.stdout?.destroy()
      child.stderr?.destroy()
      reject(spawnError)
    })
    // 'close' 는 모든 stdio 가 닫혀야 발생한다. 고아 자식이 파이프를 붙잡으면
    // 오지 않으므로 'exit' 를 쓴다.
    child.on('exit', (code) => resolvePromise(code))
  })

  let cancelled = false

  /** 프로세스 그룹 전체에 시그널을 보낸다. 실패하면 프로세스 하나만. */
  const signalGroup = (sig: NodeJS.Signals): void => {
    const pid = child.pid
    if (pid === undefined) return
    try {
      // detached: true 로 띄웠으므로 -pid 가 그룹을 가리킨다.
      process.kill(-pid, sig)
    } catch {
      // 그룹이 이미 사라졌거나 플랫폼이 지원하지 않으면 직접 보낸다.
      try {
        child.kill(sig)
      } catch {
        // 이미 죽었다
      }
    }
  }

  const cancel = async (): Promise<void> => {
    cancelled = true
    if (child.exitCode !== null || child.signalCode !== null) return
    const killAfter = opts.killAfterMs ?? 5000

    // SIGINT 가 턴을 종료시킨다. SIGTERM 은 미완료로 남긴다 (ADR-0010).
    signalGroup('SIGINT')
    // 정리할 시간을 준 뒤에도 살아 있으면 그룹을 강제 종료한다.
    const killTimer = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) signalGroup('SIGKILL')
    }, killAfter)

    // **무한 대기하지 않는다.** SIGKILL 후에도 exit 이 오지 않으면 포기하고
    // 돌아온다 — 취소가 영구 대기하면 대시보드 취소 버튼이 먹통이 된다.
    // (실측: 부하가 있는 테스트 환경에서 이 대기가 끝나지 않는 경우가 있었다.)
    let deadline: NodeJS.Timeout | undefined
    const giveUp = new Promise<void>((resolve) => {
      deadline = setTimeout(resolve, killAfter * 2 + 1000)
      // 이 타이머가 프로세스 종료를 막지 않게 한다.
      deadline.unref?.()
    })
    try {
      // 프로세스가 error 로 끝났어도 취소는 성공으로 본다 — 이미 죽은 것이다.
      await Promise.race([exitCode.then(undefined, () => undefined), giveUp])
    } finally {
      clearTimeout(killTimer)
      if (deadline !== undefined) clearTimeout(deadline)
      // 인터페이스를 먼저 닫는다 — 스트림 destroy 만으로는 이터레이터가 끝나지
      // 않는 경우가 있다 (실측).
      rl?.close()
      // 고아 자식이 파이프를 잡고 있어도 남은 읽기가 끝나게 스트림도 닫는다.
      child.stdout?.destroy()
      child.stderr?.destroy()
    }
  }

  /**
   * readline 인터페이스. `cancel()` 이 **직접 닫을 수 있어야** 한다.
   *
   * 스트림만 `destroy()` 하면 이터레이터가 끝나지 않는 경우가 있다 — 실측으로
   * `await reading` 이 영구 대기하는 것을 확인했다 (4회 중 1회). 인터페이스를
   * 닫아야 `for await` 가 확실히 끝난다.
   */
  let rl: ReturnType<typeof createInterface> | undefined

  async function* iterate(): AsyncIterableIterator<ProviderEvent> {
    if (child.stdout === null) return
    rl = createInterface({ input: child.stdout, crlfDelay: Number.POSITIVE_INFINITY })
    for await (const line of rl) {
      debugLog?.push(line)
      const ev = parseEventLine(line)
      if (ev === undefined) {
        // 파싱 불가한 줄은 무시하지만 디버그 로그에는 남아 있다.
        continue
      }
      if (ev.type === 'init') {
        // 첫 이벤트에서 정책을 검증한다. 모델이 아직 아무것도 하지 않은 시점이다.
        const violation = toolLockViolation(ev, opts)
        if (violation !== undefined) {
          await cancel()
          throw violation
        }
      }
      yield ev
    }
    // spawn 이 실패했으면 그 오류를 올린다. `exitCode` 만 reject 하면 이 경로의
    // 소비자가 아무 것도 받지 못한 채 끝난다.
    if (spawnError !== undefined) throw spawnError

    // **취소되면 exitCode 를 기다리지 않는다.** 취소가 이미 정리를 했고, 고아
    // 자식이 남아 exit 이 오지 않으면 여기서 영구 대기한다 — cancel() 을 유한하게
    // 만들어도 이 경로가 남아 있으면 소비자가 멈춘다 (실측).
    if (cancelled) return

    const code = await exitCode
    // 그 외 비정상 종료는 오류다.
    if (code !== 0 && code !== null) {
      throw new ProviderError(
        `claude 가 비정상 종료했다 (exit ${code}): ${stderr.trim() || '(stderr 없음)'}`,
        stderr,
        code,
      )
    }
  }

  return { events: iterate(), cancel, exitCode }
}

/**
 * 리뷰용 기본 옵션 — 읽기 전용 하드 락 (ADR-0010).
 *
 * `allowedTools` 만으로는 부족하다: 그것은 승인만 면제하고 집합을 닫지 않는다.
 * 실측 결과 `--allowedTools Read,Grep,Glob` 만 준 세션에 Task·Workflow·CronCreate·
 * SendMessage·RemoteTrigger·Skill·ReadMcpResourceTool 이 그대로 남아 있었다 —
 * 외부 전송과 영속 스케줄이 가능한 상태였다. 네 겹으로 막는다.
 */
/**
 * 리뷰 세션에서 **정의 자체를 제거하는** 툴 (ADR-0010).
 *
 * bare 이름 deny 는 요청에서 툴 정의를 빼므로 모델이 보지도 못한다.
 * `--tools` 가 조용히 무시되는 경우를 대비한 중복 방어다.
 */
export const REVIEW_DISALLOWED: readonly string[] = [
  // 쓰기·실행
  'Write',
  'Edit',
  'NotebookEdit',
  'Bash',
  // 외부 네트워크
  'WebFetch',
  'WebSearch',
  'mcp__*',
  'ListMcpResourcesTool',
  'ReadMcpResourceTool',
  'ReadMcpResourceDirTool',
  // 외부로 나가는 채널 — 프롬프트 인젝션 유출 경로
  'SendMessage',
  'RemoteTrigger',
  'PushNotification',
  // 영속 스케줄 — 리뷰가 끝난 뒤에도 남는다
  'CronCreate',
  'CronDelete',
  'CronList',
  'ScheduleWakeup',
  'Monitor',
  // 간접 실행 — 하위 에이전트는 별도 정책을 가질 수 있다
  'Task',
  'Workflow',
  'Skill',
  // 리포·설정 상태 변경
  'EnterWorktree',
  'ExitWorktree',
  'DesignSync',
]

export const REVIEW_TOOL_POLICY = {
  // 1. 내장 툴 집합을 닫는다. 이 목록 밖은 모델에게 존재하지 않는다.
  tools: ['Read', 'Grep', 'Glob'],
  // 2. 그 셋은 승인 없이 쓴다.
  allowedTools: ['Read', 'Grep', 'Glob'],
  // 3. --tools 가 조용히 무시되는 경우를 대비한 중복 방어. bare 이름 deny 는
  //    툴 정의를 요청에서 제거한다 — 모델이 보지도 못한다.
  //    `mcp__*` 는 ReadMcpResourceTool 류를 잡지 못한다 (bare 이름이다).
  disallowedTools: REVIEW_DISALLOWED,
  strictMcpConfig: true,
  // 4. 리뷰 대상 리포의 훅·스킬·플러그인이 실행되지 않게 한다.
  safeMode: true,
  // 코드 실행 툴 제거 + 파일 접근을 작업 디렉터리로 제한 + bypassPermissions 거부.
  restricted: true,
  // 프롬프트가 필요한 모든 호출을 거부한다. canUseTool 부재에 의존하지 않는다.
  permissionMode: 'dontAsk',
} as const satisfies Pick<
  ClaudeOptions,
  | 'tools'
  | 'allowedTools'
  | 'disallowedTools'
  | 'strictMcpConfig'
  | 'safeMode'
  | 'restricted'
  | 'permissionMode'
>

/**
 * `allow_build` 커스텀 체크용 정책 (ADR-0017).
 *
 * **리뷰 정책에 `Bash` 하나만 더한다.** 쓰기 툴은 여전히 없다 — 빌드·테스트를
 * 돌리는 것과 리포를 고치는 것은 다른 권한이다.
 *
 * **기본값이 아니다.** CodeRabbit 은 테스트 실행을 막고 우리도 막는 것이
 * 패리티다. 이것은 사용자가 체크마다 명시적으로 켜는 탈출구이고, 호출자가
 * **신뢰 목록을 확인한 뒤에만** 써야 한다 (ADR-0010).
 *
 * `safeMode`·`restricted`·`strictMcpConfig`·`dontAsk` 는 그대로다.
 * `bypassPermissions` 는 어떤 경로에서도 쓰지 않는다.
 */
export const BUILD_CHECK_TOOL_POLICY = {
  ...REVIEW_TOOL_POLICY,
  tools: ['Read', 'Grep', 'Glob', 'Bash'],
  allowedTools: ['Read', 'Grep', 'Glob', 'Bash'],
  // `Bash` 만 deny 에서 뺀다. 쓰기·네트워크·간접 실행 금지는 그대로다.
  disallowedTools: REVIEW_DISALLOWED.filter((t) => t !== 'Bash'),
} as const satisfies Pick<
  ClaudeOptions,
  | 'tools'
  | 'allowedTools'
  | 'disallowedTools'
  | 'strictMcpConfig'
  | 'safeMode'
  | 'restricted'
  | 'permissionMode'
>

/** 결과 이벤트만 추출한다. 진행 이벤트는 버린다. */
export async function collectResult(
  handle: Pick<RunHandle, 'events'>,
): Promise<Extract<ProviderEvent, { type: 'result' }> | undefined> {
  let result: Extract<ProviderEvent, { type: 'result' }> | undefined
  for await (const ev of handle.events) {
    if (ev.type === 'result') result = ev
  }
  return result
}
