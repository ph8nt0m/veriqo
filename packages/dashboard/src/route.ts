import type { Severity } from './types'
import { SEVERITY_ORDER } from './vocab'

/**
 * 해시 라우팅.
 *
 * 화면 상태가 URL 에 있어야 한다 — 리뷰 하나를 다시 열거나 남에게 넘길 때
 * 클릭을 다시 밟게 하면 안 된다 (UX: deep linking).
 *
 * 해시를 쓰는 이유: 데몬이 SPA 폴백을 하지만 정적 서브이므로 경로 라우팅은
 * 자산 요청과 섞인다. 해시는 서버를 건드리지 않는다.
 *
 * 형식: `#/reviews/12?severity=major&hideResolved=1&f=<findingId>`
 */

export type Route = {
  reviewId?: number
  severity?: Severity
  hideResolved?: boolean
  hideOutdated?: boolean
  findingId?: string
}

function isSeverity(v: string): v is Severity {
  return (SEVERITY_ORDER as readonly string[]).includes(v)
}

export function parseHash(hash: string): Route {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash
  const [path = '', query = ''] = raw.split('?', 2)
  const out: Route = {}

  const m = /^\/reviews\/(\d+)$/.exec(path)
  if (m?.[1] !== undefined) {
    const n = Number.parseInt(m[1], 10)
    if (Number.isSafeInteger(n) && n > 0) out.reviewId = n
  }

  const q = new URLSearchParams(query)
  const sev = q.get('severity')
  // **모르는 severity 는 무시한다.** 필터가 조용히 전부를 걸러내면 사용자가
  // 빈 화면을 결함 없음으로 읽는다.
  if (sev !== null && isSeverity(sev)) out.severity = sev
  if (q.get('hideResolved') === '1') out.hideResolved = true
  if (q.get('hideOutdated') === '1') out.hideOutdated = true
  const f = q.get('f')
  if (f !== null && f !== '') out.findingId = f

  return out
}

export function toHash(r: Route): string {
  if (r.reviewId === undefined) return '#/'
  const q = new URLSearchParams()
  if (r.severity !== undefined) q.set('severity', r.severity)
  if (r.hideResolved === true) q.set('hideResolved', '1')
  if (r.hideOutdated === true) q.set('hideOutdated', '1')
  if (r.findingId !== undefined && r.findingId !== '') q.set('f', r.findingId)
  const s = q.toString()
  return `#/reviews/${r.reviewId}${s === '' ? '' : `?${s}`}`
}

/** 같은 상태인가. 불필요한 history 항목을 만들지 않으려고 쓴다 */
export function sameRoute(a: Route, b: Route): boolean {
  return toHash(a) === toHash(b)
}
