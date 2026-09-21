import { createHmac } from 'node:crypto'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  addLearning,
  closeDb,
  type Db,
  finishReview,
  listLearnings,
  type NewFinding,
  openDb,
  saveFindings,
  startReview,
  upsertRepo,
} from '@veriqo/store'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  configDir,
  DEFAULT_PORT,
  daemonFilePath,
  discoverDaemon,
  findFreePort,
  HOST,
  isPortFree,
  processAlive,
  writeDaemonInfo,
} from './discovery.js'
import {
  AuthThrottle,
  bundledDashboardDir,
  checkBasicAuth,
  checkHost,
  checkOrigin,
  DaemonError,
  insideRepo,
  isPublicHost,
  omitNullish,
  PURGE_CONFIRM,
  parseBlame,
  parsePublicUrl,
  prUrlOf,
  startDaemon,
} from './server.js'

/**
 * 테스트가 실제 사용자 설정·DB 를 건드리지 않게 XDG 와 데이터 경로를 갈아둔다.
 *
 * `VERIQO_DATA_DIR` 까지 바꾸는 이유: 데몬은 `openDb()` 로 기본 경로를 열기
 * 때문에, 바꾸지 않으면 테스트가 사용자의 리뷰 기록에 행을 쓴다.
 */
let saved: string | undefined
let savedData: string | undefined
beforeEach(async () => {
  saved = process.env.XDG_CONFIG_HOME
  savedData = process.env.VERIQO_DATA_DIR
  process.env.XDG_CONFIG_HOME = await mkdtemp(join(tmpdir(), 'veriqo-xdg-'))
  process.env.VERIQO_DATA_DIR = await mkdtemp(join(tmpdir(), 'veriqo-data-'))
})
afterEach(() => {
  if (saved === undefined) delete process.env.XDG_CONFIG_HOME
  else process.env.XDG_CONFIG_HOME = saved
  if (savedData === undefined) delete process.env.VERIQO_DATA_DIR
  else process.env.VERIQO_DATA_DIR = savedData
})

const REPO = 'github.com/acme/app'

/** 날 HTTP 로 상태 코드만 읽는다. `Host` 를 우리가 정해야 할 때 쓴다 */
async function rawGet(
  port: number,
  path: string,
  host: string,
  extra: Record<string, string> = {},
): Promise<number> {
  const { request } = await import('node:http')
  return await new Promise<number>((resolve, reject) => {
    const req = request(
      { host: HOST, port, path, method: 'GET', headers: { Host: host, ...extra } },
      (res) => {
        res.resume()
        res.on('end', () => resolve(res.statusCode ?? 0))
      },
    )
    req.on('error', reject)
    req.end()
  })
}

const findingRow = (over: Partial<NewFinding> = {}): NewFinding => ({
  id: 'f1',
  fingerprint: 'fp1',
  reviewId: 1,
  file: 'src/a.ts',
  lineStart: 10,
  lineEnd: 12,
  type: 'Potential issue',
  severity: 'major',
  category: 'functional correctness',
  effortEffort: 'low',
  effortReward: 'high',
  confidence: 900,
  verdict: 'CONFIRMED',
  shortSummary: 'null 체크 누락',
  summary: 'user 가 null 이면 크래시한다',
  failureScenario: 'getUser() 가 null 을 반환하면 .name 접근에서 TypeError',
  agentPrompt: 'src/a.ts 10-12 줄에서 null 을 확인하라',
  provenance: { dimension: 'correctness' },
  suggestedPatch: null,
  comment: null,
  estimatedReviewMinutes: null,
  reachability: null,
  exploitability: null,
  ...over,
})

/** 데몬과 같은 DB 에 붙어 픽스처를 심는다. WAL 이므로 동시 접근이 된다 */
function withFixtureDb<T>(fn: (db: Db) => T): T {
  const db = openDb()
  try {
    return fn(db)
  } finally {
    closeDb(db)
  }
}

describe('설정 경로', () => {
  it('XDG_CONFIG_HOME 을 존중한다', () => {
    expect(configDir()).toContain('veriqo')
    expect(daemonFilePath().endsWith('daemon.json')).toBe(true)
  })
})

describe('포트 할당', () => {
  it('비어 있는 포트를 찾는다', async () => {
    const p = await findFreePort(DEFAULT_PORT + 500)
    expect(p).toBeGreaterThanOrEqual(DEFAULT_PORT + 500)
  })

  it('점유된 포트를 비어 있다고 하지 않는다', async () => {
    const { createServer } = await import('node:net')
    const srv = createServer()
    const port = await new Promise<number>((resolve) => {
      srv.listen(0, HOST, () => {
        const a = srv.address()
        resolve(typeof a === 'object' && a !== null ? a.port : 0)
      })
    })
    expect(await isPortFree(port)).toBe(false)
    await new Promise<void>((r) => srv.close(() => r()))
  })

  it('범위 안에 빈 포트가 없으면 undefined', async () => {
    // 범위 0 이면 아무것도 시도하지 않는다
    expect(await findFreePort(DEFAULT_PORT, 0)).toBeUndefined()
  })
})

describe('데몬 발견', () => {
  it('기록이 없으면 undefined', async () => {
    expect(await discoverDaemon()).toBeUndefined()
  })

  it('살아 있는 데몬을 찾는다', async () => {
    await writeDaemonInfo({
      pid: process.pid,
      port: 7391,
      token: 't',
      startedAt: new Date().toISOString(),
      version: 'test',
    })
    const found = await discoverDaemon()
    expect(found?.port).toBe(7391)
  })

  it('죽은 데몬의 기록을 지운다', async () => {
    // 안 지우면 CLI 가 매번 없는 데몬에 붙으려 한다.
    await writeDaemonInfo({
      pid: 999_999_999,
      port: 7391,
      token: 't',
      startedAt: new Date().toISOString(),
      version: 'test',
    })
    expect(await discoverDaemon()).toBeUndefined()
    await expect(readFile(daemonFilePath(), 'utf8')).rejects.toThrow()
  })

  it('깨진 기록을 지운다', async () => {
    const { mkdir } = await import('node:fs/promises')
    const { dirname } = await import('node:path')
    await mkdir(dirname(daemonFilePath()), { recursive: true })
    await writeFile(daemonFilePath(), '{쓰레기')
    expect(await discoverDaemon()).toBeUndefined()
  })

  it('필수 필드가 없으면 지운다', async () => {
    const { mkdir } = await import('node:fs/promises')
    const { dirname } = await import('node:path')
    await mkdir(dirname(daemonFilePath()), { recursive: true })
    await writeFile(daemonFilePath(), '{"port":"7391"}')
    expect(await discoverDaemon()).toBeUndefined()
  })

  it('토큰 파일을 소유자만 읽게 쓴다', async () => {
    await writeDaemonInfo({
      pid: process.pid,
      port: 1,
      token: 'secret',
      startedAt: 'x',
      version: 'v',
    })
    const { stat } = await import('node:fs/promises')
    const mode = (await stat(daemonFilePath())).mode & 0o777
    expect(mode).toBe(0o600)
  })

  it('내 프로세스는 살아 있다', () => {
    expect(processAlive(process.pid)).toBe(true)
    expect(processAlive(999_999_999)).toBe(false)
  })
})

