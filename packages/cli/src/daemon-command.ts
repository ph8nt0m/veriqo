import { readFile, stat } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { join } from 'node:path'
import {
  appCredentialsFrom,
  applyCredentials,
  beginShutdown,
  defaultWorkspaceRoot,
  interruptAllChildren,
  loadCredentialsFile,
  providerFromEnv,
  waitForChildren,
} from '@veriqo/core'
import { baseUrl, configDir, type DaemonInfo, discoverDaemon, startDaemon } from '@veriqo/daemon'
import { closeDb, dataDir, openDb } from '@veriqo/store'
import { orgWatchCommand } from './org-watch-command.js'
import type { CommandIo } from './review-command.js'
import { generateDeferredStack } from './stack-service.js'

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

/**
 * 데몬 로그의 모든 줄에 시각을 붙인다.
 *
 * **없으면 아무것도 추적할 수 없다.** 로그에 시각이 없어서 "푸시부터 리뷰까지 얼마나
 * 걸리나"를 로그로 답할 수 없었고, DB 의 리뷰 행 시각만 보다가 자리 대기와 푸시 뭉침
 * 게이팅이 빠진 숫자로 "병목이 없다"고 잘못 판단했다 (2026-09-21).
 *
 * 터미널에서 직접 돌리는 명령은 감싸지 않는다 — 사람이 보는 출력은 짧을수록 좋다.
 */
export function withTimestamps(io: CommandIo): CommandIo {
  const stamp = (): string => {
    const d = new Date()
    const p = (n: number): string => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
  }
  // 여러 줄짜리 메시지도 줄마다 붙인다 — 한 줄만 붙으면 정렬이 깨진다.
  const prefix = (s: string): string =>
    s
      .split('\n')
      .map((line) => `${stamp()} ${line}`)
      .join('\n')
  return { stdout: (s) => io.stdout(prefix(s)), stderr: (s) => io.stderr(prefix(s)) }
}

