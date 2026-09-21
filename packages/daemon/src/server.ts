import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { serve } from '@hono/node-server'
import { configPreview, filterPaths, formatWithProvenance, loadConfig } from '@veriqo/config'
import {
  activeReviews,
  applyFilter,
  beginDrain,
  cancelReview,
  collectDiff,
  devinSlots,
  type FileDiff,
  type Finding,
  fileIsWhitespaceOnly,
  git,
  isDraining,
  mergeReadiness,
  type ProgressEvent,
  patchId,
  providerFromEnv,
  type ReviewRequest,
  repoIdentity,
  repoRoot,
  richKind,
  rowToFinding,
  runReview,
  type Severity,
  severityBuckets,
  triage,
  type ViewFilter,
  type ViewStatus,
  validateOrg,
  waitForReviews,
} from '@veriqo/core'
import {
  anchorFindings,
  architectureImpact,
  blastRadius,
  type ChangeStack,
  originLabel,
  overview,
} from '@veriqo/stack'
import {
  activeFindings,
  buildIndex,
  cancelRunningByTrigger,
  closeDb,
  deleteLearning,
  dismissFinding,
  findingCounts,
  findRepo,
  findReviewById,
  findStack,
  getWatchedOrg,
  heldFindings,
  learningStats,
  listLearnings,
  listWatchedOrgs,
  markRead,
  markUnread,
  openDb,
  purgeLearnings,
  readIds,
  recentReviews,
  recentStacks,
  removeWatchedOrg,
  repoSummaries,
  similaritySearch,
  sourcePrs,
  updateLearning,
  upsertWatchedOrg,
} from '@veriqo/store'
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
import { startWatcher } from './watcher.js'
import {
  DELIVERY_HEADER,
  DeliveryLog,
  EVENT_HEADER,
  planWebhook,
  SIGNATURE_HEADER,
  verifySignature,
  type WebhookAction,
} from './webhook.js'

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
  /**
   * 재시작 대기(`/api/drain`)가 끝났을 때 할 일. 기본은 자기에게 SIGTERM —
   * 종료 경로가 정리를 하고, launchd(KeepAlive)가 새 코드로 다시 띄운다.
   */
  onDrained?: () => void
  /**
   * 아직 안 만든 Change Stack 을 만든다 — 대시보드가 열었을 때.
   *
   * 레이어 생성은 CLI 쪽(`stack-service`)에 있어 주입받는다. 없으면 만들지 않고
   * 자리만 보여 준다.
   */
  generateStack?: (snapshotId: string) => Promise<void>
  port?: number
  /** localhost 밖으로 열려면 인증이 필요하다. v1 은 인증이 없으므로 거부한다 */
  host?: string
  /**
   * 정적 자산 디렉터리. 주지 않으면 번들된 대시보드를 찾는다.
   * 그것도 없으면 API 만 제공한다.
   */
  staticDir?: string
  /** 번들 탐색을 끈다. 테스트에서 API 만 띄울 때 쓴다 */
  noStatic?: boolean
  /**
   * 터널로 공개할 주소 (예: `https://veriqo.example.com`).
   *
   * 주면 **그 호스트로 들어온 요청에만** 비밀번호를 요구한다. 로컬 접속은
   * 그대로 무마찰이다 — 내 머신에서 여는 대시보드에 로그인을 시키면 ADR-0012
   * 가 거부한 그 마찰이 돌아온다.
   */
  publicUrl?: string
  /** 공개 접속 비밀번호. `publicUrl` 을 주면 **필수**다 */
  password?: string
  /**
   * GitHub 웹훅 시크릿.
   *
   * **없으면 웹훅 경로가 전부 거절한다.** 설정을 깜빡한 것이 곧 구멍이 되면
   * 안 된다 — 서명 없는 요청을 받아 주면 공개 인터넷에서 리뷰를 실행시키는
   * 버튼이 된다.
   */
  webhookSecret?: string
  /** 웹훅이 만든 할 일을 실행한다. 주지 않으면 받기만 하고 아무것도 안 한다 */
  /**
   * 웹훅이 만든 할 일을 실행한다.
   *
   * **조직 설정을 함께 넘긴다.** 안 넘기면 웹훅으로 돈 리뷰만 게이트가
   * 빠져서, 같은 PR 이 폴링으로 돌 때와 웹훅으로 돌 때 결과가 달라진다.
   */
  onWebhook?: (
    action: WebhookAction,
    cfg: { failOn?: 'critical' | 'major' | 'minor'; commands: boolean },
  ) => Promise<void>
  /**
   * 조직 하나를 한 번 폴링한다.
   *
   * 주입받는 이유: 감시 구현은 CLI 에 있고(클론·리뷰·게시), 데몬이 그것을
   * 직접 import 하면 의존이 거꾸로 선다. 주지 않으면 감시가 돌지 않고
   * **API 는 그대로 동작한다** — 설정은 저장되고 데몬을 다시 띄우면 돈다.
   */
  poll?: (
    org: string,
    opts: { maxPerCycle: number; commands: boolean; failOn?: 'critical' | 'major' | 'minor' },
  ) => Promise<void>
  version?: string
  onLog?: (line: string) => void
}

export class DaemonError extends Error {}

/**
 * `null`·`undefined` 인 키를 **빼 버린다.**
 *
 * DB 는 없는 값을 `null` 로 준다. 그대로 실어 보내면 `statusDetail?: string` 라고
 * 선언한 클라이언트에서 `null !== undefined` 가 통과해 "값이 있다"로 읽힌다 —
 * 실측으로 진행 중 리뷰의 배너 아래에 **빈 회색 상자**가 뜨는 것을 확인했다.
 *
 * 없는 것은 키를 만들지 않는 쪽이 정확하다. 선택 필드의 계약이 하나가 된다.
 */
/**
 * learnings 전체 삭제 확인 문구.
 *
 * 되돌릴 수 없는 삭제를 한 번의 클릭으로 두지 않는다 — 대시보드가 사용자에게
 * 이것을 입력하게 한다.
 */
export const PURGE_CONFIRM = 'DELETE ALL LEARNINGS'
/** 공개 주소에 걸 비밀번호의 최소 길이 */
export const MIN_PASSWORD_LENGTH = 12

/** BM25 순위로 정렬한다. 점수가 0 인 것은 뺀다 */
function rankByQuery<T extends { id: number; text: string; filePattern: string | null }>(
  rows: readonly T[],
  query: string,
): T[] {
  const index = buildIndex(
    rows.map((r) => ({ id: String(r.id), text: `${r.text} ${r.filePattern ?? ''}` })),
  )
  const order = new Map(similaritySearch(index, query, rows.length).map((h, i) => [h.id, i]))
  return rows
    .filter((r) => order.has(String(r.id)))
    .sort((a, b) => (order.get(String(a.id)) ?? 0) - (order.get(String(b.id)) ?? 0))
}

export type BlameLine = {
  line: number
  sha: string
  author: string
  /** epoch 초 */
  at: number
  text: string
}

/**
 * `git blame --line-porcelain` 을 읽는다.
 *
 * porcelain 형식은 줄마다 헤더 블록 뒤에 탭으로 시작하는 내용 줄이 온다.
 * **탭 줄이 내용이라는 것이 형식의 계약이다** — 헤더를 내용으로 세면 커밋
 * 메타데이터가 코드처럼 보인다.
 */
export function parseBlame(out: string): BlameLine[] {
  const lines: BlameLine[] = []
  let cur: Partial<BlameLine> = {}
  for (const raw of out.split('\n')) {
    if (raw.startsWith('\t')) {
      if (cur.sha !== undefined && cur.line !== undefined) {
        lines.push({
          line: cur.line,
          sha: cur.sha,
          author: cur.author ?? '?',
          at: cur.at ?? 0,
          text: raw.slice(1),
        })
      }
      cur = {}
      continue
    }
    const header = /^([0-9a-f]{40}) \d+ (\d+)/.exec(raw)
    if (header !== null) {
      cur = { sha: header[1] ?? '', line: Number(header[2]) }
      continue
    }
    if (raw.startsWith('author ')) cur.author = raw.slice(7)
    if (raw.startsWith('author-time ')) cur.at = Number(raw.slice(12))
  }
  return lines
}

/** 컨텍스트 확장용 파일 읽기 상한 */
const MAX_FILE_BYTES = 4 * 1024 * 1024

