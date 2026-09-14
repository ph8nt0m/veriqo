import { randomBytes } from 'node:crypto'
import { serve } from '@hono/node-server'
import { loadConfig } from '@veriqo/config'
import {
  applyFilter,
  mergeReadiness,
  type ProgressEvent,
  type ReviewRequest,
  type RunStatus,
  repoIdentity,
  repoRoot,
  runReview,
  severityBuckets,
  triage,
  type ViewFilter,
} from '@veriqo/core'
import { activeFindings, closeDb, findReviewById, openDb, recentReviews } from '@veriqo/store'
import { Hono } from 'hono'
import {
  clearDaemonInfo,
  type DaemonInfo,
  DEFAULT_PORT,
  findFreePort,
  HOST,
  writeDaemonInfo,
} from './discovery.js'
import { rowToFindingView } from './views.js'

/**
 * 데몬 (ADR-0012).
 *
 * 단일 Node 프로세스가 REST + SSE + 정적 자산을 모두 제공한다.
 * **`127.0.0.1` 에만 바인딩한다.** 인증은 없고 `Origin` 검증 + CSRF 토큰으로
 * 로컬 브라우저 공격만 막는다 — 로컬 단일 사용자 전제에서 로그인은 순수 마찰이다.
 *
 * `--host` 로 바인딩을 넓히는 것은 **인증 설정 없이는 거부한다.** 그 문이
 * 팀 서버 모드로 가는 입구이고, 실수로 열리면 리뷰 데이터가 노출된다.
 */

export type ServerOptions = {
  port?: number
  /** localhost 밖으로 열려면 인증이 필요하다. v1 은 인증이 없으므로 거부한다 */
  host?: string
  /** 정적 자산 디렉터리. 없으면 API 만 제공한다 */
  staticDir?: string
  version?: string
  onLog?: (line: string) => void
}

export class DaemonError extends Error {}

/**
 * `/api/review` 본문. `ReviewRequest` 에서 **직렬화 가능한 것만** 담는다.
 *
 * CLI 가 가진 플래그를 전부 넘길 수 있어야 한다 — 일부만 받으면 데몬이 떠 있을
 * 때와 없을 때 동작이 달라진다.
 */
export type ReviewRequestBody = {
  cwd?: string
  scope?: ReviewRequest['scope']
  dimensions?: ReviewRequest['dimensions']
  force?: boolean
  verify?: boolean
  staticAnalysis?: boolean
  noSkipRules?: boolean
  model?: string
  effort?: ReviewRequest['effort']
  concurrency?: number
  gate?: ReviewRequest['gate']
}

/** 진행 중 리뷰의 SSE 구독자 */
type Subscriber = (event: string, data: unknown) => void

export type DaemonHandle = {
  info: DaemonInfo
  close: () => Promise<void>
}

/**
 * 쓰기 요청에 CSRF 토큰과 Origin 을 요구한다.
 *
 * 브라우저는 `localhost` 로 요청을 보낼 수 있으므로, 인증이 없어도 **남의
 * 페이지가 내 데몬을 조작하는 것**은 막아야 한다.
 */
export function checkOrigin(origin: string | undefined, port: number): boolean {
  if (origin === undefined || origin === '') return true // 브라우저가 아닌 클라이언트(CLI)
  return origin === `http://${HOST}:${port}` || origin === `http://localhost:${port}`
}

