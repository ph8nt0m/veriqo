import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEVIN_MAX_SESSIONS } from '@veriqo/core'
import { closeDb, openDb, saveStack } from '@veriqo/store'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_PORT, findFreePort, HOST } from './discovery.js'
import { startDaemon } from './server.js'

/**
 * 운영 중 불편했던 것들 — 리뷰 하나 취소, 도는 리뷰가 끝나면 재시작, 지금 상태 보기.
 *
 * 재시작 대기 플래그가 프로세스 전역이라 파일을 따로 둔다 — 같은 파일의 다른
 * 테스트가 "재시작 대기 중"으로 보이면 리뷰 요청이 전부 503 이 된다.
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

describe('운영 API', () => {
  it('지금 상태를 한 번에 보여 준다', async () => {
    const port = await findFreePort(DEFAULT_PORT + 1400)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({ port, noStatic: true })
    try {
      const body = (await (await fetch(`http://${HOST}:${port}/api/status`)).json()) as Record<
        string,
        unknown
      >
      expect(body.pid).toBe(process.pid)
      expect(body.draining).toBe(false)
      expect(body.reviews).toEqual([])
      // 열어 둔 자리 수도 같이 본다 — 한도에 걸려 줄어들면 화면에서 보여야 한다.
      expect(body.devin).toEqual({ inFlight: 0, queued: 0, limit: DEVIN_MAX_SESSIONS })
    } finally {
      await handle.close()
    }
  })

  it('돌고 있지 않은 리뷰를 취소하면 404 다', async () => {
    const port = await findFreePort(DEFAULT_PORT + 1420)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({ port, noStatic: true })
    try {
      const res = await fetch(`http://${HOST}:${port}/api/reviews/999999/cancel`, {
        method: 'POST',
        headers: { 'X-Veriqo-Token': handle.info.token },
      })
      expect(res.status).toBe(404)
    } finally {
      await handle.close()
    }
  })

  it('재시작 대기: 새 리뷰를 받지 않고, 도는 것이 없으면 곧바로 내려간다', async () => {
    const port = await findFreePort(DEFAULT_PORT + 1440)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    let drained = 0
    const handle = await startDaemon({
      port,
      noStatic: true,
      onDrained: () => {
        drained += 1
      },
    })
    try {
      const auth = { 'X-Veriqo-Token': handle.info.token }
      const res = await fetch(`http://${HOST}:${port}/api/drain`, { method: 'POST', headers: auth })
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ draining: true, waiting: [] })
      for (let i = 0; i < 50 && drained === 0; i++) await new Promise((r) => setTimeout(r, 50))
      expect(drained).toBe(1)

      // 새 리뷰는 받지 않는다 — 재시작 뒤에 다시 받는다.
      const review = await fetch(`http://${HOST}:${port}/api/review`, {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ cwd: tmpdir() }),
      })
      expect(review.status).toBe(503)
      const status = (await (await fetch(`http://${HOST}:${port}/api/status`)).json()) as {
        draining: boolean
      }
      expect(status.draining).toBe(true)
    } finally {
      await handle.close()
    }
  })

  it('쓰기 요청은 여전히 토큰을 요구한다', async () => {
    const port = await findFreePort(DEFAULT_PORT + 1460)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const handle = await startDaemon({ port, noStatic: true, onDrained: () => {} })
    try {
      const res = await fetch(`http://${HOST}:${port}/api/reviews/1/cancel`, { method: 'POST' })
      expect(res.status).toBe(403)
    } finally {
      await handle.close()
    }
  })
})

describe('Change Stack 은 열 때 만든다', () => {
  /**
   * 모든 PR 에 레이어를 미리 만들면 PR 마다 모델 세션이 하나씩 더 든다. 대시보드가
   * 열면 그때 만들고, 화면은 다 될 때까지 다시 읽는다 — 그 사이 같은 것을 두 번
   * 만들면 안 된다.
   */
  it('처음 열면 만들기 시작하고, 다시 열어도 겹쳐 만들지 않는다', async () => {
    const db = openDb()
    saveStack(db, {
      snapshotId: 'snap-deferred',
      repoId: 'github.com/acme/app',
      origin: 'deferred',
      layers: [],
      notes: ['레이어는 이 화면을 열 때 만든다'],
    })
    closeDb(db)

    const port = await findFreePort(DEFAULT_PORT + 1480)
    if (port === undefined) throw new Error('포트를 찾지 못했다')
    const calls: string[] = []
    let finish: () => void = () => {}
    const handle = await startDaemon({
      port,
      noStatic: true,
      generateStack: (id) => {
        calls.push(id)
        return new Promise<void>((r) => {
          finish = r
        })
      },
    })
    try {
      const url = `http://${HOST}:${port}/api/stacks/snap-deferred`
      const first = (await (await fetch(url)).json()) as { origin: string; originLabel: string }
      expect(first.origin).toBe('deferred')
      expect(first.originLabel).toContain('만드는 중')
      await fetch(url)
      expect(calls).toEqual(['snap-deferred'])
      // 끝난 뒤에 다시 열면 (아직 deferred 라면) 다시 시도한다.
      finish()
      await new Promise((r) => setTimeout(r, 20))
      await fetch(url)
      expect(calls).toHaveLength(2)
    } finally {
      finish()
      await handle.close()
    }
  })
})
