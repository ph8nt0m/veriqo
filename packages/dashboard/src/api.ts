import type { ReviewDetail, ReviewListItem, Session, Severity } from './types'

/**
 * 데몬 API 클라이언트.
 *
 * `fetch` 를 주입받는다 — URL 조립과 오류 처리를 브라우저 없이 테스트해야 한다.
 *
 * **쓰기에는 CSRF 토큰이 필요하다.** 데몬은 인증이 없고 `127.0.0.1` 에만 바인딩
 * 하지만, 남의 페이지가 `localhost` 로 요청을 **보내는 것**은 막을 수 없다.
 * 토큰은 `GET /api/session` 으로 받는다 — 응답에 CORS 헤더가 없으므로
 * 크로스 오리진 스크립트는 요청은 보내도 **읽지는 못한다**.
 */

export type FilterQuery = {
  severity?: Severity
  hideResolved?: boolean
  hideOutdated?: boolean
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

/** 필터를 쿼리스트링으로. **빈 필터는 파라미터를 만들지 않는다** */
export function filterQuery(f: FilterQuery): string {
  const q = new URLSearchParams()
  if (f.severity !== undefined) q.set('severity', f.severity)
  if (f.hideResolved === true) q.set('hideResolved', '1')
  if (f.hideOutdated === true) q.set('hideOutdated', '1')
  const s = q.toString()
  return s === '' ? '' : `?${s}`
}

export function reviewDetailPath(id: number, f: FilterQuery = {}): string {
  return `/api/reviews/${id}${filterQuery(f)}`
}

export function reviewListPath(repoId: string): string {
  // repoId 는 `github.com/acme/app` 처럼 슬래시를 포함한다. 반드시 인코딩한다 —
  // 안 하면 경로가 쪼개져 다른 리포의 목록이 온다.
  return `/api/repos/${encodeURIComponent(repoId)}/reviews`
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export class Client {
  private token: string | undefined

  constructor(
    private readonly fetchImpl: FetchLike,
    private readonly base = '',
  ) {}

  private async json<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await this.fetchImpl(`${this.base}${path}`, init)
    if (!res.ok) {
      const body = await res.text().catch(() => '')
      let message = `${res.status} ${res.statusText}`
      try {
        const parsed = JSON.parse(body) as { error?: unknown }
        if (typeof parsed.error === 'string') message = parsed.error
      } catch {
        if (body !== '') message = body.slice(0, 300)
      }
      throw new ApiError(message, res.status)
    }
    return (await res.json()) as T
  }

  async session(): Promise<Session> {
    const s = await this.json<Session>('/api/session')
    this.token = s.token
    return s
  }

  async repos(): Promise<{ repos: import('./types').RepoEntry[] }> {
    return await this.json('/api/repos')
  }

  async orgs(): Promise<import('./types').OrgsResponse> {
    return await this.json('/api/orgs')
  }

  async saveOrg(input: {
    org: string
    enabled?: boolean
    intervalSeconds?: number
    maxPerCycle?: number
    commands?: boolean
  }): Promise<{ org: string; enabled: boolean }> {
    return await this.write('/api/orgs', input)
  }

  async removeOrg(org: string): Promise<{ ok: true }> {
    return await this.write(`/api/orgs/${encodeURIComponent(org)}/remove`, {})
  }

  async reviews(repoId: string): Promise<{ reviews: ReviewListItem[] }> {
    return await this.json(reviewListPath(repoId))
  }

  async review(id: number, filter: FilterQuery = {}): Promise<ReviewDetail> {
    return await this.json(reviewDetailPath(id, filter))
  }

  /** 쓰기. 토큰이 없으면 먼저 받아 온다 */
  private async write<T>(path: string, body: unknown): Promise<T> {
    if (this.token === undefined) await this.session()
    return await this.json<T>(path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        // 토큰이 없으면 데몬이 403 을 준다 — 조용히 성공한 척하지 않는다.
        'X-Veriqo-Token': this.token ?? '',
      },
      body: JSON.stringify(body),
    })
  }

  async runReview(input: { cwd: string; force?: boolean }): Promise<{ reviewId: number }> {
    return await this.write('/api/review', input)
  }

  async dismiss(findingId: string, repoId: string, reason?: string): Promise<{ ok: true }> {
    return await this.write(`/api/findings/${encodeURIComponent(findingId)}/dismiss`, {
      repoId,
      ...(reason !== undefined ? { reason } : {}),
    })
  }
}