export async function daemonCommand(flags: DaemonFlags, rawIo: CommandIo): Promise<number> {
  // 데몬 로그는 파일로 간다. 모든 줄에 시각을 붙인다 — 없으면 아무것도 추적할 수 없다.
  const io = withTimestamps(rawIo)
  const existing = await discoverDaemon()
  if (existing !== undefined) {
    io.stdout(`데몬이 이미 떠 있다: ${baseUrl(existing)} (pid ${existing.pid})`)
    return 0
  }

  const password = flags.publicUrl === undefined ? undefined : await resolvePassword(flags)

  /**
   * 자격증명 파일을 env 에 채운다 — **env 가 이긴다.**
   *
   * 예전에는 env 뿐이어서, 데몬을 띄울 때 빼먹으면 웹훅이 올바른 서명까지
   * 막고(실제로 겪었다) App 자격증명은 **조용히 사용자 토큰으로 떨어졌다.**
   * 둘째가 특히 나쁘다 — 리뷰가 봇이 아니라 사람 명의로 올라가는데 아무
   * 표시가 없다.
   */
  try {
    applyCredentials(process.env, loadCredentialsFile())
  } catch (e) {
    // **깨진 설정으로 돌지 않는다.** 여기서 계속 가면 사용자 명의로 리뷰가 올라간다.
    io.stderr(e instanceof Error ? e.message : String(e))
    return 1
  }

  /**
   * 웹훅 시크릿.
   *
   * **없으면 웹훅 경로가 전부 거절한다.** 폴링은 계속 돌므로 기능이 죽지는
   * 않는다 — 반응이 느려질 뿐이다 (ADR-0002 의 캐치업 루프).
   */
  const webhookSecret = process.env.VERIQO_WEBHOOK_SECRET?.trim() || undefined

  const handle = await startDaemon({
    ...(flags.port !== undefined ? { port: flags.port } : {}),
    ...(flags.host !== undefined ? { host: flags.host } : {}),
    ...(flags.staticDir !== undefined ? { staticDir: flags.staticDir } : {}),
    ...(flags.publicUrl !== undefined ? { publicUrl: flags.publicUrl } : {}),
    ...(password !== undefined ? { password } : {}),
    // 대시보드가 연 Change Stack 을 그때 만든다 — PR 마다 미리 만들지 않는다.
    generateStack: async (snapshotId) => {
      const db = openDb()
      try {
        await generateDeferredStack(
          db,
          snapshotId,
          { workspace: defaultWorkspaceRoot(dataDir()) },
          (l) => io.stderr(`레이어: ${l}`),
        )
      } finally {
        closeDb(db)
      }
    },
    // **데몬이 감시를 소유한다.** 별도 터미널 프로세스를 띄우지 않아도
    // 대시보드에서 켠 조직이 돌아간다 (ADR-0012).
    poll: async (org, cfg) => {
      await orgWatchCommand(
        {
          org,
          once: true,
          maxPerCycle: cfg.maxPerCycle,
          ...(cfg.commands ? {} : { noCommands: true }),
          ...(cfg.failOn !== undefined ? { failOn: cfg.failOn } : {}),
        },
        io,
      )
    },
    ...(webhookSecret !== undefined ? { webhookSecret } : {}),
    /**
     * 웹훅이 만든 할 일을 실행한다 (ADR-0002).
     *
     * **폴링과 같은 코드를 부른다.** 웹훅 전용 경로를 따로 만들면 두 경로가
     * 갈라지고, 갈라진 쪽은 덜 쓰이므로 덜 고쳐진다.
     */
    onWebhook: async (action, cfg) => {
      if (action.kind === 'ignore') return
      /**
       * **웹훅은 그 리포의 폴링을 즉시 한 번 돌린다.**
       *
       * 웹훅 전용 리뷰 경로를 따로 만들지 않는다. 클론 준비·게이팅·이미
       * 리뷰한 head 건너뛰기·명령 처리·머지 큐가 전부 이 함수에 있고, 경로를
       * 둘로 나누면 덜 쓰이는 쪽이 덜 고쳐진다.
       *
       * 그래서 웹훅이 바꾸는 것은 **언제 도느냐**뿐이다 — 120초를 기다리지
       * 않고 지금 돈다.
       */
      await orgWatchCommand(
        {
          org: action.owner,
          once: true,
          onlyRepos: [action.repo],
          // 웹훅은 PR 하나를 가리킨다. 같은 리포의 다른 PR 까지 한꺼번에
          // 돌리면 한 번의 푸시가 여러 리뷰를 유발한다.
          maxPerCycle: 1,
          // **그 한 자리는 웹훅이 가리킨 PR 이 받는다.** 안 적으면 같은 리포의
          // 다른 PR 이 가져가고, 방금 푸시한 PR 은 다음 폴링까지 밀린다.
          ...(action.kind === 'merge-queue' ? {} : { preferPr: action.number }),
          // 폴링과 **같은 게이트**를 건다.
          ...(cfg.commands ? {} : { noCommands: true }),
          ...(cfg.failOn !== undefined ? { failOn: cfg.failOn } : {}),
        },
        io,
      )
    },
    onLog: (l) => io.stderr(l),
  })
  io.stdout(`${baseUrl(handle.info)} 에서 대기 중 — Ctrl+C 로 종료`)
  io.stdout(
    webhookSecret === undefined
      ? '웹훅: 꺼짐 — `VERIQO_WEBHOOK_SECRET` 이 없다 (폴링만 돈다)'
      : `웹훅: ${flags.publicUrl ?? baseUrl(handle.info)}/api/webhook/github`,
  )
  /**
   * **누구 명의로 리뷰가 올라가는지 시작할 때 말한다.**
   *
   * App 자격증명이 없으면 사용자 토큰으로 떨어지는데, 그것이 조용하면
   * 동료가 봇의 지적을 사람이 쓴 것으로 읽는다. 기본값이 무엇인지가 아니라
   * **지금 이 프로세스가 무엇을 쓸 것인지**를 적는다.
   */
  /**
   * **리뷰 대상 코드가 어디로 가는지 시작할 때 말한다.**
   *
   * 기본은 로컬 `claude` 이고 코드는 Anthropic 에만 간다. `openrouter` 를
   * 고르면 OpenRouter 를 거쳐 모델 제공자에게 가고, 무료 티어는 프롬프트가
   * 로깅되고 학습에 쓰인다. 그것이 조용하면 안 된다.
   */
  try {
    const choice = providerFromEnv(process.env)
    io.stdout(
      choice.kind === 'openrouter'
        ? `리뷰 모델: OpenRouter ${choice.model} — 리뷰 대상 코드가 외부로 나간다`
        : choice.kind === 'devin'
          ? `리뷰 모델: Devin CLI ${choice.model}${
              choice.lightModel !== undefined ? ` (워크스루·체크 ${choice.lightModel})` : ''
            } — 리뷰 대상 코드가 Cognition 으로 나간다 · 셸(exec) 허용`
          : '리뷰 모델: 로컬 claude CLI',
    )
  } catch (e) {
    // 설정이 반만 돼 있으면 **돌지 않는다.** 조용히 claude 로 떨어지면
    // 사용자는 OpenRouter 로 도는 줄 안다.
    io.stderr(e instanceof Error ? e.message : String(e))
    return 1
  }

  const appCreds = appCredentialsFrom(process.env)
  io.stdout(
    appCreds === undefined
      ? '리뷰 명의: 내 GitHub 계정 — GitHub App 자격증명이 없다'
      : `리뷰 명의: GitHub App (app ${appCreds.appId}, ${
          appCreds.installationId === undefined
            ? '설치는 조직마다 찾는다'
            : `installation ${appCreds.installationId} 고정`
        })`,
  )
  io.stdout('브라우저에서 위 주소를 열면 대시보드가 뜬다.')
  if (flags.publicUrl !== undefined) {
    io.stdout(`공개 주소: ${flags.publicUrl} (비밀번호를 물어본다)`)
  }
  io.stdout('조직 감시는 대시보드에서 켠다 — 별도 프로세스를 띄우지 않아도 된다.')

  /**
   * 종료 신호에 **모델 세션부터 끊고** 기록을 지운다.
   *
   * 세션은 자기 프로세스 그룹으로 떠서 데몬이 죽어도 살아남는다. 실측으로
   * 재시작 뒤 Devin 세션 4개가 ppid 1 로 남아 클론 안에서 계속 돌았고, 그
   * 리뷰 행이 `running` 으로 남아 재리뷰를 막았다.
   *
   * 끊긴 리뷰가 스스로 `cancelled` 를 기록할 시간을 준 뒤에 DB 를 닫는다.
   * 안 지우면 CLI 가 죽은 데몬에 붙으려 한다.
   */
  const stop = (): void => {
    beginShutdown()
    const sent = interruptAllChildren()
    if (sent > 0) io.stderr(`종료: 모델 세션 ${sent}개에 SIGINT — 정리를 기다린다`)
    void waitForChildren(10_000)
      // 세션이 끝난 뒤 리뷰가 취소를 기록하는 데 쓰는 짧은 여유
      .then(() => new Promise((r) => setTimeout(r, sent > 0 ? 1500 : 0)))
      .then(() => handle.close())
      .then(() => process.exit(0))
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)

  /**
   * **리뷰 하나의 사고로 데몬이 죽지 않게 한다.**
   *
   * 오늘 diff 의 널 바이트 하나가 `spawn` 을 던지게 했고, 그 거부가 핸들러
   * 없이 떠 있어서 Node 가 프로세스를 죽였다. 리뷰 4건이 `running` 으로
   * 고아가 됐고, 데몬이 멈춘 동안 웹훅도 받지 못했다.
   *
   * 게이트를 켠 뒤로 데몬의 죽음은 **조직 전체 머지 중단**이다. 리뷰 한 건의
   * 실패가 그런 결과로 번지면 안 된다.
   *
   * ## 삼키는 것이 아니다
   *
   * 원인은 각자의 자리에서 고친다 — 이건 마지막 그물이다. 그래서 **크게
   * 남긴다.** 조용히 넘기면 이 그물이 버그를 가리는 장치가 된다.
   *
   * `uncaughtException` 은 잡지 않는다. 동기 예외는 상태가 깨졌다는 뜻이라
   * 계속 도는 것이 더 위험하다 — 거부와 달리 "그 작업만 실패"가 아니다.
   */
  process.on('unhandledRejection', (reason: unknown) => {
    const text = reason instanceof Error ? (reason.stack ?? reason.message) : String(reason)
    io.stderr(`처리되지 않은 거부 — 데몬은 계속 돈다. 이 스택은 버그다:\n${text}`)
  })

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
    const res = await postAndWait(`${baseUrl(info)}/api/review`, info.token, body)
    if (res.status < 200 || res.status >= 300) {
      return {
        delegated: false,
        reason: `데몬이 ${res.status} 를 돌려줬다: ${res.text.slice(0, 200)}`,
      }
    }
    return { delegated: true, body: JSON.parse(res.text) as unknown }
  } catch (e) {
    return {
      delegated: false,
      reason: `데몬에 붙지 못했다: ${e instanceof Error ? e.message : String(e)}`,
    }
  } finally {
    events?.abort()
  }
}

