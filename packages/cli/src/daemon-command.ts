import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { baseUrl, configDir, type DaemonInfo, discoverDaemon, startDaemon } from '@veriqo/daemon'
import { orgWatchCommand } from './org-watch-command.js'
import type { CommandIo } from './review-command.js'

/**
 * `veriqo daemon` + CLI 위임 (ADR-0012).
 *
 * **사용자에게 데몬 존재 여부가 보이지 않아야 한다.** 떠 있으면 HTTP 로 위임하고
 * 진행률을 터미널에 렌더한다. 없으면 인프로세스로 단발 실행한다.
 */

export type DaemonFlags = {
  port?: number
  host?: string
  /**
   * 정적 자산 디렉터리 (대시보드 빌드 결과).
   * 주지 않으면 번들된 대시보드를 찾는다 — 플래그를 기억해야 하는 UI 는
   * 없는 UI 와 같다.
   */
  staticDir?: string
  /** 터널로 공개할 주소. 주면 비밀번호가 필요하다 */
  publicUrl?: string
  /** 비밀번호 파일 경로. 기본은 데이터 디렉터리의 `dashboard-password` */
  passwordFile?: string
}

/** 비밀번호 파일의 기본 위치 */
export function defaultPasswordFile(): string {
  return join(configDir(), 'dashboard-password')
}

/**
 * 공개 접속 비밀번호를 읽는다. 환경변수가 파일보다 세다.
 *
 * **남이 읽을 수 있는 파일은 거부한다** — 데몬 토큰을 0600 으로 쓰면서
 * 비밀번호를 644 로 두면 앞문만 잠그는 꼴이다.
 */
export async function resolvePassword(flags: DaemonFlags): Promise<string | undefined> {
  const env = process.env.VERIQO_DASHBOARD_PASSWORD
  if (env !== undefined && env !== '') return env
  const path = flags.passwordFile ?? defaultPasswordFile()
  let st: Awaited<ReturnType<typeof stat>>
  try {
    st = await stat(path)
  } catch {
    // 파일이 없으면 없는 것이다. 공개하지 않을 때는 정상이므로 여기서 죽이지 않는다.
    return undefined
  }
  if ((st.mode & 0o077) !== 0) {
    throw new Error(`비밀번호 파일이 남에게 읽힌다: ${path}\nchmod 600 ${path} 를 걸어라.`)
  }
  const raw = await readFile(path, 'utf8')
  // 끝의 줄바꿈만 뗀다. 비밀번호 안의 공백은 사용자가 고른 것이다.
  const pw = raw.replace(/\r?\n$/, '')
  return pw === '' ? undefined : pw
}

export async function daemonCommand(flags: DaemonFlags, io: CommandIo): Promise<number> {
  const existing = await discoverDaemon()
  if (existing !== undefined) {
    io.stdout(`데몬이 이미 떠 있다: ${baseUrl(existing)} (pid ${existing.pid})`)
    return 0
  }

  const password = flags.publicUrl === undefined ? undefined : await resolvePassword(flags)

  const handle = await startDaemon({
    ...(flags.port !== undefined ? { port: flags.port } : {}),
    ...(flags.host !== undefined ? { host: flags.host } : {}),
    ...(flags.staticDir !== undefined ? { staticDir: flags.staticDir } : {}),
    ...(flags.publicUrl !== undefined ? { publicUrl: flags.publicUrl } : {}),
    ...(password !== undefined ? { password } : {}),
    // **데몬이 감시를 소유한다.** 별도 터미널 프로세스를 띄우지 않아도
    // 대시보드에서 켠 조직이 돌아간다 (ADR-0012).
    poll: async (org, cfg) => {
      await orgWatchCommand(
        {
          org,
          once: true,
          maxPerCycle: cfg.maxPerCycle,
          ...(cfg.commands ? {} : { noCommands: true }),
        },
        io,
      )
    },
    onLog: (l) => io.stderr(l),
  })
  io.stdout(`${baseUrl(handle.info)} 에서 대기 중 — Ctrl+C 로 종료`)
  io.stdout('브라우저에서 위 주소를 열면 대시보드가 뜬다.')
  if (flags.publicUrl !== undefined) {
    io.stdout(`공개 주소: ${flags.publicUrl} (비밀번호를 물어본다)`)
  }
  io.stdout('조직 감시는 대시보드에서 켠다 — 별도 프로세스를 띄우지 않아도 된다.')

  // 종료 신호에 기록을 지운다. 안 지우면 CLI 가 죽은 데몬에 붙으려 한다.
  const stop = (): void => {
    void handle.close().then(() => process.exit(0))
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)

  // 서버가 이벤트 루프를 잡고 있으므로 여기서 끝내지 않는다.
  await new Promise<void>(() => {})
  return 0
}

