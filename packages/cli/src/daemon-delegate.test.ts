import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, expect, it } from 'vitest'
import { postAndWait } from './daemon-command.js'

/**
 * `/api/review` 는 리뷰가 끝나야 응답한다. 전역 `fetch` 는 응답 헤더를 5분만
 * 기다려서, 그보다 긴 리뷰의 위임이 실패하고 CLI 가 인프로세스로 떨어져 데몬이
 * 이미 돌리는 같은 리뷰와 부딪쳤다.
 */
describe('데몬 위임 요청', () => {
  const serve = async (
    handler: Parameters<typeof createServer>[1],
  ): Promise<{ url: string; close: () => void }> => {
    const server = createServer(handler)
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    const { port } = server.address() as AddressInfo
    return { url: `http://127.0.0.1:${port}/api/review`, close: () => server.close() }
  }

  it('응답이 늦어도 끝날 때까지 기다린다', async () => {
    const s = await serve((req, res) => {
      let body = ''
      req.on('data', (c) => (body += c))
      req.on('end', () => {
        // 리뷰가 도는 동안 헤더를 보내지 않는 것과 같다.
        setTimeout(() => {
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(
            JSON.stringify({ echoed: JSON.parse(body), token: req.headers['x-veriqo-token'] }),
          )
        }, 1200)
      })
    })
    try {
      const r = await postAndWait(s.url, 'tok', { combined: true })
      expect(r.status).toBe(200)
      expect(JSON.parse(r.text)).toEqual({ echoed: { combined: true }, token: 'tok' })
    } finally {
      s.close()
    }
  })

  it('실패 응답은 던지지 않고 상태와 본문을 돌려준다', async () => {
    const s = await serve((_req, res) => {
      res.writeHead(409)
      res.end('같은 리뷰가 이미 실행 중이다')
    })
    try {
      const r = await postAndWait(s.url, 'tok', {})
      expect(r.status).toBe(409)
      expect(r.text).toContain('이미 실행 중')
    } finally {
      s.close()
    }
  })

  it('데몬이 없으면 거부한다 — 호출자가 인프로세스로 떨어진다', async () => {
    await expect(postAndWait('http://127.0.0.1:1/api/review', 'tok', {})).rejects.toThrow()
  })
})