/**
 * 요청을 보내고 **리뷰가 끝날 때까지** 응답을 기다린다.
 *
 * `/api/review` 는 리뷰가 끝나야 응답한다. 전역 `fetch` 는 응답 헤더를
 * **5분(300초)** 만 기다리는 기본값이 있어서, 그보다 긴 리뷰는 위임이 실패로
 * 끝났다. 그러면 CLI 가 인프로세스로 떨어져 데몬이 이미 돌리는 같은 리뷰와
 * 부딪쳤다 ("같은 리뷰가 이미 실행 중이다"). Devin 리뷰는 수십 분이 걸린다.
 *
 * `node:http` 는 기본 시간 제한이 없다.
 */
export function postAndWait(
  url: string,
  token: string,
  body: unknown,
): Promise<{ status: number; text: string }> {
  const payload = JSON.stringify(body)
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      url,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          'X-Veriqo-Token': token,
        },
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') }),
        )
        res.on('error', reject)
      },
    )
    req.on('error', reject)
    req.end(payload)
  })
}

/** 떠 있는 데몬에 요청한다. 데몬이 없으면 undefined */
async function callDaemon(
  method: 'GET' | 'POST',
  path: string,
): Promise<{ status: number; body: unknown } | undefined> {
  const info = await discoverDaemon()
  if (info === undefined) return undefined
  if (method === 'POST') {
    const res = await postAndWait(`${baseUrl(info)}${path}`, info.token, {})
    return { status: res.status, body: res.text === '' ? {} : (JSON.parse(res.text) as unknown) }
  }
  const res = await fetch(`${baseUrl(info)}${path}`)
  return { status: res.status, body: (await res.json()) as unknown }
}