describe('Origin 검증', () => {
  it('브라우저가 아닌 클라이언트는 통과시킨다', () => {
    expect(checkOrigin(undefined, 7391)).toBe(true)
    expect(checkOrigin('', 7391)).toBe(true)
  })

  it('자기 자신은 통과시킨다', () => {
    expect(checkOrigin('http://127.0.0.1:7391', 7391)).toBe(true)
    expect(checkOrigin('http://localhost:7391', 7391)).toBe(true)
  })

  it('남의 페이지를 막는다', () => {
    // 인증이 없어도 남의 페이지가 내 데몬을 조작하는 것은 막아야 한다.
    expect(checkOrigin('https://evil.example', 7391)).toBe(false)
    expect(checkOrigin('http://127.0.0.1:9999', 7391)).toBe(false)
  })
})

describe('Host 검증 (DNS rebinding)', () => {
  it('우리 이름만 받는다', () => {
    expect(checkHost('127.0.0.1:7391', 7391)).toBe(true)
    expect(checkHost('localhost:7391', 7391)).toBe(true)
    expect(checkHost('[::1]:7391', 7391)).toBe(true)
  })

  it('남의 도메인을 거부한다', () => {
    // 공격자가 자기 도메인을 127.0.0.1 로 해석시키면 그 페이지는 같은
    // 오리진이 되어 CORS 없이 GET 응답을 읽는다 — 세션 토큰까지 샌다.
    expect(checkHost('evil.example:7391', 7391)).toBe(false)
    expect(checkHost('rebind.attacker.com', 7391)).toBe(false)
  })

  it('포트가 다르면 거부한다', () => {
    expect(checkHost('127.0.0.1:9999', 7391)).toBe(false)
  })

  it('포트 없는 Host 도 받는다 — 프록시가 떼는 경우가 있다', () => {
    expect(checkHost('localhost', 7391)).toBe(true)
  })

  it('헤더가 없으면 로컬 바인딩을 믿는다', () => {
    // HTTP/1.0 이거나 브라우저가 아닌 클라이언트다.
    expect(checkHost(undefined, 7391)).toBe(true)
    expect(checkHost('', 7391)).toBe(true)
  })

  it('읽기까지 막는다 — Origin 검사는 쓰기에만 걸린다', async () => {
    const port = await findFreePort(DEFAULT_PORT + 1200)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({ port, noStatic: true })
    try {
      // `fetch` 로는 `Host` 를 못 바꾼다 (금지 헤더다) — 그것이 바로 이 방어가
      // 통하는 이유이기도 하다. 날 HTTP 로 rebinding 상황을 흉내 낸다.
      expect(await rawGet(port, '/api/session', 'rebind.attacker.com')).toBe(403)
      expect(await rawGet(port, '/api/session', `${HOST}:${port}`)).toBe(200)
    } finally {
      await handle.close()
    }
  })
})

describe('바인딩 제한', () => {
  it('localhost 밖으로 열려고 하면 거부한다', async () => {
    // v1 은 인증이 없다. 실수로 열리면 리뷰 데이터가 노출된다.
    await expect(startDaemon({ host: '0.0.0.0' })).rejects.toThrow(DaemonError)
    await expect(startDaemon({ host: '0.0.0.0' })).rejects.toThrow(/인증/)
  })
})

describe('공개 주소 파싱', () => {
  it('오리진과 호스트명을 쪼갠다', () => {
    expect(parsePublicUrl('https://veriqo.example.com')).toEqual({
      origin: 'https://veriqo.example.com',
      hostname: 'veriqo.example.com',
    })
  })

  it('평문 http 를 거부한다 — 비밀번호가 그대로 흐른다', () => {
    expect(() => parsePublicUrl('http://veriqo.example.com')).toThrow(DaemonError)
  })

  it('URL 이 아니면 거부한다', () => {
    expect(() => parsePublicUrl('veriqo.example.com')).toThrow(DaemonError)
  })
})

describe('공개 호스트 허용', () => {
  it('Origin 허용 목록에 공개 오리진이 들어간다', () => {
    // cloudflared 는 Host 는 고쳐도 Origin 은 안 고친다. 받아 주지 않으면
    // 읽기는 되고 쓰기만 전부 403 이 된다.
    expect(checkOrigin('https://veriqo.example.com', 9920, 'https://veriqo.example.com')).toBe(true)
    expect(checkOrigin('https://veriqo.example.com', 9920)).toBe(false)
    expect(checkOrigin('https://evil.example', 9920, 'https://veriqo.example.com')).toBe(false)
  })

  it('공개 호스트명은 포트 검사 앞에서 통과한다', () => {
    // 터널은 443 으로 오거나 포트를 아예 안 붙인다.
    expect(checkHost('veriqo.example.com', 9920, 'veriqo.example.com')).toBe(true)
    expect(checkHost('veriqo.example.com:443', 9920, 'veriqo.example.com')).toBe(true)
    // 공개 설정이 없으면 여전히 남의 도메인이다.
    expect(checkHost('veriqo.example.com', 9920)).toBe(false)
  })

  it('터널로 들어온 요청을 호스트명으로 가려낸다', () => {
    expect(isPublicHost('veriqo.example.com', 'veriqo.example.com')).toBe(true)
    expect(isPublicHost('veriqo.example.com:443', 'veriqo.example.com')).toBe(true)
    expect(isPublicHost('localhost:9920', 'veriqo.example.com')).toBe(false)
    expect(isPublicHost(undefined, 'veriqo.example.com')).toBe(false)
  })
})

describe('Basic 인증', () => {
  const header = (user: string, pw: string): string =>
    `Basic ${Buffer.from(`${user}:${pw}`, 'utf8').toString('base64')}`

  it('비밀번호가 맞으면 통과한다 — 사용자명은 보지 않는다', () => {
    expect(checkBasicAuth(header('veriqo', 'correct horse battery'), 'correct horse battery')).toBe(
      true,
    )
    expect(checkBasicAuth(header('', 'correct horse battery'), 'correct horse battery')).toBe(true)
  })

  it('비밀번호가 틀리면 막는다', () => {
    expect(checkBasicAuth(header('veriqo', 'wrong'), 'correct horse battery')).toBe(false)
  })

  it('헤더가 없거나 깨졌으면 막는다', () => {
    expect(checkBasicAuth(undefined, 'pw')).toBe(false)
    expect(checkBasicAuth('Bearer abc', 'pw')).toBe(false)
    expect(checkBasicAuth('Basic', 'pw')).toBe(false)
    // 콜론이 없으면 Basic 형식이 아니다.
    expect(checkBasicAuth(`Basic ${Buffer.from('nocolon').toString('base64')}`, 'pw')).toBe(false)
  })

  it('비밀번호에 콜론이 있어도 첫 콜론만 자른다', () => {
    expect(checkBasicAuth(header('veriqo', 'a:b:c'), 'a:b:c')).toBe(true)
  })
})

describe('무차별 대입 억제', () => {
  it('창 안에서 max 를 넘으면 잠근다', () => {
    const t = new AuthThrottle(3, 60_000)
    const now = 1_000_000
    expect(t.locked(now)).toBe(false)
    t.fail(now)
    t.fail(now)
    expect(t.locked(now)).toBe(false)
    t.fail(now)
    expect(t.locked(now)).toBe(true)
  })

  it('창이 지나면 풀린다', () => {
    const t = new AuthThrottle(2, 60_000)
    const now = 1_000_000
    t.fail(now)
    t.fail(now)
    expect(t.locked(now)).toBe(true)
    expect(t.locked(now + 60_001)).toBe(false)
  })
})