/**
 * 리포 안의 경로인지 확인하고 절대 경로를 돌려준다.
 *
 * **브라우저가 보낸 경로는 신뢰할 수 없다.** 대시보드는 로컬이지만 남의
 * 페이지도 `127.0.0.1` 로 GET 을 보낼 수 있고, 읽기에는 CSRF 토큰이 없다.
 */
export function insideRepo(repoRoot: string, rel: string): string | undefined {
  const cleaned = rel
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '')
  if (cleaned === '' || isAbsolute(cleaned) || cleaned.startsWith('~')) return undefined
  const abs = resolve(repoRoot, cleaned)
  const back = relative(repoRoot, abs)
  if (back === '' || back.startsWith('..') || isAbsolute(back)) return undefined
  return abs
}

/**
 * `github.com/owner/repo` + PR 번호 → PR URL.
 *
 * **모르면 만들지 않는다.** 로컬 경로(`/Users/...`)를 리포 id 로 쓰는 경우가
 * 있고, 그때 URL 을 지어내면 404 로 가는 링크가 생긴다.
 */
export function prUrlOf(repoId: string, prNumber: number | null): string | undefined {
  if (prNumber === null || !Number.isInteger(prNumber)) return undefined
  const m = /^github\.com\/([^/]+)\/([^/]+)$/.exec(repoId)
  if (m === null) return undefined
  return `https://github.com/${m[1]}/${m[2]}/pull/${prNumber}`
}

export function omitNullish<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(obj)) {
    if (v !== null && v !== undefined) out[k] = v
  }
  return out as Partial<T>
}

/**
 * 번들된 대시보드를 찾는다.
 *
 * `--static` 없이도 `veriqo daemon` 이 UI 를 띄워야 한다 — 플래그를 기억해야
 * 하는 UI 는 없는 UI 와 같다. 빌드되지 않았으면 `undefined` 를 돌려주고
 * 호출자가 API 전용으로 뜬다. **경로를 추측해 빈 디렉터리를 서브하지 않는다.**
 */
export function bundledDashboardDir(): string | undefined {
  try {
    const resolved = createRequire(import.meta.url).resolve('@veriqo/dashboard/static')
    const dir = dirname(resolved)
    return existsSync(join(dir, 'index.html')) ? dir : undefined
  } catch {
    // 아직 `pnpm build:ui` 를 돌리지 않았다. 오류가 아니다.
    return undefined
  }
}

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
  /** 여섯 관점을 한 세션에서 본다 */
  combined?: boolean
  /** 바뀐 파일의 전문을 프롬프트에 싣는다 */
  fullFiles?: boolean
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
export function checkOrigin(
  origin: string | undefined,
  port: number,
  publicOrigin?: string,
): boolean {
  if (origin === undefined || origin === '') return true // 브라우저가 아닌 클라이언트(CLI)
  // 터널로 열린 오리진. cloudflared 는 `Host` 는 고쳐도 `Origin` 은 안 건드리므로
  // 여기서 받아 주지 않으면 **읽기는 되고 쓰기만 전부 403** 이 된다.
  if (publicOrigin !== undefined && origin === publicOrigin) return true
  return origin === `http://${HOST}:${port}` || origin === `http://localhost:${port}`
}

/** `Host` 헤더에서 호스트명만. 포트와 IPv6 대괄호를 뗀다 */
export function hostNameOf(host: string): string {
  if (host.startsWith('[')) return host.match(/^\[([^\]]+)\]/)?.[1] ?? ''
  return host.split(':')[0] ?? ''
}

/**
 * `Host` 헤더가 우리 것인가 — **DNS rebinding 방어**.
 *
 * `127.0.0.1` 바인딩은 남의 페이지가 요청을 *보내는* 것을 막지 못한다.
 * 공격자가 자기 도메인을 `127.0.0.1` 로 해석시키면 그 페이지는 **같은
 * 오리진**이 되어 CORS 없이 `GET /api/*` 응답을 읽는다 — 리뷰 내용·리포
 * 경로·세션 토큰이 전부 노출된다. `Origin` 검사는 쓰기에만 걸리므로 읽기를
 * 막지 못한다.
 *
 * 브라우저는 `Host` 에 **사용자가 친 이름**을 넣으므로, 그것이 우리 이름이
 * 아니면 우리를 향한 요청이 아니다. 포트가 없는 `Host` 도 받는다 — 프록시가
 * 떼는 경우가 있다.
 */
export function checkHost(
  host: string | undefined,
  port: number,
  publicHostname?: string,
): boolean {
  // 헤더가 없으면 HTTP/1.0 이거나 브라우저가 아니다. 로컬 바인딩을 믿는다.
  if (host === undefined || host === '') return true
  const name = hostNameOf(host)
  // 공개 호스트명은 **포트 검사 앞에서** 받는다. 터널은 443 으로 오거나
  // 포트를 아예 안 붙이므로, 포트를 먼저 보면 전부 떨어진다.
  if (publicHostname !== undefined && name === publicHostname) return true
  const givenPort = host.startsWith('[')
    ? host.slice(host.indexOf(']') + 1).replace(/^:/, '')
    : (host.split(':')[1] ?? '')
  if (givenPort !== '' && givenPort !== String(port)) return false
  return name === HOST || name === 'localhost' || name === '::1' || name === '0:0:0:0:0:0:0:1'
}

/** 이 요청이 터널로 들어왔나 — 공개 호스트명으로 판별한다 */
export function isPublicHost(host: string | undefined, publicHostname: string): boolean {
  if (host === undefined || host === '') return false
  return hostNameOf(host) === publicHostname
}

/** `publicUrl` 을 오리진 + 호스트명으로 쪼갠다 */
export function parsePublicUrl(raw: string): { origin: string; hostname: string } {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    throw new DaemonError(`--public-url 이 URL 이 아니다: ${raw}`)
  }
  // **평문 HTTP 로 공개하지 않는다.** 비밀번호가 그대로 흐른다.
  if (u.protocol !== 'https:') {
    throw new DaemonError(`--public-url 은 https 여야 한다: ${raw}`)
  }
  return { origin: u.origin, hostname: u.hostname }
}

/**
 * Basic 인증 검사.
 *
 * **길이도 새지 않게** 양쪽을 SHA-256 으로 눌러 고정 길이로 비교한다.
 * 사용자명은 보지 않는다 — 1 인용이라 비밀번호 하나면 된다.
 */
/** 웹훅 경로. **접두사가 아니라 정확히 이 문자열과 비교한다** */
export const WEBHOOK_PATH = '/api/webhook/github'

export function checkBasicAuth(header: string | undefined, password: string): boolean {
  if (header === undefined) return false
  const m = /^Basic\s+(\S+)$/i.exec(header.trim())
  if (m?.[1] === undefined) return false
  let decoded: string
  try {
    decoded = Buffer.from(m[1], 'base64').toString('utf8')
  } catch {
    return false
  }
  const idx = decoded.indexOf(':')
  if (idx < 0) return false
  const given = createHash('sha256')
    .update(decoded.slice(idx + 1), 'utf8')
    .digest()
  const want = createHash('sha256').update(password, 'utf8').digest()
  return timingSafeEqual(given, want)
}

/**
 * 비밀번호 무차별 대입 억제.
 *
 * 공개 주소는 스캐너가 반드시 찾는다. 창 안에서 실패가 `max` 를 넘으면 창이
 * 끝날 때까지 **맞는 비밀번호도 거부한다** — 느려지는 쪽이 뚫리는 쪽보다 낫다.
 */
export class AuthThrottle {
  private hits: number[] = []
  constructor(
    readonly max = 10,
    readonly windowMs = 60_000,
  ) {}
  private prune(now: number): void {
    this.hits = this.hits.filter((t) => now - t < this.windowMs)
  }
  locked(now: number = Date.now()): boolean {
    this.prune(now)
    return this.hits.length >= this.max
  }
  fail(now: number = Date.now()): void {
    this.prune(now)
    this.hits.push(now)
  }
  reset(): void {
    this.hits = []
  }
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