type StatusBody = {
  pid: number
  draining: boolean
  reviews: Array<{ id: number; repoId: string; elapsedSeconds: number }>
  devin: { inFlight: number; queued: number; limit?: number }
  watching: string[]
}

const minutes = (s: number): string => (s < 60 ? `${s}초` : `${Math.floor(s / 60)}분`)
const shortRepo = (repoId: string): string => repoId.split('/').slice(-1)[0] ?? repoId

/** `veriqo status` — 도는 리뷰, Devin 자리, 재시작 대기 여부 */
export async function statusCommand(io: CommandIo): Promise<number> {
  const res = await callDaemon('GET', '/api/status')
  if (res === undefined) {
    io.stderr('데몬이 떠 있지 않다')
    return 1
  }
  const b = res.body as StatusBody
  io.stdout(
    `데몬 pid ${b.pid}${b.draining ? ' · 재시작 대기 중 (도는 리뷰가 끝나면 내려간다)' : ''}`,
  )
  io.stdout(b.reviews.length === 0 ? '도는 리뷰 없음' : `도는 리뷰 ${b.reviews.length}개`)
  for (const r of b.reviews) {
    io.stdout(`  #${r.id}  ${shortRepo(r.repoId)} — ${minutes(r.elapsedSeconds)}째`)
  }
  io.stdout(
    `Devin 세션 ${b.devin.inFlight}/${b.devin.limit ?? '?'}개 사용 중 · 줄 선 호출 ${b.devin.queued}개`,
  )
  if (b.watching.length > 0) io.stdout(`지금 회차를 도는 조직: ${b.watching.join(', ')}`)
  return 0
}

/** `veriqo cancel <리뷰 번호>` — 그 리뷰만 멈춘다 */
export async function cancelCommand(target: string | undefined, io: CommandIo): Promise<number> {
  const id = Number(target)
  if (target === undefined || !Number.isInteger(id)) {
    io.stderr('취소할 리뷰 번호를 주라 — `veriqo status` 가 보여 준다')
    return 2
  }
  const res = await callDaemon('POST', `/api/reviews/${id}/cancel`)
  if (res === undefined) {
    io.stderr('데몬이 떠 있지 않다')
    return 1
  }
  if (res.status !== 200) {
    io.stderr((res.body as { error?: string }).error ?? `취소하지 못했다 (${res.status})`)
    return 1
  }
  io.stdout(`리뷰 #${id} 를 취소했다 — PR 에는 통과와 함께 "취소됐다"가 남는다`)
  return 0
}

/** `veriqo daemon reload` — 도는 리뷰가 끝나면 새 코드로 다시 뜬다 */
export async function reloadCommand(io: CommandIo): Promise<number> {
  const res = await callDaemon('POST', '/api/drain')
  if (res === undefined) {
    io.stderr('데몬이 떠 있지 않다')
    return 1
  }
  const waiting = (res.body as { waiting?: Array<{ id: number; repoId: string }> }).waiting ?? []
  if (waiting.length === 0) {
    io.stdout('도는 리뷰가 없다 — 곧 새 코드로 다시 뜬다')
  } else {
    io.stdout(`새 리뷰를 받지 않는다. 도는 리뷰 ${waiting.length}개가 끝나면 새 코드로 다시 뜬다:`)
    for (const r of waiting) io.stdout(`  #${r.id}  ${shortRepo(r.repoId)}`)
  }
  io.stdout('launchd 로 띄운 데몬만 스스로 다시 뜬다. 직접 띄웠으면 끝난 뒤 다시 띄우라.')
  return 0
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
  if (kind === 'dimension_reused') return `${String(e.dimension)} 이어 돌리기`
  if (kind === 'verify_done') return `검증 ${String(e.verdict)}`
  if (kind === 'gated') return `게이트: ${String(e.posted)}개 게시, ${String(e.held)}개 보류`
  if (kind === 'skipped') return `건너뜀: ${String(e.reason)}`
  if (typeof e.message === 'string') return e.message
  return kind === '' ? JSON.stringify(payload).slice(0, 120) : kind
}