describe('공개 접속 인증', () => {
  const PW = 'a-long-enough-password'

  it('비밀번호 없이 공개하려 하면 기동을 거부한다', async () => {
    await expect(
      startDaemon({ publicUrl: 'https://veriqo.example.com', noStatic: true }),
    ).rejects.toThrow(DaemonError)
  })

  it('짧은 비밀번호를 거부한다', async () => {
    await expect(
      startDaemon({ publicUrl: 'https://veriqo.example.com', password: 'short', noStatic: true }),
    ).rejects.toThrow(/짧다/)
  })

  it('공개 호스트로 오면 비밀번호를 요구하고, 로컬은 그대로 통과시킨다', async () => {
    const port = await findFreePort(DEFAULT_PORT + 1400)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({
      port,
      noStatic: true,
      publicUrl: 'https://veriqo.example.com',
      password: PW,
    })
    try {
      const basic = `Basic ${Buffer.from(`veriqo:${PW}`, 'utf8').toString('base64')}`
      const wrong = `Basic ${Buffer.from('veriqo:nope', 'utf8').toString('base64')}`
      // **읽기에도 건다.** 리뷰 내용이 쓰기보다 덜 민감하지 않다.
      expect(await rawGet(port, '/api/session', 'veriqo.example.com')).toBe(401)
      expect(
        await rawGet(port, '/api/session', 'veriqo.example.com', { Authorization: wrong }),
      ).toBe(401)
      expect(
        await rawGet(port, '/api/session', 'veriqo.example.com', { Authorization: basic }),
      ).toBe(200)
      // 로컬 접속은 무마찰로 남는다 — ADR-0012 가 거부한 그 마찰이다.
      expect(await rawGet(port, '/api/session', `${HOST}:${port}`)).toBe(200)
      // 공개 설정이 있어도 남의 도메인은 여전히 Host 에서 떨어진다.
      expect(await rawGet(port, '/api/session', 'rebind.attacker.com')).toBe(403)
    } finally {
      await handle.close()
    }
  })
})

describe('서버 동작', () => {
  it('health 를 답하고 기록을 남기고 정리한다', async () => {
    const port = await findFreePort(DEFAULT_PORT + 700)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({ port, version: 'test' })
    try {
      const res = await fetch(`http://${HOST}:${port}/api/health`)
      expect(res.status).toBe(200)
      const body = (await res.json()) as { ok: boolean; port: number }
      expect(body.ok).toBe(true)
      expect(body.port).toBe(port)
      // 기록이 남아 CLI 가 찾을 수 있다
      expect((await discoverDaemon())?.port).toBe(port)
    } finally {
      await handle.close()
    }
    // 종료 시 기록을 지운다
    expect(await discoverDaemon()).toBeUndefined()
  })

  it('토큰 없는 쓰기를 거부한다', async () => {
    const port = await findFreePort(DEFAULT_PORT + 720)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({ port })
    try {
      const res = await fetch(`http://${HOST}:${port}/api/review`, {
        method: 'POST',
        body: '{}',
      })
      expect(res.status).toBe(403)
    } finally {
      await handle.close()
    }
  })

  it('남의 Origin 의 쓰기를 거부한다', async () => {
    const port = await findFreePort(DEFAULT_PORT + 740)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({ port })
    try {
      const res = await fetch(`http://${HOST}:${port}/api/review`, {
        method: 'POST',
        headers: { Origin: 'https://evil.example', 'X-Veriqo-Token': handle.info.token },
        body: '{}',
      })
      expect(res.status).toBe(403)
    } finally {
      await handle.close()
    }
  })

  it('읽기는 토큰 없이 된다 (localhost 바인딩으로 충분하다)', async () => {
    const port = await findFreePort(DEFAULT_PORT + 760)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({ port })
    try {
      expect((await fetch(`http://${HOST}:${port}/api/health`)).status).toBe(200)
    } finally {
      await handle.close()
    }
  })

  it('없는 리뷰는 404 다', async () => {
    const port = await findFreePort(DEFAULT_PORT + 780)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({ port })
    try {
      const res = await fetch(`http://${HOST}:${port}/api/reviews/999999`)
      expect(res.status).toBe(404)
    } finally {
      await handle.close()
    }
  })

  it('SSE 스트림이 즉시 ready 를 보낸다', async () => {
    // 프록시 버퍼링으로 연결이 확정되지 않는 것을 막는다.
    const port = await findFreePort(DEFAULT_PORT + 800)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({ port })
    try {
      const res = await fetch(`http://${HOST}:${port}/api/events`)
      expect(res.headers.get('content-type')).toContain('text/event-stream')
      const reader = res.body?.getReader()
      if (reader === undefined) throw new Error('본문이 없다')
      const { value } = await reader.read()
      const text = new TextDecoder().decode(value)
      expect(text).toContain('event: ready')
      await reader.cancel()
    } finally {
      await handle.close()
    }
  })
})

describe('null 을 실어 보내지 않는다', () => {
  it('null·undefined 키를 뺀다', () => {
    expect(omitNullish({ a: 1, b: null, c: undefined, d: '' })).toEqual({ a: 1, d: '' })
  })

  it('0 과 false 는 남긴다 — 값이 있는 것이다', () => {
    expect(omitNullish({ n: 0, f: false })).toEqual({ n: 0, f: false })
  })

  it('상태 부연이 없으면 키 자체가 없다', async () => {
    // `statusDetail: null` 을 보내면 `statusDetail?: string` 인 클라이언트가
    // "값이 있다"로 읽고 배너 아래에 빈 상자를 그린다 — 실측으로 확인했다.
    const id = withFixtureDb((db) => {
      const { review: r } = startReview(db, {
        reviewKey: 'k1',
        repoId: REPO,
        patchId: 'p1',
        trigger: 'cli',
        provider: 'local-claude-code',
      })
      return r.id
    })
    const port = await findFreePort(DEFAULT_PORT + 1180)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({ port, noStatic: true })
    try {
      const detail = (await (
        await fetch(`http://${HOST}:${port}/api/reviews/${id}`)
      ).json()) as Record<string, unknown>
      for (const k of ['statusDetail', 'finishedAt', 'durationMs', 'toolsRan', 'heldCount']) {
        expect(detail, k).not.toHaveProperty(k)
      }

      const url = `http://${HOST}:${port}/api/repos/${encodeURIComponent(REPO)}/reviews`
      const list = (await (await fetch(url)).json()) as { reviews: Array<Record<string, unknown>> }
      const row = list.reviews[0]
      expect(row).toBeDefined()
      for (const k of ['statusDetail', 'finishedAt', 'durationMs']) {
        expect(row, k).not.toHaveProperty(k)
      }
      // 있는 값은 그대로 온다
      expect(row?.startedAt).toBeTypeOf('number')
    } finally {
      await handle.close()
    }
  })
})