  /**
   * 공개 설정. **비밀번호 없이 공개하는 문을 열어 두지 않는다** — `--public-url`
   * 만 주고 비밀번호를 잊으면 인증 없는 대시보드가 인터넷에 뜬다.
   */
  const pub =
    opts.publicUrl === undefined
      ? undefined
      : (() => {
          const { origin, hostname } = parsePublicUrl(opts.publicUrl)
          const password = opts.password ?? ''
          if (password === '') {
            throw new DaemonError(
              [
                '--public-url 에는 비밀번호가 필요하다.',
                'VERIQO_DASHBOARD_PASSWORD 환경변수나 --password-file 로 준다.',
                '인증 없이 열면 리뷰 데이터·리포 경로가 노출되고 누구나 리뷰를 돌릴 수 있다.',
              ].join('\n'),
            )
          }
          if (password.length < MIN_PASSWORD_LENGTH) {
            throw new DaemonError(
              `비밀번호가 ${MIN_PASSWORD_LENGTH}자보다 짧다 (${password.length}자). 공개 주소는 스캐너가 반드시 찾는다.`,
            )
          }
          return { origin, hostname, password }
        })()

  const port = opts.port ?? (await findFreePort(DEFAULT_PORT))
  if (port === undefined) {
    throw new DaemonError(`${DEFAULT_PORT} 부터 비어 있는 포트를 찾지 못했다`)
  }

  const token = randomBytes(24).toString('hex')
  // 세션 응답이 이 값을 참조하므로 라우트 등록 전에 정한다.
  const staticDir = opts.noStatic === true ? undefined : (opts.staticDir ?? bundledDashboardDir())
  const db = openDb()
  const subscribers = new Set<Subscriber>()
  const throttle = new AuthThrottle()
  // GitHub 이 같은 배달을 다시 보낼 때 두 번 처리하지 않는다.
  const deliveries = new DeliveryLog()
  const log = (l: string): void => opts.onLog?.(l)

  // 감시 루프. `poll` 이 없으면 띄우지 않는다 — API 는 그대로 동작하고
  // 설정은 저장된다.
  //
  // **감시를 켜기 전에 이전 프로세스의 잔해를 치운다.** 데몬은 하나만 돌고
  // `watch` 리뷰는 데몬 안에서만 돌므로, 지금 `running` 인 `watch` 행은 전부
  // 죽은 프로세스의 것이다. 두면 그 PR 의 재리뷰가 몇 시간 막힌다.
  if (opts.poll !== undefined) {
    const stranded = cancelRunningByTrigger(
      db,
      'watch',
      '이전 데몬 프로세스가 끝나며 미완료로 남았다 — 다시 리뷰한다',
    )
    if (stranded > 0) log(`이전 데몬이 남긴 미완료 리뷰 ${stranded}건을 취소로 정리했다`)
  }
  const watcher =
    opts.poll === undefined ? undefined : startWatcher({ db, poll: opts.poll, onLog: log })

  const app = new Hono()

  /**
   * **읽기까지 `Host` 를 본다.** 로컬 바인딩만으로는 DNS rebinding 을 막지
   * 못한다 — 공격자 도메인이 `127.0.0.1` 로 해석되면 그 페이지는 같은
   * 오리진이 되어 세션 토큰까지 읽는다. `Origin` 검사는 쓰기에만 걸린다.
   */
  app.use('*', async (c, next) => {
    if (!checkHost(c.req.header('Host'), port, pub?.hostname)) {
      return c.json({ error: 'Host 가 허용되지 않는다' }, 403)
    }
    return await next()
  })

  /**
   * 공개 주소로 들어온 요청에만 비밀번호를 요구한다.
   *
   * 로컬(`localhost:<port>`)은 통과시킨다 — cloudflared 가 `Host` 를 공개
   * 호스트명으로 고정해 보내므로 터널 요청이 로컬로 위장할 수 없다.
   * **읽기에도 건다.** 리뷰 내용과 리포 경로가 쓰기보다 덜 민감하지 않다.
   */
  if (pub !== undefined) {
    app.use('*', async (c, next) => {
      if (!isPublicHost(c.req.header('Host'), pub.hostname)) return await next()
      /**
       * **웹훅만 Basic 인증에서 뺀다.**
       *
       * GitHub 의 웹훅 POST 는 Basic 인증을 하지 못한다 (ADR-0002). 대신 그
       * 핸들러가 HMAC 서명을 요구하고, 시크릿이 없으면 전부 거절한다 —
       * 인증이 사라지는 것이 아니라 **다른 인증으로 바뀌는** 것이다.
       *
       * 경로를 정확히 비교한다. 접두사로 비교하면 `/api/webhook/github/../..`
       * 같은 것이 같이 열린다.
       */
      if (c.req.path === WEBHOOK_PATH) return await next()
      if (throttle.locked()) {
        log('공개 접속 비밀번호 실패가 몰린다 — 잠시 잠근다')
        return c.text('시도가 너무 많다', 429, { 'Retry-After': '60' })
      }
      if (!checkBasicAuth(c.req.header('Authorization'), pub.password)) {
        throttle.fail()
        return c.text('인증이 필요하다', 401, {
          'WWW-Authenticate': 'Basic realm="Veriqo", charset="UTF-8"',
        })
      }
      return await next()
    })
  }

  // 쓰기 요청만 검사한다. 읽기는 위의 Host 검사 + localhost 바인딩으로 막는다.
  app.use('*', async (c, next) => {
    const method = c.req.method
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return await next()
    // 웹훅은 브라우저가 아니라 GitHub 이 보낸다 — Origin 도 CSRF 토큰도 없다.
    // 이 경로의 인증은 HMAC 서명이다.
    if (c.req.path === WEBHOOK_PATH) return await next()
    if (!checkOrigin(c.req.header('Origin'), port, pub?.origin)) {
      return c.json({ error: 'Origin 이 허용되지 않는다' }, 403)
    }
    if (c.req.header('X-Veriqo-Token') !== token) {
      return c.json({ error: 'CSRF 토큰이 없거나 틀렸다' }, 403)
    }
    return await next()
  })

  // 리뷰 데이터는 캐시하지 않는다. 브라우저가 옛 결과를 보여주면 사용자가
  // 고친 결함을 다시 보거나, 더 나쁘게는 새 결함을 못 본다.
  app.use('/api/*', async (c, next) => {
    await next()
    c.header('Cache-Control', 'no-store')
  })

  /**
   * GitHub 웹훅 (ADR-0002).
   *
   * **인증은 HMAC 서명이다.** 공개 주소의 Basic 인증에서 이 경로만 빠지는
   * 대신, 시크릿이 없거나 서명이 안 맞으면 **아무것도 하지 않는다.**
   *
   * 처리는 비동기로 던지고 **즉시 202 를 답한다.** GitHub 은 10초 안에
   * 응답을 요구하는데 리뷰는 10분이 걸린다 — 기다리게 하면 배달이 실패로
   * 기록되고 GitHub 이 같은 것을 다시 보낸다.
   */
  app.post(WEBHOOK_PATH, async (c) => {
    // **원문 그대로** 서명해야 한다. 파싱한 뒤 다시 직렬화하면 바이트가 달라진다.
    const raw = await c.req.text()
    const secret = opts.webhookSecret ?? ''
    if (!verifySignature(raw, c.req.header(SIGNATURE_HEADER), secret)) {
      // **왜 틀렸는지 말하지 않는다.** 시크릿 유무를 응답으로 구별할 수 있으면
      // 그것 자체가 정보다.
      if (secret === '') log('웹훅이 왔지만 VERIQO_WEBHOOK_SECRET 이 없어 거절했다')
      return c.json({ error: '서명이 올바르지 않다' }, 401)
    }

    const delivery = c.req.header(DELIVERY_HEADER)
    if (!deliveries.accept(delivery)) {
      // GitHub 이 같은 배달을 다시 보낸 것이다. 리뷰를 두 번 돌면 돈이 두 배다.
      return c.json({ ok: true, deduped: true })
    }

    let payload: unknown
    try {
      payload = JSON.parse(raw)
    } catch {
      return c.json({ error: '본문이 JSON 이 아니다' }, 400)
    }

    const plan = planWebhook(c.req.header(EVENT_HEADER), payload)
    if (plan.kind === 'ignore') {
      // 조용히 버리지 않는다 — "웹훅이 오는데 아무 일도 안 일어난다"를
      // 디버깅할 수 있어야 한다.
      log(`웹훅 무시: ${plan.why}`)
      return c.json({ ok: true, ignored: plan.why })
    }

    log(
      plan.kind === 'merge-queue'
        ? `웹훅: ${plan.owner}/${plan.repo} 머지 큐`
        : `웹훅: ${plan.owner}/${plan.repo}#${plan.number} — ${plan.kind === 'review' ? plan.why : '명령'}`,
    )
    // 폴링과 **같은 설정**으로 돈다. 감시 대상이 아닌 조직이면 기본값이다.
    const watched = getWatchedOrg(db, plan.owner)

    /**
     * **등록하고 켜 둔 조직만 돈다.**
     *
     * 예전에는 `enabled` 를 보지 않아서, 대시보드에서 감시를 꺼도 웹훅이 오면
     * 리뷰가 그대로 돌았다. 사용자는 껐다고 믿는데 계속 도는 것이다.
     *
     * 등록되지 않은 조직도 예전에는 통과시켰다 — 수동으로 `veriqo pr` 만 쓰는
     * 리포를 막지 않으려고. 그 전제가 바뀌었다: GitHub App 을 **공개로** 바꿨으므로
     * (다른 조직에 붙이려면 그래야 한다) 이제 **누구나** 이 App 을 자기 조직에
     * 설치할 수 있고, 그러면 그 조직의 웹훅이 이 데몬으로 들어온다. 통과시키면
     * 모르는 리포를 클론해서 리뷰하고 코멘트를 올리게 된다 — 우리 모델 한도로.
     *
     * 그래서 웹훅은 **등록한 조직만** 받는다. 수동 경로(`veriqo pr`)는 그대로다.
     */
    if (watched === undefined) {
      log(`웹훅 무시: ${plan.owner} 는 등록한 조직이 아니다`)
      return c.json({ ok: true, ignored: '등록한 조직이 아니다' })
    }
    if (!watched.enabled) {
      log(`웹훅 무시: ${plan.owner} 감시가 꺼져 있다`)
      return c.json({ ok: true, ignored: '조직 감시가 꺼져 있다' })
    }
    const cfg = {
      commands: watched.commands,
      ...(watched.failOn != null ? { failOn: watched.failOn } : {}),
    }
    // **기다리지 않는다.** 리뷰는 분 단위이고 GitHub 은 10초를 준다.
    void opts.onWebhook?.(plan, cfg).catch((e: unknown) => {
      log(`웹훅 처리 실패: ${e instanceof Error ? e.message : String(e)}`)
    })
    return c.json({ ok: true, accepted: plan.kind }, 202)
  })

