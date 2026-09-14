import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
import { checkOrigin, DaemonError, startDaemon } from './server.js'

/** 테스트가 실제 사용자 설정을 건드리지 않게 XDG 를 갈아둔다 */
let saved: string | undefined
beforeEach(async () => {
  saved = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = await mkdtemp(join(tmpdir(), 'veriqo-xdg-'))
})
afterEach(() => {
  if (saved === undefined) delete process.env.XDG_CONFIG_HOME
  else process.env.XDG_CONFIG_HOME = saved
})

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

describe('바인딩 제한', () => {
  it('localhost 밖으로 열려고 하면 거부한다', async () => {
    // v1 은 인증이 없다. 실수로 열리면 리뷰 데이터가 노출된다.
    await expect(startDaemon({ host: '0.0.0.0' })).rejects.toThrow(DaemonError)
    await expect(startDaemon({ host: '0.0.0.0' })).rejects.toThrow(/인증/)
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