describe('세션 · CSRF 토큰 전달', () => {
  it('같은 오리진 페이지에 토큰을 준다', async () => {
    const port = await findFreePort(DEFAULT_PORT + 820)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({ port, version: 'test', noStatic: true })
    try {
      const res = await fetch(`http://${HOST}:${port}/api/session`)
      const body = (await res.json()) as { token: string; port: number; bundled: boolean }
      expect(body.token).toBe(handle.info.token)
      expect(body.port).toBe(port)
      expect(body.bundled).toBe(false)
    } finally {
      await handle.close()
    }
  })

  it('CORS 헤더를 붙이지 않는다 — 그것이 토큰 방어다', async () => {
    // 남의 페이지는 요청을 보낼 수는 있어도 응답을 읽지 못해야 한다.
    // `Access-Control-Allow-Origin` 이 붙는 순간 이 방어가 사라진다.
    const port = await findFreePort(DEFAULT_PORT + 840)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({ port, noStatic: true })
    try {
      const res = await fetch(`http://${HOST}:${port}/api/session`, {
        headers: { Origin: 'https://evil.example' },
      })
      expect(res.headers.get('access-control-allow-origin')).toBeNull()
      expect(res.headers.get('access-control-allow-credentials')).toBeNull()
    } finally {
      await handle.close()
    }
  })

  it('세션에서 받은 토큰으로 쓰기가 통과한다', async () => {
    const port = await findFreePort(DEFAULT_PORT + 860)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({ port, noStatic: true })
    try {
      const s = (await (await fetch(`http://${HOST}:${port}/api/session`)).json()) as {
        token: string
      }
      // repoId 가 없으면 400 이다 — 403(토큰 거부)이 아니어야 통과를 뜻한다.
      const res = await fetch(`http://${HOST}:${port}/api/findings/abc/dismiss`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Veriqo-Token': s.token,
          Origin: `http://${HOST}:${port}`,
        },
        body: '{}',
      })
      expect(res.status).toBe(400)
    } finally {
      await handle.close()
    }
  })
})

describe('캐시 정책', () => {
  it('API 응답을 캐시하지 않는다', async () => {
    // 브라우저가 옛 결과를 보여주면 고친 결함을 다시 보거나 새 결함을 못 본다.
    const port = await findFreePort(DEFAULT_PORT + 880)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({ port, noStatic: true })
    try {
      const res = await fetch(`http://${HOST}:${port}/api/health`)
      expect(res.headers.get('cache-control')).toBe('no-store')
    } finally {
      await handle.close()
    }
  })
})

describe('대시보드 서브', () => {
  it('빌드되지 않았으면 이유를 말한다 — 조용히 404 를 주지 않는다', async () => {
    const port = await findFreePort(DEFAULT_PORT + 900)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({ port, noStatic: true })
    try {
      const res = await fetch(`http://${HOST}:${port}/`)
      expect(res.status).toBe(503)
      expect(await res.text()).toContain('build:ui')
    } finally {
      await handle.close()
    }
  })

  it('번들을 찾으면 index.html 을 서브한다', async () => {
    const dir = bundledDashboardDir()
    if (dir === undefined) {
      // `pnpm build:ui` 를 아직 돌리지 않았다. 그 자체는 오류가 아니다.
      expect(dir).toBeUndefined()
      return
    }
    const port = await findFreePort(DEFAULT_PORT + 920)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({ port })
    try {
      const res = await fetch(`http://${HOST}:${port}/`)
      expect(res.status).toBe(200)
      expect(await res.text()).toContain('<div id="root">')
      // API 가 SPA 폴백에 먹히지 않는다
      expect((await fetch(`http://${HOST}:${port}/api/health`)).status).toBe(200)
    } finally {
      await handle.close()
    }
  })
})

describe('리포·런 목록', () => {
  it('리뷰가 없으면 빈 목록이다', async () => {
    const port = await findFreePort(DEFAULT_PORT + 940)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({ port, noStatic: true })
    try {
      const body = (await (await fetch(`http://${HOST}:${port}/api/repos`)).json()) as {
        repos: unknown[]
      }
      expect(body.repos).toEqual([])
    } finally {
      await handle.close()
    }
  })

  it('경로를 모르는 리포는 path 를 주지 않는다', async () => {
    // 빈 문자열을 주면 UI 가 리뷰 실행을 활성화하고 그 요청이 400 으로 죽는다.
    withFixtureDb((db) => {
      const { review: r } = startReview(db, {
        reviewKey: 'k1',
        repoId: REPO,
        patchId: 'p1',
        trigger: 'cli',
        provider: 'local-claude-code',
      })
      finishReview(db, r.id, { status: 'success' })
    })
    const port = await findFreePort(DEFAULT_PORT + 960)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({ port, noStatic: true })
    try {
      const body = (await (await fetch(`http://${HOST}:${port}/api/repos`)).json()) as {
        repos: Array<{ repoId: string; path?: string; trusted: boolean }>
      }
      expect(body.repos[0]?.repoId).toBe(REPO)
      expect(body.repos[0]).not.toHaveProperty('path')
      expect(body.repos[0]?.trusted).toBe(false)
    } finally {
      await handle.close()
    }
  })

  it('등록된 리포는 경로를 준다', async () => {
    withFixtureDb((db) => {
      upsertRepo(db, { repoId: REPO, path: '/tmp/app' })
      const { review: r } = startReview(db, {
        reviewKey: 'k1',
        repoId: REPO,
        patchId: 'p1',
        trigger: 'cli',
        provider: 'local-claude-code',
      })
      finishReview(db, r.id, { status: 'success' })
    })
    const port = await findFreePort(DEFAULT_PORT + 980)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({ port, noStatic: true })
    try {
      const body = (await (await fetch(`http://${HOST}:${port}/api/repos`)).json()) as {
        repos: Array<{ path?: string }>
      }
      expect(body.repos[0]?.path).toBe('/tmp/app')
    } finally {
      await handle.close()
    }
  })

  it('런 목록에 severity 분포가 붙는다', async () => {
    const reviewId = withFixtureDb((db) => {
      const { review: r } = startReview(db, {
        reviewKey: 'k1',
        repoId: REPO,
        patchId: 'p1',
        trigger: 'cli',
        provider: 'local-claude-code',
      })
      saveFindings(db, [
        findingRow({ id: 'a', reviewId: r.id, severity: 'critical' }),
        findingRow({ id: 'b', reviewId: r.id, severity: 'critical' }),
        findingRow({ id: 'c', reviewId: r.id, severity: 'minor' }),
      ])
      finishReview(db, r.id, { status: 'success', toolsRan: 2, heldCount: 0 })
      return r.id
    })
    const port = await findFreePort(DEFAULT_PORT + 1000)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({ port, noStatic: true })
    try {
      const url = `http://${HOST}:${port}/api/repos/${encodeURIComponent(REPO)}/reviews`
      const body = (await (await fetch(url)).json()) as {
        reviews: Array<{
          id: number
          findings: number
          bySeverity: Record<string, number>
          status: string
        }>
      }
      const row = body.reviews.find((x) => x.id === reviewId)
      expect(row?.findings).toBe(3)
      expect(row?.bySeverity.critical).toBe(2)
      expect(row?.bySeverity.minor).toBe(1)
      expect(row?.status).toBe('success')
    } finally {
      await handle.close()
    }
  })
})