  app.get('/api/health', (c) =>
    c.json({
      ok: true,
      pid: process.pid,
      port,
      version: opts.version ?? 'dev',
      /**
       * 디스크의 빌드가 이 프로세스보다 새로운가.
       *
       * **옛 빌드로 떠 있는 데몬은 조용히 옛 화면을 준다.** 코드를 고치고
       * `tsc -b` 를 돌려도 이미 떠 있는 데몬은 옛 코드를 쥐고 있어서, 새로
       * 만든 화면이 안 보이는데 이유를 알 수 없다 — 실제로 오늘 이것 때문에
       * 보류 목록이 안 나왔다.
       *
       * 버전 문자열로는 못 잡는다. `dev` 는 늘 `dev` 다. 그래서 **빌드 산출물의
       * mtime 과 프로세스 시작 시각**을 비교한다 — 둘 다 사실이고 추측이 없다.
       */
      buildStale: buildIsNewerThanProcess(),
    }),
  )

  /**
   * 대시보드 세션 — CSRF 토큰을 같은 오리진 페이지에 넘긴다.
   *
   * 토큰은 `~/.config/veriqo/daemon.json`(0600) 에 있고 브라우저는 그 파일을
   * 읽을 수 없다. **CORS 헤더를 붙이지 않는 것이 방어다** — 남의 페이지는 이
   * 요청을 보낼 수는 있어도 응답을 읽지 못하므로 토큰을 얻지 못한다.
   */
  app.get('/api/session', (c) =>
    c.json({
      token,
      version: opts.version ?? 'dev',
      pid: process.pid,
      port,
      bundled: staticDir !== undefined,
      // 대시보드가 시작할 때 이미 이 엔드포인트를 읽는다. 요청을 늘리지 않고
      // 여기 얹는다.
      buildStale: buildIsNewerThanProcess(),
    }),
  )

  /**
   * 감시 중인 조직. 대시보드의 설정 화면이 읽고 쓴다.
   *
   * **감시가 실제로 도는지도 함께 준다.** 설정만 보여주면 사용자가 켰는데
   * 안 도는 상태를 구분할 수 없다 — `poll` 이 주입되지 않은 데몬이 그렇다.
   */
  app.get('/api/orgs', (c) =>
    c.json({
      orgs: listWatchedOrgs(db).map((o) => ({
        org: o.org,
        enabled: o.enabled,
        intervalSeconds: o.intervalSeconds,
        maxPerCycle: o.maxPerCycle,
        // **없으면 안 보낸다.** `null` 을 보내면 화면이 '없음'과 '끔'을 구별 못 한다.
        ...(o.failOn !== null ? { failOn: o.failOn } : {}),
        commands: o.commands,
        ...omitNullish({ lastPolledAt: o.lastPolledAt, lastError: o.lastError }),
      })),
      // 감시 루프가 살아 있나. 꺼져 있으면 설정을 저장해도 돌지 않는다.
      watching: opts.poll !== undefined,
      running: watcher?.running() ?? [],
    }),
  )

