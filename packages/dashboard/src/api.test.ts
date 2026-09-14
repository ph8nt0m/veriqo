import { describe, expect, it, vi } from 'vitest'
import { ApiError, Client, filterQuery, reviewDetailPath, reviewListPath } from './api'

const ok = (body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })

describe('쿼리 조립', () => {
  it('빈 필터는 파라미터를 만들지 않는다', () => {
    expect(filterQuery({})).toBe('')
    expect(reviewDetailPath(7)).toBe('/api/reviews/7')
  })

  it('severity 하나만 받는다 — 필터는 한 버킷씩이다', () => {
    expect(filterQuery({ severity: 'critical' })).toBe('?severity=critical')
  })

  it('토글은 1 로 보낸다', () => {
    expect(filterQuery({ hideResolved: true, hideOutdated: true })).toBe(
      '?hideResolved=1&hideOutdated=1',
    )
  })

  it('false 토글은 파라미터를 만들지 않는다', () => {
    expect(filterQuery({ hideResolved: false })).toBe('')
  })

  it('repoId 의 슬래시를 인코딩한다', () => {
    // 인코딩하지 않으면 경로가 쪼개져 다른 리포의 목록이 온다.
    expect(reviewListPath('github.com/acme/app')).toBe('/api/repos/github.com%2Facme%2Fapp/reviews')
  })
})

describe('클라이언트', () => {
  it('데몬의 error 필드를 그대로 메시지로 쓴다', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: 'git 리포가 아니다: /tmp' }), { status: 400 }),
    )
    const c = new Client(fetchImpl)
    await expect(c.review(1)).rejects.toThrow('git 리포가 아니다: /tmp')
  })

  it('JSON 이 아닌 본문도 메시지로 남긴다 — 상태 코드만 보여주지 않는다', async () => {
    const fetchImpl = vi.fn(async () => new Response('gateway exploded', { status: 502 }))
    const c = new Client(fetchImpl)
    await expect(c.review(1)).rejects.toMatchObject({ status: 502, message: 'gateway exploded' })
  })

  it('본문이 비면 상태 줄을 쓴다', async () => {
    const fetchImpl = vi.fn(async () => new Response('', { status: 500 }))
    const c = new Client(fetchImpl)
    await expect(c.review(1)).rejects.toBeInstanceOf(ApiError)
  })

  it('쓰기 전에 세션을 받아 CSRF 토큰을 붙인다', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, ...(init !== undefined ? { init } : {}) })
      if (url.endsWith('/api/session')) {
        return ok({ token: 'tok123', version: 'dev', pid: 1, port: 7391, bundled: true })
      }
      return ok({ reviewId: 9 })
    })
    const c = new Client(fetchImpl)
    await c.runReview({ cwd: '/repo' })

    expect(calls[0]?.url).toBe('/api/session')
    const headers = calls[1]?.init?.headers as Record<string, string>
    expect(headers['X-Veriqo-Token']).toBe('tok123')
  })

  it('토큰을 한 번만 받는다', async () => {
    let sessions = 0
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.endsWith('/api/session')) {
        sessions += 1
        return ok({ token: 't', version: 'dev', pid: 1, port: 7391, bundled: true })
      }
      return ok({ ok: true })
    })
    const c = new Client(fetchImpl)
    await c.dismiss('f1', 'r/one')
    await c.dismiss('f2', 'r/one')
    expect(sessions).toBe(1)
  })

  it('findingId 를 인코딩한다', async () => {
    const urls: string[] = []
    const fetchImpl = vi.fn(async (url: string) => {
      urls.push(url)
      if (url.endsWith('/api/session')) {
        return ok({ token: 't', version: 'dev', pid: 1, port: 7391, bundled: true })
      }
      return ok({ ok: true })
    })
    await new Client(fetchImpl).dismiss('a/b c', 'r')
    expect(urls[1]).toBe('/api/findings/a%2Fb%20c/dismiss')
  })

  it('base 를 붙인다 — 개발 서버에서 다른 오리진을 쓸 수 있어야 한다', async () => {
    const urls: string[] = []
    const fetchImpl = vi.fn(async (url: string) => {
      urls.push(url)
      return ok({ reviews: [] })
    })
    await new Client(fetchImpl, 'http://127.0.0.1:7391').reviews('r/one')
    expect(urls[0]).toBe('http://127.0.0.1:7391/api/repos/r%2Fone/reviews')
  })
})