describe('리뷰 상세 (판단 계층)', () => {
  const seed = (over: { status?: 'running' | 'success'; toolsRan?: number } = {}): number =>
    withFixtureDb((db) => {
      const { review: r } = startReview(db, {
        reviewKey: 'k1',
        repoId: REPO,
        patchId: 'p1',
        trigger: 'cli',
        provider: 'local-claude-code',
      })
      saveFindings(db, [
        findingRow({ id: 'crit', reviewId: r.id, severity: 'critical' }),
        findingRow({ id: 'min', reviewId: r.id, severity: 'minor' }),
        findingRow({ id: 'plaus', reviewId: r.id, severity: 'major', verdict: 'PLAUSIBLE' }),
      ])
      if (over.status !== 'running') {
        finishReview(db, r.id, {
          status: 'success',
          ...(over.toolsRan !== undefined ? { toolsRan: over.toolsRan } : {}),
          heldCount: 0,
        })
      }
      return r.id
    })

  it('진행 중 리뷰의 rationale 이 undefined 를 말하지 않는다', async () => {
    // `running` 을 5상태로 캐스팅하면 `리뷰가 undefined 로 끝났다` 가 나왔다.
    const id = seed({ status: 'running' })
    const port = await findFreePort(DEFAULT_PORT + 1020)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({ port, noStatic: true })
    try {
      const body = (await (await fetch(`http://${HOST}:${port}/api/reviews/${id}`)).json()) as {
        status: string
        readiness: { rationale: string; confidence: string }
      }
      expect(body.status).toBe('running')
      expect(body.readiness.rationale).not.toContain('undefined')
      expect(body.readiness.rationale).toContain('진행 중')
      expect(body.readiness.confidence).toBe('low')
    } finally {
      await handle.close()
    }
  })

  it('PLAUSIBLE 은 severity 와 무관하게 pending 이다', async () => {
    const id = seed()
    const port = await findFreePort(DEFAULT_PORT + 1040)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({ port, noStatic: true })
    try {
      const body = (await (await fetch(`http://${HOST}:${port}/api/reviews/${id}`)).json()) as {
        triage: Record<string, Array<{ id: string }>>
      }
      expect(body.triage.pending?.map((f) => f.id)).toEqual(['plaus'])
      expect(body.triage.blockers?.map((f) => f.id)).toEqual(['crit'])
      expect(body.triage.advisory?.map((f) => f.id)).toEqual(['min'])
    } finally {
      await handle.close()
    }
  })

  it('필터는 판정을 바꾸지 않는다 — readiness 는 전체를 본다', async () => {
    // minor 만 골라 본 사용자에게 Ready 라고 말하면 critical 을 숨긴 채
    // 머지를 권하는 셈이다.
    const id = seed({ toolsRan: 2 })
    const port = await findFreePort(DEFAULT_PORT + 1060)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({ port, noStatic: true })
    try {
      const url = `http://${HOST}:${port}/api/reviews/${id}?severity=minor`
      const body = (await (await fetch(url)).json()) as {
        readiness: { band: string }
        triage: Record<string, unknown[]>
        total: number
        visible: number
      }
      expect(body.readiness.band).toBe('Blocked')
      expect(body.total).toBe(3)
      expect(body.visible).toBe(1)
      expect(body.triage.blockers).toHaveLength(0)
    } finally {
      await handle.close()
    }
  })

  it('근거 카운터가 기록됐으면 confidence 가 올라간다', async () => {
    const id = seed({ toolsRan: 2 })
    const port = await findFreePort(DEFAULT_PORT + 1080)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({ port, noStatic: true })
    try {
      const body = (await (await fetch(`http://${HOST}:${port}/api/reviews/${id}`)).json()) as {
        toolsRan: number
        heldCount: number
        readiness: { confidence: string }
      }
      expect(body.toolsRan).toBe(2)
      expect(body.heldCount).toBe(0)
      expect(body.readiness.confidence).toBe('high')
    } finally {
      await handle.close()
    }
  })

  it('기록되지 않은 옛 리뷰는 과신하지 않는다', async () => {
    // `toolsRan` 이 null 인 것은 "0개 돌았다"가 아니라 "모른다"다.
    const id = seed()
    const port = await findFreePort(DEFAULT_PORT + 1100)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({ port, noStatic: true })
    try {
      const body = (await (await fetch(`http://${HOST}:${port}/api/reviews/${id}`)).json()) as {
        readiness: { confidence: string }
      }
      expect(body.readiness.confidence).toBe('medium')
    } finally {
      await handle.close()
    }
  })

  it('모르는 severity 필터는 무시한다 — 조용히 전부 걸러내지 않는다', async () => {
    const id = seed()
    const port = await findFreePort(DEFAULT_PORT + 1120)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({ port, noStatic: true })
    try {
      const url = `http://${HOST}:${port}/api/reviews/${id}?severity=urgent`
      const body = (await (await fetch(url)).json()) as { visible: number }
      expect(body.visible).toBe(3)
    } finally {
      await handle.close()
    }
  })
})

describe('finding 무시', () => {
  it('repoId 없이는 거부한다', async () => {
    const port = await findFreePort(DEFAULT_PORT + 1140)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({ port, noStatic: true })
    try {
      const res = await fetch(`http://${HOST}:${port}/api/findings/abc/dismiss`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Veriqo-Token': handle.info.token },
        body: JSON.stringify({}),
      })
      expect(res.status).toBe(400)
    } finally {
      await handle.close()
    }
  })

  it('무시한 finding 이 상세에서 사라진다', async () => {
    const id = withFixtureDb((db) => {
      const { review: r } = startReview(db, {
        reviewKey: 'k1',
        repoId: REPO,
        patchId: 'p1',
        trigger: 'cli',
        provider: 'local-claude-code',
      })
      saveFindings(db, [
        findingRow({ id: 'keep', reviewId: r.id }),
        findingRow({ id: 'drop', reviewId: r.id }),
      ])
      finishReview(db, r.id, { status: 'success', toolsRan: 1, heldCount: 0 })
      return r.id
    })
    const port = await findFreePort(DEFAULT_PORT + 1160)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({ port, noStatic: true })
    try {
      const res = await fetch(`http://${HOST}:${port}/api/findings/drop/dismiss`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Veriqo-Token': handle.info.token },
        body: JSON.stringify({ repoId: REPO, reason: '의도한 동작이다' }),
      })
      expect(res.status).toBe(200)

      const body = (await (await fetch(`http://${HOST}:${port}/api/reviews/${id}`)).json()) as {
        total: number
        triage: Record<string, Array<{ id: string }>>
      }
      expect(body.total).toBe(1)
      expect(body.triage.highPriority?.map((f) => f.id)).toEqual(['keep'])
    } finally {
      await handle.close()
    }
  })
})