  /** 조직을 추가하거나 설정을 바꾼다 */
  app.post('/api/orgs', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      org?: string
      enabled?: boolean
      intervalSeconds?: number
      maxPerCycle?: number
      /** `null` 이면 끈다 (막지 않음) */
      failOn?: 'critical' | 'major' | 'minor' | null
      commands?: boolean
    }
    const org = typeof body.org === 'string' ? body.org.trim() : ''
    const invalid = validateOrg(org)
    if (invalid !== undefined) return c.json({ error: invalid }, 400)
    // 범위를 넘는 값을 저장하지 않는다 — 5초 간격은 레이트리밋에 닿는다.
    if (body.intervalSeconds !== undefined && body.intervalSeconds < 15) {
      return c.json({ error: '폴링 간격은 15초 이상이어야 한다' }, 400)
    }
    const FAIL_ON: readonly string[] = ['critical', 'major', 'minor']
    if (body.failOn !== undefined && body.failOn !== null && !FAIL_ON.includes(body.failOn)) {
      // **모르는 값을 조용히 무시하지 않는다.** 무시하면 게이트를 켰다고
      // 믿는 채로 안 켜진 상태가 된다.
      return c.json({ error: `failOn 은 ${FAIL_ON.join(' | ')} 또는 null 이어야 한다` }, 400)
    }
    if (body.maxPerCycle !== undefined && body.maxPerCycle < 1) {
      return c.json({ error: '회차당 최대 PR 수는 1 이상이어야 한다' }, 400)
    }
    // **새 조직은 꺼진 채로 추가한다.** 추가하는 순간 실제 리뷰가 돌고 PR 에
    // 코멘트가 달리는데, 사용자는 목록에 넣는 것과 켜는 것을 같은 행동으로
    // 생각하지 않는다 — 켜는 것은 별도 클릭이어야 한다.
    const existing = getWatchedOrg(db, org)
    const row = upsertWatchedOrg(db, {
      org,
      enabled: body.enabled ?? existing?.enabled ?? false,
      ...(body.intervalSeconds !== undefined ? { intervalSeconds: body.intervalSeconds } : {}),
      ...(body.maxPerCycle !== undefined ? { maxPerCycle: body.maxPerCycle } : {}),
      ...(body.failOn !== undefined ? { failOn: body.failOn } : {}),
      ...(body.commands !== undefined ? { commands: body.commands } : {}),
    })
    log(`조직 감시 설정: ${row.org} (${row.enabled ? '켜짐' : '꺼짐'})`)
    return c.json({ org: row.org, enabled: row.enabled })
  })

  /** 조직을 감시 목록에서 뺀다 */
  app.post('/api/orgs/:org{.+}/remove', (c) => {
    const org = decodeURIComponent(c.req.param('org'))
    const removed = removeWatchedOrg(db, org)
    return removed ? c.json({ ok: true }) : c.json({ error: `감시 중이 아니다: ${org}` }, 404)
  })

  /**
   * learnings 목록 + KPI 카드 4개 (ADR-0008).
   *
   * 필터는 **서버에서** 건다. 전부 보내고 브라우저에서 거르면 KPI 가 필터에
   * 따라 흔들려서 "전체 몇 개"를 알 수 없게 된다.
   */
  app.get('/api/learnings', (c) => {
    const q = c.req.query()
    const repoId = q.repoId !== undefined && q.repoId !== '' ? q.repoId : undefined
    const status =
      q.status === 'pending' || q.status === 'approved' || q.status === 'rejected'
        ? q.status
        : undefined
    const rows = listLearnings(db, {
      ...(repoId !== undefined ? { repoId } : {}),
      ...(status !== undefined ? { status } : {}),
      ...(q.createdBy !== undefined && q.createdBy !== '' ? { createdBy: q.createdBy } : {}),
      ...(q.filePattern !== undefined && q.filePattern !== ''
        ? { filePattern: q.filePattern }
        : {}),
    })
    // 유사도 검색 (ADR-0008). **어휘 유사도다** — `q` 가 있으면 BM25 순위로
    // 거른다. 의미 유사도가 아니므로 어휘가 안 겹치면 못 찾는다.
    const term = q.q
    const ranked = term === undefined || term.trim() === '' ? rows : rankByQuery(rows, term)

    return c.json({
      learnings: ranked.map(omitNullish),
      // KPI 는 **필터와 무관하게** 리포 전체를 센다.
      stats: learningStats(db, repoId),
      sourcePrs: repoId === undefined ? [] : sourcePrs(db, repoId),
      // **어휘 유사도임을 응답에 적는다.** 사용자가 의미 검색으로 읽으면
      // "왜 이걸 못 찾지"를 우리 버그로 오해한다.
      ...(term !== undefined && term.trim() !== ''
        ? { searchNote: '어휘 유사도다 — 단어가 겹치지 않으면 찾지 못한다' }
        : {}),
    })
  })

  /** learning 하나를 고친다 — 텍스트·범위·상태 */
  app.post('/api/learnings/:id/update', async (c) => {
    const id = Number(c.req.param('id'))
    if (!Number.isInteger(id)) return c.json({ error: 'id 가 정수가 아니다' }, 400)
    const body = (await c.req.json().catch(() => ({}))) as {
      text?: string
      scope?: 'auto' | 'local' | 'global'
      filePattern?: string
      status?: 'pending' | 'approved' | 'rejected'
    }
    // **빈 텍스트로 덮지 않는다.** 실수로 지우면 무엇이었는지 복구할 수 없다.
    if (body.text !== undefined && body.text.trim() === '') {
      return c.json({ error: 'learning 텍스트를 비울 수 없다 — 지우려면 삭제하라' }, 400)
    }
    const row = updateLearning(db, id, {
      ...(body.text !== undefined ? { text: body.text.trim() } : {}),
      ...(body.scope !== undefined ? { scope: body.scope } : {}),
      ...(body.filePattern !== undefined ? { filePattern: body.filePattern.trim() } : {}),
      ...(body.status !== undefined ? { status: body.status } : {}),
    })
    if (row === undefined) return c.json({ error: `learning #${id} 가 없다` }, 404)
    return c.json(omitNullish(row))
  })

  app.post('/api/learnings/:id/delete', (c) => {
    const id = Number(c.req.param('id'))
    if (!Number.isInteger(id)) return c.json({ error: 'id 가 정수가 아니다' }, 400)
    return deleteLearning(db, id)
      ? c.json({ ok: true })
      : c.json({ error: `learning #${id} 가 없다` }, 404)
  })

  /**
   * `knowledge_base.opt_out` — **즉시·불가역 삭제** (ADR-0008).
   *
   * 확인 문구를 요구한다. 되돌릴 수 없는 삭제를 한 번의 클릭으로 두면 안 된다.
   */
  app.post('/api/learnings/purge', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { repoId?: string; confirm?: string }
    if (body.confirm !== PURGE_CONFIRM) {
      return c.json({ error: `확인 문구가 필요하다: "${PURGE_CONFIRM}"` }, 400)
    }
    const removed = purgeLearnings(db, body.repoId)
    log(`learnings ${removed}개 삭제 (${body.repoId ?? '전체'})`)
    return c.json({ removed })
  })

  /**
   * Change Stack — 레이어 > 파일 > range (ADR-0020).
   *
   * primary view 4개가 **같은 스냅샷을 다르게 읽는다**. 뷰마다 다른 응답을
   * 주면 전환할 때마다 왕복이 생기고, 그 사이에 데이터가 달라 보인다.
   */
  app.get('/api/stacks/:snapshotId', (c) => {
    const id = c.req.param('snapshotId')
    const row = findStack(db, id)
    if (row === undefined) return c.json({ error: `스냅샷 ${id} 의 레이어가 없다` }, 404)

    // **열었으니 지금 만든다.** 모든 PR 에 미리 만들면 PR 마다 세션이 하나씩 더 든다.
    // 같은 스냅샷을 두 번 만들지 않는다 — 화면은 다 될 때까지 다시 읽는다.
    if (
      row.origin === 'deferred' &&
      opts.generateStack !== undefined &&
      !generatingStacks.has(id)
    ) {
      generatingStacks.add(id)
      log(`레이어 생성 시작 (${id.slice(0, 7)}) — 대시보드가 열었다`)
      void opts
        .generateStack(id)
        .catch((e: unknown) => log(`레이어 생성 실패 (${id.slice(0, 7)}): ${String(e)}`))
        .finally(() => generatingStacks.delete(id))
    }

    const stack: ChangeStack = {
      snapshotId: row.snapshotId,
      origin: row.origin,
      layers: row.layers as ChangeStack['layers'],
      notes: row.notes,
    }
    // 이 스냅샷을 만든 리뷰의 살아 있는 finding 을 붙인다. 없으면 빈 배열 —
    // **레이어만 보여주는 것도 유효하다.**
    const findings: Finding[] =
      row.reviewId === null ? [] : activeFindings(db, row.reviewId).map(rowToFinding)

    return c.json({
      stack,
      origin: row.origin,
      originLabel: originLabel(row.origin),
      notes: row.notes,
      overview: overview(stack, findings),
      blastRadius: blastRadius(stack, findings),
      architecture: architectureImpact(stack),
      anchored: anchorFindings(stack, findings).anchored.map((a) => ({
        findingId: a.finding.id,
        layer: a.layer,
        path: a.path,
        ...(a.range !== undefined ? { range: { start: a.range.start, end: a.range.end } } : {}),
      })),
    })
  })

  /**
   * 파일 내용 — 컨텍스트 확장이 쓴다 (ADR-0020 티어 B).
   *
   * **리포 안으로 가둔다.** 경로는 브라우저가 보내므로 신뢰할 수 없다.
   * 절대 경로·상위 탈출은 거부한다.
   */
  app.get('/api/repos/:repoId{.+}/file', async (c) => {
    const repoId = decodeURIComponent(c.req.param('repoId'))
    const rel = c.req.query('path')
    if (rel === undefined || rel === '') return c.json({ error: 'path 가 필요하다' }, 400)

    const row = findRepo(db, repoId)
    if (row?.path === undefined || row.path === null) {
      return c.json({ error: '이 리포의 로컬 경로를 모른다' }, 404)
    }
    const at = insideRepo(row.path, rel)
    if (at === undefined) return c.json({ error: `리포 밖을 읽지 않는다: ${rel}` }, 403)

    try {
      const buf = await readFile(at)
      // **큰 파일을 통째로 보내지 않는다.** 컨텍스트 확장은 20줄을 원할 뿐이다.
      if (buf.byteLength > MAX_FILE_BYTES) {
        return c.json({ error: '파일이 너무 커서 컨텍스트를 확장할 수 없다' }, 413)
      }
      return c.json({ path: rel, lines: buf.toString('utf8').split('\n') })
    } catch {
      // 삭제된 파일이거나 아직 커밋 안 된 상태다. **조용히 빈 배열을 주지
      // 않는다** — 빈 파일과 없는 파일은 다르다.
      return c.json({ error: `\`${rel}\` 를 읽지 못했다 — 삭제됐거나 브랜치가 다르다` }, 404)
    }
  })

  /**
   * 설정 + 라이브 Preview (ADR-0020).
   *
   * **값이 아니라 결과를 보여준다.** 사용자가 키를 바꾸고도 무엇이 달라지는지
   * 모르는 것이 설정 화면의 흔한 실패다.
   */
  app.get('/api/repos/:repoId{.+}/config', async (c) => {
    const repoId = decodeURIComponent(c.req.param('repoId'))
    const row = findRepo(db, repoId)
    if (row?.path === undefined || row.path === null) {
      return c.json({ error: '이 리포의 로컬 경로를 모른다' }, 404)
    }
    try {
      const loaded = await loadConfig({ repoRoot: row.path })
      return c.json({
        yaml: formatWithProvenance(loaded.config, loaded.provenance),
        preview: configPreview({ config: loaded.config }),
        // **설정 파일이 없는 것도 정상이다.** 그때는 전부 기본값이고,
        // 그 사실을 화면이 말해야 한다.
        files: loaded.files.map((f) => f.path),
      })
    } catch (e) {
      return c.json(
        { error: `설정을 읽지 못했다: ${e instanceof Error ? e.message : String(e)}` },
        500,
      )
    }
  })

  /**
   * 읽음 표시 (ADR-0020 티어 C).
   *
   * **무시와 다른 엔드포인트다.** 섞으면 다 읽은 리뷰가 지적 없는 리뷰처럼
   * 보이고 학습 신호도 오염된다.
   */
  app.post('/api/findings/read', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      repoId?: string
      findingIds?: string[]
      read?: boolean
    }
    if (typeof body.repoId !== 'string' || !Array.isArray(body.findingIds)) {
      return c.json({ error: 'repoId 와 findingIds 가 필요하다' }, 400)
    }
    const ids = body.findingIds.filter((i): i is string => typeof i === 'string')
    const changed = body.read === false ? markUnread(db, ids) : markRead(db, body.repoId, ids)
    return c.json({ changed })
  })

  app.get('/api/repos/:repoId{.+}/read', (c) => {
    const repoId = decodeURIComponent(c.req.param('repoId'))
    return c.json({ read: [...readIds(db, repoId)] })
  })

  /**
   * blame — 이 줄을 누가 언제 바꿨나 (ADR-0020 티어 B).
   *
   * **`git blame` 을 그대로 쓴다.** 우리가 근사하지 않는다 — git 이 아는
   * 것을 다시 계산하면 틀릴 뿐이다.
   */
  app.get('/api/repos/:repoId{.+}/blame', async (c) => {
    const repoId = decodeURIComponent(c.req.param('repoId'))
    const path = c.req.query('path')
    const start = Number(c.req.query('start') ?? '1')
    const end = Number(c.req.query('end') ?? start)
    if (path === undefined || !Number.isInteger(start) || !Number.isInteger(end)) {
      return c.json({ error: 'path·start·end 가 필요하다' }, 400)
    }
    const row = findRepo(db, repoId)
    if (row?.path === undefined || row.path === null) {
      return c.json({ error: '이 리포의 로컬 경로를 모른다' }, 404)
    }
    if (insideRepo(row.path, path) === undefined) {
      return c.json({ error: `리포 밖을 읽지 않는다: ${path}` }, 403)
    }
    try {
      const out = await git(['blame', '-L', `${start},${end}`, '--line-porcelain', '--', path], {
        cwd: row.path,
      })
      return c.json({ lines: parseBlame(out) })
    } catch (e) {
      // **조용히 빈 배열을 주지 않는다.** 커밋 안 된 파일이면 blame 이 없다.
      return c.json(
        { error: `blame 을 읽지 못했다: ${e instanceof Error ? e.message.split('\n')[0] : ''}` },
        404,
      )
    }
  })

  /**
   * Code Peek — 심볼 정의 미리보기 (ADR-0020 티어 B).
   *
   * **정확한 심볼 해석이 아니다.** 진짜 정의 탐색은 언어별 인덱서가 필요한데
   * 그것은 별도 프로젝트급이다. 여기서는 **흔한 정의 형태를 문자열로 찾는다**
   * — 그리고 응답에 그 사실을 적어 사용자가 결과를 과신하지 않게 한다.
   */
  app.get('/api/repos/:repoId{.+}/peek', async (c) => {
    const repoId = decodeURIComponent(c.req.param('repoId'))
    const symbol = (c.req.query('symbol') ?? '').trim()
    if (symbol === '' || !/^[A-Za-z_$][\w$]*$/.test(symbol)) {
      return c.json({ error: '심볼 이름이 올바르지 않다' }, 400)
    }
    const row = findRepo(db, repoId)
    if (row?.path === undefined || row.path === null) {
      return c.json({ error: '이 리포의 로컬 경로를 모른다' }, 404)
    }
    try {
      const out = await git(
        [
          'grep',
          '-n',
          '--max-count=5',
          '-E',
          /**
           * **`\b` 를 쓰지 않는다.** `git grep -E` 는 POSIX ERE 라 GNU 확장인
           * `\b` 를 모르고, 그 패턴은 **아무것도 매칭하지 않는다.** 이 엔드포인트는
           * 그래서 처음부터 늘 빈 결과를 줬다 — 부르는 UI 가 없어서 아무도 몰랐다.
           *
           * 대신 "식별자 문자가 아닌 것 또는 줄 끝"으로 경계를 만든다.
           * `computeTotal` 이 `computeTotalX` 에 걸리지 않는 것을 실측했다.
           */
          `(function|class|const|let|var|type|interface|enum|def|fn|struct)[[:space:]]+${symbol}([^A-Za-z0-9_$]|$)`,
        ],
        { cwd: row.path },
      )
      const hits = out
        .split('\n')
        .filter((l) => l.trim() !== '')
        .slice(0, 10)
        .map((l) => {
          const m = /^([^:]+):(\d+):(.*)$/.exec(l)
          return m === null
            ? undefined
            : { path: m[1] ?? '', line: Number(m[2]), text: (m[3] ?? '').trim() }
        })
        .filter((h): h is { path: string; line: number; text: string } => h !== undefined)
      return c.json({
        hits,
        // **근사임을 응답에 적는다.** 사용자가 "정의로 이동"으로 읽으면 안 된다.
        approximate: true,
        note: '문자열 매칭이다 — 같은 이름의 다른 심볼이 섞일 수 있다',
      })
    } catch {
      // `git grep` 은 일치가 없으면 exit 1 이다. 오류가 아니다.
      return c.json({ hits: [], approximate: true, note: '정의를 찾지 못했다' })
    }
  })

  /** 이 리포의 최근 스냅샷. 셀렉터가 쓴다 (최대 25개) */
  app.get('/api/repos/:repoId{.+}/stacks', (c) => {
    const repoId = decodeURIComponent(c.req.param('repoId'))
    return c.json({
      stacks: recentStacks(db, repoId).map((s) => ({
        snapshotId: s.snapshotId,
        origin: s.origin,
        layers: (s.layers as unknown[]).length,
        createdAt: s.createdAt,
        ...(s.reviewId !== null ? { reviewId: s.reviewId } : {}),
      })),
    })
  })

  /** 리뷰 기록이 있는 리포 목록. 대시보드 선택기가 쓴다 */
  app.get('/api/repos', (c) => {
    return c.json({
      repos: repoSummaries(db).map((s) => {
        const row = findRepo(db, s.repoId)
        return {
          repoId: s.repoId,
          // 경로를 모르면 넣지 않는다 — 빈 문자열을 주면 UI 가 리뷰 실행
          // 버튼을 활성화하고 그 요청이 데몬에서 400 으로 죽는다.
          ...(row?.path !== undefined ? { path: row.path } : {}),
          /**
           * 그 경로가 아직 있나.
           *
           * **없어진 리포가 셀렉터에 남는다.** 임시 클론을 지웠는데도 목록에
           * 그대로 있었고, 고르면 리뷰 실행이 실패한다. 행을 지우지는 않는다 —
           * 리뷰 이력은 남아야 하고, 경로만 옮겼을 수도 있다. **있다/없다를
           * 말해 주고 판단은 사용자가 한다.**
           */
          ...(row?.path !== undefined ? { pathExists: existsSync(row.path) } : {}),
          trusted: row?.trusted === true,
          reviews: s.reviews,
          lastStartedAt: s.lastStartedAt,
          lastStatus: s.lastStatus as ViewStatus,
        }
      }),
    })
  })

  /** 최근 리뷰 목록 */
  app.get('/api/repos/:repoId{.+}/reviews', (c) => {
    const repoId = decodeURIComponent(c.req.param('repoId'))
    const rows = recentReviews(db, repoId, 50)
    // severity 분포를 한 쿼리로 모아 온다. 개수만 주면 급한 리뷰를 목록에서
    // 구분할 수 없어 하나씩 열어 봐야 한다.
    const counts = findingCounts(
      db,
      rows.map((r) => r.id),
    )
    const bySeverity = new Map<number, Partial<Record<Severity, number>>>()
    for (const c2 of counts) {
      const bucket = bySeverity.get(c2.reviewId) ?? {}
      bucket[c2.severity as Severity] = c2.count
      bySeverity.set(c2.reviewId, bucket)
    }
    return c.json({
      reviews: rows.map((r) => {
        const buckets = bySeverity.get(r.id) ?? {}
        return {
          id: r.id,
          reviewKey: r.reviewKey,
          patchId: r.patchId,
          // **6상태를 그대로 노출한다.** success 만 findings 를 생산한다 —
          // UI 가 이 구분을 흐리면 조용한 화면이 "문제 없음"으로 읽힌다.
          status: r.status as ViewStatus,
          trigger: r.trigger,
          startedAt: r.startedAt,
          costUsd: (r.costUsd ?? 0) / 1_000_000,
          findings: Object.values(buckets).reduce<number>((n, v) => n + (v ?? 0), 0),
          bySeverity: buckets,
          ...omitNullish({
            finishedAt: r.finishedAt,
            durationMs: r.durationMs,
            statusDetail: r.statusDetail,
          }),
        }
      }),
    })
  })

  /**
   * 이 리뷰가 본 변경 (ADR-0020 티어 B).
   *
   * **diff 를 저장하지 않는다.** `base_sha` + `head_sha` 로 git 에서 다시
   * 뜬다 — 저장이 늘지 않고, 다시 뜬 diff 의 `patchId` 를 기록과 대조하면
   * **리뷰된 것과 같은 코드인지 검증**까지 된다.
   *
   * 검증이 실패해도 diff 는 준다. 다만 `verified: false` 와 이유를 함께
   * 낸다 — 다른 코드를 리뷰 결과인 척 보여 주는 것이 가장 나쁘고, 아무것도
   * 안 보여 주는 것이 그다음으로 나쁘다.
   */
  app.get('/api/reviews/:id/diff', async (c) => {
    const id = Number.parseInt(c.req.param('id'), 10)
    if (!Number.isInteger(id)) return c.json({ error: '리뷰 id 가 잘못됐다' }, 400)
    const review = findReviewById(db, id)
    if (review === undefined) return c.json({ error: `리뷰 ${id} 를 찾을 수 없다` }, 404)

    // **"없다"와 "기록이 없다"를 구별한다.** 이 필드가 생기기 전의 리뷰는
    // 무엇과 비교했는지 모른다 — 나중에 채울 방법도 없다.
    if (review.baseSha === null) {
      return c.json({
        available: false,
        reason:
          '이 리뷰는 비교 대상을 기록하지 않았다 — 변경 내용을 복원할 수 없다. 다시 리뷰하면 기록된다',
      })
    }
    const row = findRepo(db, review.repoId)
    if (row?.path === undefined || row.path === null) {
      return c.json({ available: false, reason: '이 리포의 로컬 경로를 모른다' })
    }
    if (!existsSync(row.path)) {
      return c.json({ available: false, reason: `${row.path} 가 없다 — 지웠거나 옮겼다` })
    }

    try {
      /**
       * **커밋이 아직 클론에 있는지 먼저 본다.**
       *
       * PR 이 머지·삭제되면 그 head 는 다음 fetch 에서 사라질 수 있다. 그때
       * `git diff` 는 "bad object" 라고만 하는데, 그건 사용자가 무엇을 해야
       * 하는지 알려 주지 않는다.
       */
      for (const [label, sha] of [
        ['base', review.baseSha],
        ['head', review.headSha],
      ] as const) {
        if (sha === null) continue
        const has = await hasCommit(row.path, sha)
        if (!has) {
          return c.json({
            available: false,
            reason: `${label} 커밋 ${sha.slice(0, 8)} 이 로컬 클론에 없다 — PR 이 지워졌거나 fetch 가 걷어 갔다`,
          })
        }
      }
      const derived = await reviewDiff(row.path, review.baseSha, review.headSha)
      const config = await loadConfig({ repoRoot: row.path })
      // 리뷰가 쓴 것과 같은 경로 필터를 적용해야 `patchId` 가 맞는다.
      const decision = filterPaths(
        derived.map((f) => f.path),
        (config.config.reviews?.path_filters ?? []) as string[],
      )
      const kept = new Set(decision.included)
      const files = derived.filter((f) => kept.has(f.path))
      const recomputed = patchId(files)
      return c.json({
        available: true,
        verified: recomputed === review.patchId,
        ...(recomputed === review.patchId
          ? {}
          : {
              reason:
                '지금 뜬 변경이 리뷰된 것과 다르다 — 그 사이 워킹 트리가 바뀌었거나 설정이 바뀌었다',
            }),
        baseSha: review.baseSha,
        headSha: review.headSha,
        files: files.map((f) => ({
          path: f.path,
          kind: f.kind,
          binary: f.binary,
          // 이 둘이 core 에 있는데 아무도 안 쓰고 있었다.
          whitespaceOnly: fileIsWhitespaceOnly(f),
          rich: richKind(f.path),
          hunks: f.hunks,
        })),
      })
    } catch (e) {
      return c.json({
        available: false,
        reason: `변경을 다시 뜨지 못했다: ${e instanceof Error ? e.message : String(e)}`,
      })
    }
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
    // `running` 을 5상태로 캐스팅하면 rationale 이 `undefined 로 끝났다` 가 된다.
    const status: ViewStatus = review.status

    return c.json({
      id,
      status,
      reviewKey: review.reviewKey,
      patchId: review.patchId,
      repoId: review.repoId,
      trigger: review.trigger,
      startedAt: review.startedAt,
      // **만들 수 있을 때만 만든다.** 로컬 리뷰에는 PR 이 없고, 추측한 URL 로
      // 새 탭을 여는 것은 아무 데도 안 여는 것보다 나쁘다.
      ...omitNullish({ prUrl: prUrlOf(review.repoId, review.prNumber) }),
      costUsd: (review.costUsd ?? 0) / 1_000_000,
      // 없는 값은 키를 만들지 않는다. `null` 을 실어 보내면 클라이언트가
      // "값이 있다"로 읽고 빈 상자를 그린다.
      ...omitNullish({
        finishedAt: review.finishedAt,
        durationMs: review.durationMs,
        statusDetail: review.statusDetail,
        toolsRan: review.toolsRan,
        heldCount: review.heldCount,
      }),
      /**
       * 게이트가 보류한 것.
       *
       * **개수만 주면 "왜 안 보이나"에 답할 수 없다.** 게이트는 확신이
       * 낮다는 이유로 접는 것이지 틀렸다고 판정한 것이 아니고, 실제로 보류가
       * 전부 진짜 결함이었던 적이 있다 (plan.md P11). 필터를 걸지 않는다 —
       * 보류는 이미 한 번 걸러진 것이라 또 거르면 늘 비어 보인다.
       */
      held: heldFindings(db, id).map((f) => ({
        ...rowToFindingView(f),
        heldReason: f.heldReason ?? '',
      })),
      // 필터는 severity 하나뿐이다 (research/04 정정 C).
      buckets: severityBuckets(findings),
      triage: triage(visible),
      // **readiness 는 필터 전 전체를 본다.** 필터는 읽는 순서를 바꾸는 도구이고
      // 판정을 바꾸는 도구가 아니다 — minor 만 골라 본 사용자에게 Ready 라고
      // 말하면 critical 을 숨긴 채 머지를 권하는 셈이다.
      readiness: mergeReadiness({
        findings,
        runStatus: status,
        // 기록되지 않은 옛 리뷰는 0 이 아니라 모르는 것이다. 그때는 넘기지 않아
        // confidence 가 medium 으로 내려간다 — 과신하지 않는 쪽으로 실패한다.
        ...(review.toolsRan !== null ? { toolsRan: review.toolsRan } : {}),
        ...(review.heldCount !== null ? { heldCount: review.heldCount } : {}),
      }),
      total: findings.length,
      visible: visible.length,
    })
  })

  /**
   * finding 무시. 같은 결함이 다음 리뷰에서 다시 와도 게시되지 않는다.
   *
   * id 는 라인 번호를 뺀 안정적 해시이므로 주변 편집에 흔들리지 않는다 (ADR-0007).
   */
  app.post('/api/findings/:findingId/dismiss', async (c) => {
    const findingId = decodeURIComponent(c.req.param('findingId'))
    const body = (await c.req.json().catch(() => ({}))) as { repoId?: string; reason?: string }
    if (typeof body.repoId !== 'string' || body.repoId === '') {
      return c.json({ error: 'repoId 가 필요하다' }, 400)
    }
    dismissFinding(db, {
      findingId,
      repoId: body.repoId,
      ...(body.reason !== undefined && body.reason !== '' ? { reason: body.reason } : {}),
    })
    return c.json({ ok: true })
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

  /** 지금 만들고 있는 Change Stack. 같은 스냅샷을 겹쳐 만들지 않는다 */
  const generatingStacks = new Set<string>()

  /**
   * 지금 무엇이 돌고 무엇이 기다리나.
   *
   * "언제 끝나?"에 답하려고 세션 DB 와 프로세스 목록을 뒤져야 했다. 도는 리뷰와
   * 경과 시간, Devin 자리(쓰는 중·줄 선 수), 재시작 대기 여부를 한 번에 보여 준다.
   */
  app.get('/api/status', (c) => {
    const now = Date.now()
    return c.json({
      pid: process.pid,
      draining: isDraining(),
      reviews: activeReviews().map((r) => ({
        ...r,
        elapsedSeconds: Math.round((now - r.startedAt) / 1000),
      })),
      devin: devinSlots(),
      watching: watcher?.running() ?? [],
    })
  })

  /**
   * 리뷰 하나를 취소한다.
   *
   * 지금까지는 데몬을 통째로 재시작해야 했고, 그러면 취소하고 싶지 않은 리뷰까지
   * 끊겼다. 떠 있는 세션은 SIGINT 로 끊고 줄에 선 호출은 띄우지 않는다. PR 에는
   * 통과와 함께 "취소됐다"를 남긴다 — 사람이 멈춘 것이 머지를 막으면 안 된다.
   */
  app.post('/api/reviews/:id/cancel', (c) => {
    const id = Number(c.req.param('id'))
    if (!Number.isInteger(id)) return c.json({ error: '리뷰 번호가 아니다' }, 400)
    if (!cancelReview(id)) return c.json({ error: `리뷰 #${id} 는 지금 돌고 있지 않다` }, 404)
    log(`리뷰 #${id} 취소 요청`)
    return c.json({ cancelled: id })
  })

  /**
   * **도는 리뷰가 끝나면 재시작한다** — 새 코드를 반영하는 길.
   *
   * 지금까지는 사람이 도는 리뷰가 끝나기를 기다렸다가 재시작했다. 한 세션 리뷰는
   * 중간에 끊으면 그 세션이 통째로 버려지고, 재시작 순간 새로 시작한 리뷰까지 끊겼다.
   *
   * 새 리뷰를 시작하지 않고, 도는 리뷰가 다 끝나면 스스로 내려간다. launchd 가
   * (KeepAlive) 새 코드로 다시 띄운다.
   */
  app.post('/api/drain', (c) => {
    const already = isDraining()
    beginDrain()
    const waiting = activeReviews()
    if (!already) {
      log(`재시작 대기 — 도는 리뷰 ${waiting.length}개가 끝나면 내려간다`)
      void waitForReviews().then(() => {
        log('도는 리뷰가 모두 끝났다 — 재시작한다')
        ;(opts.onDrained ?? (() => process.kill(process.pid, 'SIGTERM')))()
      })
    }
    return c.json({ draining: true, waiting })
  })

  /** 리뷰 실행 — 진행 상황은 SSE 로 나간다 */
  app.post('/api/review', async (c) => {
    if (isDraining()) {
      return c.json({ error: '데몬이 재시작을 기다리는 중이다 — 잠시 뒤 다시 시도하라' }, 503)
    }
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
        /**
         * **설정된 프로바이더로 돈다.** 이것이 빠져 있어서 CLI 가 위임한 리뷰가
         * 기본값인 `claude` 로 돌았다 — 리뷰를 SWE-2 로 옮긴 뒤에도 Claude 한도를 썼다.
         */
        provider: providerFromEnv(process.env),
        ...(body.combined === true ? { combined: true } : {}),
        ...(body.fullFiles === true ? { fullFiles: true } : {}),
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
  if (staticDir !== undefined) {
    const { serveStatic } = await import('@hono/node-server/serve-static')
    app.use('/*', serveStatic({ root: staticDir }))
    // SPA 폴백
    app.get('*', serveStatic({ path: 'index.html', root: staticDir }))
  } else {
    // **조용히 404 를 주지 않는다.** 대시보드가 안 뜨는 이유를 브라우저에서
    // 바로 읽을 수 있어야 한다 — 아니면 데몬이 고장 난 것으로 보인다.
    app.get('/', (c) =>
      c.text(
        [
          'Veriqo 데몬은 떠 있지만 대시보드가 빌드되지 않았다.',
          '',
          '  pnpm build:ui',
          '',
          `API 는 동작한다: http://${HOST}:${port}/api/health`,
        ].join('\n'),
        503,
      ),
    )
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
  if (staticDir === undefined && opts.noStatic !== true) {
    log('대시보드가 빌드되지 않았다 — API 만 제공한다. `pnpm build:ui` 를 돌리라.')
  }
  if (pub !== undefined) {
    log(`공개 주소 ${pub.origin} — 이 호스트로 오는 요청에는 비밀번호를 요구한다`)
  }

  const close = async (): Promise<void> => {
    // **감시를 먼저 멈춘다.** DB 를 닫은 뒤 폴링이 돌면 닫힌 핸들에 쓴다.
    watcher?.stop()
    subscribers.clear()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    closeDb(db)
    await clearDaemonInfo()
    log('데몬 종료')
  }

  return { info, close }
}

/**
 * 이 파일의 빌드 산출물이 프로세스 시작보다 새로운가.
 *
 * 못 읽으면 `false` 다 — **모르는 것을 "낡았다"로 말하지 않는다.** 배너를
 * 띄워 놓고 재시작해도 안 사라지면 그 배너를 다시는 안 믿게 된다.
 */
function buildIsNewerThanProcess(): boolean {
  try {
    const self = fileURLToPath(import.meta.url)
    const startedMs = Date.now() - process.uptime() * 1000
    // 초 단위 오차를 감안해 여유를 둔다. 빌드 직후 즉시 띄운 경우를
    // 낡았다고 말하면 안 된다.
    return statSync(self).mtimeMs > startedMs + 2000
  } catch {
    return false
  }
}

/**
 * 리뷰가 본 변경을 git 에서 다시 뜬다.
 *
 * **두 커밋 사이로 고정한다.** 예전에는 `headSha` 를 받아만 놓고 `baseCommit`
 * 만 넘겼는데, 그러면 `git diff <base>` 가 되어 base 와 **지금 워킹 트리**를
 * 비교한다. 관리 클론 하나를 그 리포의 모든 PR 이 나눠 쓰므로, 리뷰한 뒤
 * 다른 PR 이 한 번이라도 체크아웃되면 옛 리뷰가 **남의 PR 변경을 자기 것인
 * 양** 보여 줬다. `patchId` 대조가 "다르다"고 붙여 주긴 했지만, 경고를 달고
 * 틀린 것을 보여 주는 것보다 맞는 것을 보여 주는 편이 낫다.
 *
 * `base === head` 면 워킹 트리 리뷰였다는 뜻이다 (uncommitted 스코프). 그때는
 * **그 시점의 워킹 트리를 복원할 수 없다** — 지금 트리와 비교해 주고,
 * 달라졌으면 `patchId` 대조가 잡는다.
 */
/** 이 커밋 객체가 클론에 있나. **없는 것과 git 이 고장난 것을 구별하지 않는다** — 둘 다 못 뜬다 */
async function hasCommit(repoRoot: string, sha: string): Promise<boolean> {
  try {
    await git(['cat-file', '-e', `${sha}^{commit}`], { cwd: repoRoot })
    return true
  } catch {
    return false
  }
}

async function reviewDiff(
  repoRoot: string,
  baseSha: string,
  headSha: string | null,
): Promise<FileDiff[]> {
  if (headSha !== null && headSha !== baseSha) {
    return await collectDiff(repoRoot, {
      committed: true,
      baseCommit: baseSha,
      headCommit: headSha,
    })
  }
  return await collectDiff(repoRoot, { baseCommit: baseSha })
}