export type DelegateResult =
  | { delegated: true; body: unknown }
  | { delegated: false; reason: string }

/**
 * 떠 있는 데몬에 리뷰를 위임한다.
 *
 * 실패하면 **조용히 인프로세스로 떨어진다** — 데몬이 있는지 없는지가 사용자
 * 경험을 바꾸면 안 된다. 다만 왜 위임하지 않았는지는 이유로 돌려준다.
 */
export async function delegateReview(
  body: Record<string, unknown> & { cwd: string },
  onProgress?: (line: string) => void,
): Promise<DelegateResult> {
  const info = await discoverDaemon()
  if (info === undefined) return { delegated: false, reason: '데몬이 떠 있지 않다' }

  // 진행률을 먼저 붙인다 — 리뷰 요청보다 늦게 붙으면 앞부분을 놓친다.
  const events = onProgress === undefined ? undefined : subscribe(info, onProgress)
  try {
    const res = await fetch(`${baseUrl(info)}/api/review`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Veriqo-Token': info.token,
      },
      body: JSON.stringify(body),
    })
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      return { delegated: false, reason: `데몬이 ${res.status} 를 돌려줬다: ${text.slice(0, 200)}` }
    }
    return { delegated: true, body: await res.json() }
  } catch (e) {
    return {
      delegated: false,
      reason: `데몬에 붙지 못했다: ${e instanceof Error ? e.message : String(e)}`,
    }
  } finally {
    events?.abort()
  }
}

/** SSE 진행률을 터미널로 흘린다 */
function subscribe(info: DaemonInfo, onProgress: (line: string) => void): AbortController {
  const controller = new AbortController()
  void (async () => {
    try {
      const res = await fetch(`${baseUrl(info)}/api/events`, { signal: controller.signal })
      const reader = res.body?.getReader()
      if (reader === undefined) return
      const decoder = new TextDecoder()
      let buffer = ''
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        // SSE 는 빈 줄로 이벤트를 구분한다.
        const chunks = buffer.split('\n\n')
        buffer = chunks.pop() ?? ''
        for (const chunk of chunks) {
          const data = chunk
            .split('\n')
            .find((l) => l.startsWith('data: '))
            ?.slice(6)
          if (data === undefined) continue
          try {
            onProgress(formatEvent(JSON.parse(data)))
          } catch {
            // 깨진 이벤트는 무시한다 — 진행률 표시가 리뷰를 막으면 안 된다.
          }
        }
      }
    } catch {
      // 중단·연결 끊김은 정상이다.
    }
  })()
  return controller
}

function formatEvent(payload: unknown): string {
  const e = payload as Record<string, unknown>
  const kind = typeof e.kind === 'string' ? e.kind : ''
  if (kind === 'dimension_done')
    return `${String(e.dimension)} 완료 — finding ${String(e.findings)}개`
  if (kind === 'dimension_start') return `${String(e.dimension)} 시작`
  if (kind === 'verify_done') return `검증 ${String(e.verdict)}`
  if (kind === 'gated') return `게이트: ${String(e.posted)}개 게시, ${String(e.held)}개 보류`
  if (kind === 'skipped') return `건너뜀: ${String(e.reason)}`
  if (typeof e.message === 'string') return e.message
  return kind === '' ? JSON.stringify(payload).slice(0, 120) : kind
}