describe('조직 감시 설정', () => {
  it('새 조직은 꺼진 채로 추가된다', async () => {
    // 추가하는 순간 실제 리뷰가 돌고 PR 에 코멘트가 달린다. 목록에 넣는 것과
    // 켜는 것은 사용자에게 다른 행동이다.
    const port = await findFreePort(DEFAULT_PORT + 1220)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({ port, noStatic: true })
    try {
      const res = await post(port, handle.info.token, '/api/orgs', { org: 'acme' })
      expect(res.status).toBe(200)
      const body = (await res.json()) as { enabled: boolean }
      expect(body.enabled).toBe(false)
    } finally {
      await handle.close()
    }
  })

  it('명시적으로 켜면 켜진다', async () => {
    const port = await findFreePort(DEFAULT_PORT + 1240)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({ port, noStatic: true })
    try {
      await post(port, handle.info.token, '/api/orgs', { org: 'o' })
      const res = await post(port, handle.info.token, '/api/orgs', { org: 'o', enabled: true })
      expect(((await res.json()) as { enabled: boolean }).enabled).toBe(true)
    } finally {
      await handle.close()
    }
  })

  it('간격만 바꿔도 켜짐 상태가 유지된다', async () => {
    // 간격을 고치다 감시가 조용히 꺼지면 안 된다.
    const port = await findFreePort(DEFAULT_PORT + 1260)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({ port, noStatic: true })
    try {
      await post(port, handle.info.token, '/api/orgs', { org: 'o', enabled: true })
      await post(port, handle.info.token, '/api/orgs', { org: 'o', intervalSeconds: 120 })
      const list = (await (await fetch(`http://${HOST}:${port}/api/orgs`)).json()) as {
        orgs: Array<{ enabled: boolean; intervalSeconds: number }>
      }
      expect(list.orgs[0]?.enabled).toBe(true)
      expect(list.orgs[0]?.intervalSeconds).toBe(120)
    } finally {
      await handle.close()
    }
  })

  it('잘못된 조직 이름과 범위를 거부한다', async () => {
    const port = await findFreePort(DEFAULT_PORT + 1280)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({ port, noStatic: true })
    try {
      for (const body of [
        { org: 'a/b' },
        { org: '' },
        { org: 'o', intervalSeconds: 5 },
        { org: 'o', maxPerCycle: 0 },
      ]) {
        const res = await post(port, handle.info.token, '/api/orgs', body)
        expect(res.status, JSON.stringify(body)).toBe(400)
      }
    } finally {
      await handle.close()
    }
  })

  it('poll 을 주지 않으면 watching 이 false 다 — 저장은 되지만 돌지 않는다', async () => {
    const port = await findFreePort(DEFAULT_PORT + 1300)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({ port, noStatic: true })
    try {
      const body = (await (await fetch(`http://${HOST}:${port}/api/orgs`)).json()) as {
        watching: boolean
      }
      expect(body.watching).toBe(false)
    } finally {
      await handle.close()
    }
  })

  it('감시 목록에서 뺀다', async () => {
    const port = await findFreePort(DEFAULT_PORT + 1320)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({ port, noStatic: true })
    try {
      await post(port, handle.info.token, '/api/orgs', { org: 'o' })
      expect((await post(port, handle.info.token, '/api/orgs/o/remove', {})).status).toBe(200)
      expect((await post(port, handle.info.token, '/api/orgs/o/remove', {})).status).toBe(404)
    } finally {
      await handle.close()
    }
  })
})

/** CSRF 토큰과 Origin 을 붙여 POST 한다 */
async function post(port: number, token: string, path: string, body: unknown): Promise<Response> {
  return await fetch(`http://${HOST}:${port}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Veriqo-Token': token,
      Origin: `http://${HOST}:${port}`,
    },
    body: JSON.stringify(body),
  })
}

describe('learnings API', () => {
  /** 데몬과 **같은 DB** 를 연다 — 데몬은 `openDb()` 로 기본 경로를 쓴다 */
  const seed = (over: Record<string, unknown> = {}) => {
    const db = openDb()
    try {
      return addLearning(db, { repoId: REPO, text: '에러를 삼키지 마라', ...over })
    } finally {
      closeDb(db)
    }
  }
  const rows = () => {
    const db = openDb()
    try {
      return listLearnings(db)
    } finally {
      closeDb(db)
    }
  }

  const withDaemon = async (
    offset: number,
    fn: (port: number, token: string) => Promise<void>,
  ): Promise<void> => {
    const port = await findFreePort(DEFAULT_PORT + offset)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({ port, noStatic: true })
    try {
      await fn(port, handle.info.token)
    } finally {
      await handle.close()
    }
  }

  it('목록과 KPI 를 함께 준다', async () => {
    seed()
    seed({ text: '테스트를 지우지 마라' })
    await withDaemon(1400, async (port) => {
      const res = await fetch(`http://${HOST}:${port}/api/learnings`)
      expect(res.status).toBe(200)
      const body = (await res.json()) as { learnings: unknown[]; stats: { total: number } }
      expect(body.learnings).toHaveLength(2)
      expect(body.stats.total).toBe(2)
    })
  })

  it('KPI 는 필터와 무관하게 전체를 센다 — 필터에 따라 흔들리면 총계를 알 수 없다', async () => {
    seed({ status: 'approved' })
    seed({ status: 'pending' })
    await withDaemon(1420, async (port) => {
      const res = await fetch(`http://${HOST}:${port}/api/learnings?status=approved`)
      const body = (await res.json()) as { learnings: unknown[]; stats: { total: number } }
      expect(body.learnings).toHaveLength(1)
      expect(body.stats.total).toBe(2)
    })
  })

  it('null 을 내보내지 않는다 — 빈 칸이 UI 에 그대로 나온다', async () => {
    seed()
    await withDaemon(1440, async (port) => {
      const res = await fetch(`http://${HOST}:${port}/api/learnings`)
      const body = (await res.json()) as { learnings: Array<Record<string, unknown>> }
      expect(body.learnings[0]).not.toHaveProperty('filePattern')
      expect(body.learnings[0]).not.toHaveProperty('lastUsedAt')
    })
  })

  it('텍스트를 고친다', async () => {
    const l = seed()
    await withDaemon(1460, async (port, token) => {
      const res = await post(port, token, `/api/learnings/${l.id}/update`, { text: '새 규약' })
      expect(res.status).toBe(200)
    })
    expect(rows()[0]?.text).toBe('새 규약')
  })

  it('빈 텍스트로 덮지 않는다 — 실수로 지우면 복구할 수 없다', async () => {
    const l = seed()
    await withDaemon(1480, async (port, token) => {
      const res = await post(port, token, `/api/learnings/${l.id}/update`, { text: '   ' })
      expect(res.status).toBe(400)
    })
    expect(rows()[0]?.text).toBe('에러를 삼키지 마라')
  })

  it('승인한다', async () => {
    const l = seed()
    await withDaemon(1500, async (port, token) => {
      await post(port, token, `/api/learnings/${l.id}/update`, { status: 'approved' })
    })
    expect(rows()[0]?.status).toBe('approved')
  })

  it('없는 id 를 조용히 넘기지 않는다', async () => {
    await withDaemon(1520, async (port, token) => {
      expect((await post(port, token, '/api/learnings/999/update', { text: 'x' })).status).toBe(404)
      expect((await post(port, token, '/api/learnings/999/delete', {})).status).toBe(404)
    })
  })

  it('삭제한다', async () => {
    const l = seed()
    await withDaemon(1540, async (port, token) => {
      expect((await post(port, token, `/api/learnings/${l.id}/delete`, {})).status).toBe(200)
    })
    expect(rows()).toHaveLength(0)
  })

  it('전체 삭제는 확인 문구를 요구한다 — 한 번의 클릭으로 두지 않는다', async () => {
    seed()
    await withDaemon(1560, async (port, token) => {
      expect((await post(port, token, '/api/learnings/purge', {})).status).toBe(400)
      expect(rows()).toHaveLength(1)
      const ok = await post(port, token, '/api/learnings/purge', { confirm: PURGE_CONFIRM })
      expect(ok.status).toBe(200)
    })
    expect(rows()).toHaveLength(0)
  })

  it('쓰기는 CSRF 토큰을 요구한다', async () => {
    const l = seed()
    await withDaemon(1580, async (port) => {
      const res = await fetch(`http://${HOST}:${port}/api/learnings/${l.id}/delete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: `http://${HOST}:${port}` },
        body: '{}',
      })
      expect(res.status).toBe(403)
    })
    expect(rows()).toHaveLength(1)
  })
})