export async function startDaemon(opts: ServerOptions = {}): Promise<DaemonHandle> {
  if (opts.host !== undefined && opts.host !== HOST && opts.host !== 'localhost') {
    throw new DaemonError(
      [
        `localhost 밖으로 바인딩할 수 없다: ${opts.host}`,
        'v1 은 인증이 없다. 인증 없이 열면 리뷰 데이터와 리포 경로가 노출된다.',
        '팀에서 쓰려면 인증을 먼저 붙여야 한다 (ADR-0012).',
      ].join('\n'),
    )
  }

  const port = opts.port ?? (await findFreePort(DEFAULT_PORT))
  if (port === undefined) {
    throw new DaemonError(`${DEFAULT_PORT} 부터 비어 있는 포트를 찾지 못했다`)
  }

  const token = randomBytes(24).toString('hex')
  const db = openDb()
  const subscribers = new Set<Subscriber>()
  const log = (l: string): void => opts.onLog?.(l)

  const app = new Hono()

  // 쓰기 요청만 검사한다. 읽기는 localhost 바인딩으로 충분하다.
  app.use('*', async (c, next) => {
    const method = c.req.method
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return await next()
    if (!checkOrigin(c.req.header('Origin'), port)) {
      return c.json({ error: 'Origin 이 허용되지 않는다' }, 403)
    }
    if (c.req.header('X-Veriqo-Token') !== token) {
      return c.json({ error: 'CSRF 토큰이 없거나 틀렸다' }, 403)
    }
    return await next()
  })

  app.get('/api/health', (c) =>
    c.json({ ok: true, pid: process.pid, port, version: opts.version ?? 'dev' }),
  )

  /** 최근 리뷰 목록 */
  app.get('/api/repos/:repoId{.+}/reviews', (c) => {
    const repoId = decodeURIComponent(c.req.param('repoId'))
    const rows = recentReviews(db, repoId, 50)
    return c.json({
      reviews: rows.map((r) => ({
        id: r.id,
        reviewKey: r.reviewKey,
        patchId: r.patchId,
        // **5상태를 그대로 노출한다.** success 만 findings 를 생산한다 —
        // UI 가 이 구분을 흐리면 조용한 화면이 "문제 없음"으로 읽힌다.
        status: r.status as RunStatus | 'running',
        trigger: r.trigger,
        startedAt: r.startedAt,
        finishedAt: r.finishedAt,
        costUsd: (r.costUsd ?? 0) / 1_000_000,
        durationMs: r.durationMs,
        statusDetail: r.statusDetail,
      })),
    })
  })

  /** 리뷰 상세 — triage 4섹션 + merge readiness + severity 버킷 */
  app.get('/api/reviews/:id', (c) => {
    const id = Number.parseInt(c.req.param('id'), 10)
    if (!Number.isInteger(id)) return c.json({ error: '리뷰 id 가 잘못됐다' }, 400)

    const rows = activeFindings(db, id)
    const findings = rows.map(rowToFindingView)
    const filter: ViewFilter = {}
    const sev = c.req.query('severity')
    // 알 수 없는 severity 는 무시한다 — 필터가 조용히 전부를 걸러내면
    // 사용자가 빈 화면을 "결함 없음"으로 읽는다.
    const KNOWN: readonly string[] = ['critical', 'major', 'minor', 'trivial', 'info', 'none']
    if (sev !== undefined && KNOWN.includes(sev)) {
      filter.severity = sev as NonNullable<ViewFilter['severity']>
    }
    if (c.req.query('hideResolved') === '1') filter.hideResolved = true
    if (c.req.query('hideOutdated') === '1') filter.hideOutdated = true

    const visible = applyFilter(findings, filter)
    const review = findReviewById(db, id)
    if (review === undefined) return c.json({ error: `리뷰 ${id} 를 찾을 수 없다` }, 404)
    const status = review.status as RunStatus

    return c.json({
      id,
      status,
      reviewKey: review.reviewKey,
      patchId: review.patchId,
      costUsd: (review.costUsd ?? 0) / 1_000_000,
      statusDetail: review.statusDetail,
      // 필터는 severity 하나뿐이다 (research/04 정정 C).
      buckets: severityBuckets(findings),
      triage: triage(visible),
      readiness: mergeReadiness({ findings: visible, runStatus: status, toolsRan: 0 }),
      total: findings.length,
      visible: visible.length,
    })
  })

  /** 진행 상황 SSE */
  app.get('/api/events', (c) => {
    return new Response(
      new ReadableStream({
        start(controller) {
          const enc = new TextEncoder()
          const send: Subscriber = (event, data) => {
            try {
              controller.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`))
            } catch {
              // 이미 닫힌 스트림. 구독을 정리한다.
              subscribers.delete(send)
            }
          }
          subscribers.add(send)
          // 즉시 한 번 보내 연결을 확정한다 — 프록시가 버퍼링하는 것을 막는다.
          send('ready', { port })
          c.req.raw.signal.addEventListener('abort', () => {
            subscribers.delete(send)
          })
        },
      }),
      {
        headers: {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        },
      },
    )
  })

  /** 리뷰 실행 — 진행 상황은 SSE 로 나간다 */
  app.post('/api/review', async (c) => {
    // **CLI 플래그를 전부 받는다.** 일부만 받으면 데몬이 떠 있을 때 플래그가
    // 조용히 무시되고, 사용자에게 데몬 존재 여부가 보이게 된다 (ADR-0012 위반).
    // 실측으로 `--dimension` 이 무시되는 것을 확인한 뒤 고쳤다.
    const body = (await c.req.json().catch(() => ({}))) as ReviewRequestBody
    const cwd = body.cwd ?? process.cwd()
    const root = await repoRoot(cwd)
    if (root === undefined) return c.json({ error: `git 리포가 아니다: ${cwd}` }, 400)

    const repoId = await repoIdentity(root)
    const config = await loadConfig({ repoRoot: root })
    const broadcast = (e: ProgressEvent): void => {
      for (const s of subscribers) s('progress', e)
    }

    try {
      const result = await runReview(db, {
        cwd: root,
        repoId,
        config: config.config,
        ...(body.scope !== undefined ? { scope: body.scope } : {}),
        ...(body.dimensions !== undefined ? { dimensions: body.dimensions } : {}),
        ...(body.force === true ? { force: true } : {}),
        ...(body.verify === false ? { verify: false } : {}),
        ...(body.staticAnalysis === false ? { staticAnalysis: false } : {}),
        ...(body.noSkipRules === true ? { noSkipRules: true } : {}),
        ...(body.model !== undefined ? { model: body.model } : {}),
        ...(body.effort !== undefined ? { effort: body.effort } : {}),
        ...(body.concurrency !== undefined ? { concurrency: body.concurrency } : {}),
        ...(body.gate !== undefined ? { gate: body.gate } : {}),
        onProgress: broadcast,
      })
      for (const s of subscribers) s('done', { reviewId: result.reviewId })
      return c.json({
        reviewId: result.reviewId,
        findings: result.findings.length,
        held: result.held.length,
        skipped: result.skipped,
        costUsd: result.usage.costUsd,
      })
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      for (const s of subscribers) s('error', { message })
      return c.json({ error: message }, 500)
    }
  })

  // 정적 자산은 API 뒤에 둔다 — `/api/*` 가 SPA 폴백에 먹히면 안 된다.
  if (opts.staticDir !== undefined) {
    const { serveStatic } = await import('@hono/node-server/serve-static')
    app.use('/*', serveStatic({ root: opts.staticDir }))
    // SPA 폴백
    app.get('*', serveStatic({ path: 'index.html', root: opts.staticDir }))
  }

  const server = serve({ fetch: app.fetch, hostname: HOST, port })
  const info: DaemonInfo = {
    pid: process.pid,
    port,
    token,
    startedAt: new Date().toISOString(),
    version: opts.version ?? 'dev',
  }
  const written = await writeDaemonInfo(info)
  log(`데몬 시작 http://${HOST}:${port} (기록: ${written})`)

  const close = async (): Promise<void> => {
    subscribers.clear()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    closeDb(db)
    await clearDaemonInfo()
    log('데몬 종료')
  }

  return { info, close }
}