describe('경로 가두기', () => {
  it('리포 안의 상대 경로를 받는다', () => {
    expect(insideRepo('/repo', 'src/a.ts')).toBe('/repo/src/a.ts')
  })

  it('`./` 를 받는다', () => {
    expect(insideRepo('/repo', './src/a.ts')).toBe('/repo/src/a.ts')
  })

  it('절대 경로를 거부한다 — 브라우저가 보낸 경로는 신뢰할 수 없다', () => {
    expect(insideRepo('/repo', '/etc/passwd')).toBeUndefined()
  })

  it('상위 탈출을 거부한다', () => {
    expect(insideRepo('/repo', '../../.ssh/id_rsa')).toBeUndefined()
    expect(insideRepo('/repo', 'src/../../out.txt')).toBeUndefined()
  })

  it('홈을 거부한다', () => {
    expect(insideRepo('/repo', '~/.ssh/id_rsa')).toBeUndefined()
  })

  it('리포 루트 자체를 거부한다 — 디렉터리는 읽을 것이 아니다', () => {
    expect(insideRepo('/repo', '.')).toBeUndefined()
  })
})

describe('PR URL', () => {
  it('github 리포 + PR 번호면 만든다', () => {
    expect(prUrlOf('github.com/acme/app', 7)).toBe('https://github.com/acme/app/pull/7')
  })

  it('PR 번호가 없으면 만들지 않는다 — 로컬 리뷰에는 PR 이 없다', () => {
    expect(prUrlOf('github.com/acme/app', null)).toBeUndefined()
  })

  it('로컬 경로를 리포 id 로 쓰면 만들지 않는다 — 404 로 가는 링크가 생긴다', () => {
    expect(prUrlOf('/Users/me/veriqo', 7)).toBeUndefined()
  })

  it('github 가 아니면 만들지 않는다', () => {
    expect(prUrlOf('gitlab.com/acme/app', 7)).toBeUndefined()
  })
})

describe('blame 파싱', () => {
  const porcelain = [
    `${'a'.repeat(40)} 1 12 1`,
    'author Dongjun',
    'author-time 1700000000',
    'summary 세션 검증 추가',
    '\tconst x = 1',
    `${'b'.repeat(40)} 2 13 1`,
    'author Someone Else',
    'author-time 1700000100',
    '\tconst y = 2',
  ].join('\n')

  it('줄마다 커밋·작성자·시각을 붙인다', () => {
    const r = parseBlame(porcelain)
    expect(r).toHaveLength(2)
    expect(r[0]).toMatchObject({ line: 12, author: 'Dongjun', at: 1700000000 })
    expect(r[0]?.text).toBe('const x = 1')
  })

  it('헤더를 내용으로 세지 않는다 — 커밋 메타가 코드처럼 보이면 안 된다', () => {
    const texts = parseBlame(porcelain).map((l) => l.text)
    expect(texts.some((t) => t.startsWith('author'))).toBe(false)
    expect(texts.some((t) => t.startsWith('summary'))).toBe(false)
  })

  it('두 번째 줄의 작성자가 섞이지 않는다', () => {
    expect(parseBlame(porcelain)[1]?.author).toBe('Someone Else')
  })

  it('빈 입력은 빈 배열이다', () => {
    expect(parseBlame('')).toEqual([])
  })

  it('탭 줄이 없으면 아무것도 만들지 않는다 — 불완전한 블록을 지어내지 않는다', () => {
    expect(parseBlame(`${'a'.repeat(40)} 1 1 1\nauthor X`)).toEqual([])
  })
})

describe('learnings 유사도 검색', () => {
  const seed = (text: string) => {
    const db = openDb()
    try {
      return addLearning(db, { repoId: REPO, text })
    } finally {
      closeDb(db)
    }
  }

  const withDaemon = async (offset: number, fn: (port: number) => Promise<void>) => {
    const port = await findFreePort(DEFAULT_PORT + offset)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({ port, noStatic: true })
    try {
      await fn(port)
    } finally {
      await handle.close()
    }
  }

  it('어휘가 겹치는 것을 위로 올린다', async () => {
    seed('세션 토큰을 상수 시간으로 비교한다')
    seed('데이터베이스 마이그레이션 순서')
    await withDaemon(1600, async (port) => {
      const r = await fetch(
        `http://${HOST}:${port}/api/learnings?q=${encodeURIComponent('토큰 비교')}`,
      )
      const body = (await r.json()) as { learnings: Array<{ text: string }>; searchNote?: string }
      expect(body.learnings[0]?.text).toContain('토큰')
    })
  })

  it('안 겹치면 결과에서 뺀다', async () => {
    seed('세션 토큰을 상수 시간으로 비교한다')
    await withDaemon(1620, async (port) => {
      const r = await fetch(`http://${HOST}:${port}/api/learnings?q=kubernetes`)
      const body = (await r.json()) as { learnings: unknown[] }
      expect(body.learnings).toHaveLength(0)
    })
  })

  it('어휘 유사도임을 응답에 적는다 — 의미 검색으로 읽으면 우리 버그로 오해한다', async () => {
    seed('세션 토큰')
    await withDaemon(1640, async (port) => {
      const r = await fetch(`http://${HOST}:${port}/api/learnings?q=${encodeURIComponent('토큰')}`)
      const body = (await r.json()) as { searchNote?: string }
      expect(body.searchNote).toContain('어휘 유사도')
    })
  })

  it('질의가 없으면 전부 주고 안내도 없다', async () => {
    seed('세션 토큰')
    seed('다른 규약')
    await withDaemon(1660, async (port) => {
      const r = await fetch(`http://${HOST}:${port}/api/learnings`)
      const body = (await r.json()) as { learnings: unknown[]; searchNote?: string }
      expect(body.learnings).toHaveLength(2)
      expect(body.searchNote).toBeUndefined()
    })
  })

  it('KPI 는 검색과 무관하게 전체를 센다', async () => {
    seed('세션 토큰')
    seed('다른 규약')
    await withDaemon(1680, async (port) => {
      const r = await fetch(`http://${HOST}:${port}/api/learnings?q=${encodeURIComponent('토큰')}`)
      const body = (await r.json()) as { learnings: unknown[]; stats: { total: number } }
      expect(body.learnings.length).toBeLessThan(2)
      expect(body.stats.total).toBe(2)
    })
  })
})

describe('리뷰 diff', () => {
  /**
   * diff 는 저장하지 않고 `base_sha` + `head_sha` 로 다시 뜬다. 그래서
   * **"못 준다"의 이유가 여러 가지**이고, 그것을 구별해 말하지 않으면
   * 사용자가 빈 화면을 "변경 없음"으로 읽는다.
   */
  it('없는 리뷰는 404 다', async () => {
    const port = await findFreePort(DEFAULT_PORT + 790)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({ port })
    try {
      const res = await fetch(`http://${HOST}:${port}/api/reviews/999999/diff`)
      expect(res.status).toBe(404)
    } finally {
      await handle.close()
    }
  })

  it('id 가 숫자가 아니면 400 이다', async () => {
    const port = await findFreePort(DEFAULT_PORT + 792)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({ port })
    try {
      const res = await fetch(`http://${HOST}:${port}/api/reviews/abc/diff`)
      expect(res.status).toBe(400)
    } finally {
      await handle.close()
    }
  })
})

describe('웹훅 경로', () => {
  /**
   * 공개 주소는 Basic 인증이 걸려 있는데 GitHub 의 웹훅 POST 는 그것을 하지
   * 못한다 (ADR-0002). 그래서 이 경로만 예외이고 **대신 HMAC 서명을 요구한다** —
   * 인증이 사라지는 것이 아니라 다른 인증으로 바뀌는 것이다.
   */
  it('시크릿이 없으면 서명이 맞아도 거절한다', async () => {
    const port = await findFreePort(DEFAULT_PORT + 800)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({ port })
    try {
      const body = JSON.stringify({ action: 'opened' })
      const res = await fetch(`http://${HOST}:${port}/api/webhook/github`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-GitHub-Event': 'pull_request',
          'X-Hub-Signature-256': `sha256=${createHmac('sha256', 'any').update(body).digest('hex')}`,
        },
        body,
      })
      expect(res.status).toBe(401)
    } finally {
      await handle.close()
    }
  })

  it('감시를 끄면 웹훅도 멈춘다', async () => {
    /**
     * 예전에는 `enabled` 를 보지 않아서, 대시보드에서 감시를 꺼도 웹훅이 오면
     * 리뷰가 그대로 돌았다. 사용자는 껐다고 믿는데 계속 도는 것이고, 리뷰 한
     * 건이 $10 이므로 조용한 지출이 된다.
     */
    const port = await findFreePort(DEFAULT_PORT + 806)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const secret = 'test-secret-value'
    const seen: string[] = []
    const handle = await startDaemon({
      port,
      webhookSecret: secret,
      onWebhook: async (a) => {
        seen.push(a.kind)
      },
    })
    try {
      await post(port, handle.info.token, '/api/orgs', { org: 'acme', enabled: false })
      const body = JSON.stringify({
        action: 'opened',
        repository: { name: 'web', owner: { login: 'acme' } },
        pull_request: { number: 7 },
      })
      const res = await fetch(`http://${HOST}:${port}/api/webhook/github`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-GitHub-Event': 'pull_request',
          'X-GitHub-Delivery': 'd-off',
          'X-Hub-Signature-256': `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`,
        },
        body,
      })
      // 서명은 맞으므로 200 이되 **실행하지 않는다.**
      expect(res.status).toBe(200)
      expect(seen, '꺼져 있으면 리뷰가 돌면 안 된다').toEqual([])
    } finally {
      await handle.close()
    }
  })

  it('등록하지 않은 조직은 돌지 않는다 — App 이 공개라 누구나 설치할 수 있다', async () => {
    const port = await findFreePort(DEFAULT_PORT + 807)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const secret = 'test-secret-value'
    const seen: string[] = []
    const handle = await startDaemon({
      port,
      webhookSecret: secret,
      onWebhook: async (a) => {
        seen.push(a.kind)
      },
    })
    try {
      const body = JSON.stringify({
        action: 'opened',
        repository: { name: 'web', owner: { login: 'never-registered' } },
        pull_request: { number: 7 },
      })
      const res = await fetch(`http://${HOST}:${port}/api/webhook/github`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-GitHub-Event': 'pull_request',
          'X-GitHub-Delivery': 'd-unreg',
          'X-Hub-Signature-256': `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`,
        },
        body,
      })
      // 서명은 맞지만 **우리가 등록한 조직이 아니다.** 모르는 리포를 클론해서
      // 리뷰하고 코멘트를 올리면 안 된다 — 우리 모델 한도로 도는 일이다.
      expect(res.status).toBe(200)
      expect(seen, '등록하지 않은 조직의 웹훅으로 리뷰가 돌면 안 된다').toEqual([])
    } finally {
      await handle.close()
    }
  })

  it('서명이 맞으면 받는다 — CSRF 토큰 없이도', async () => {
    const port = await findFreePort(DEFAULT_PORT + 802)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const secret = 'test-secret-value'
    const seen: string[] = []
    const handle = await startDaemon({
      port,
      webhookSecret: secret,
      onWebhook: async (a) => {
        seen.push(a.kind)
      },
    })
    try {
      // 등록한 조직만 돈다 (App 이 공개라 누구나 설치할 수 있다).
      await post(port, handle.info.token, '/api/orgs', { org: 'acme', enabled: true })
      const body = JSON.stringify({
        action: 'opened',
        repository: { name: 'web', owner: { login: 'acme' } },
        pull_request: { number: 7 },
      })
      const res = await fetch(`http://${HOST}:${port}/api/webhook/github`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-GitHub-Event': 'pull_request',
          'X-GitHub-Delivery': 'd-1',
          'X-Hub-Signature-256': `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`,
        },
        body,
      })
      expect(res.status).toBe(202)
      // **즉시 답한다.** GitHub 은 10초를 주는데 리뷰는 분 단위다.
      expect((await res.json()) as { accepted?: string }).toMatchObject({ accepted: 'review' })
    } finally {
      await handle.close()
    }
  })

  it('서명이 틀리면 거절한다', async () => {
    const port = await findFreePort(DEFAULT_PORT + 804)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({ port, webhookSecret: 'right' })
    try {
      const body = '{}'
      const res = await fetch(`http://${HOST}:${port}/api/webhook/github`, {
        method: 'POST',
        headers: {
          'X-GitHub-Event': 'ping',
          'X-Hub-Signature-256': `sha256=${createHmac('sha256', 'wrong').update(body).digest('hex')}`,
        },
        body,
      })
      expect(res.status).toBe(401)
    } finally {
      await handle.close()
    }
  })

  it('같은 배달을 두 번 처리하지 않는다', async () => {
    const port = await findFreePort(DEFAULT_PORT + 806)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const secret = 'test-secret-value'
    let calls = 0
    const handle = await startDaemon({
      port,
      webhookSecret: secret,
      onWebhook: async () => {
        calls += 1
      },
    })
    try {
      await post(port, handle.info.token, '/api/orgs', { org: 'acme', enabled: true })
      const body = JSON.stringify({
        action: 'opened',
        repository: { name: 'web', owner: { login: 'acme' } },
        pull_request: { number: 7 },
      })
      const send = () =>
        fetch(`http://${HOST}:${port}/api/webhook/github`, {
          method: 'POST',
          headers: {
            'X-GitHub-Event': 'pull_request',
            'X-GitHub-Delivery': 'same-id',
            'X-Hub-Signature-256': `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`,
          },
          body,
        })
      await send()
      const second = await send()
      expect((await second.json()) as { deduped?: boolean }).toMatchObject({ deduped: true })
      // 잠깐 기다려도 두 번째는 실행되지 않는다.
      await new Promise((r) => setTimeout(r, 50))
      expect(calls).toBe(1)
    } finally {
      await handle.close()
    }
  })
})
