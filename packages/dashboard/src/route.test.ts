import { describe, expect, it } from 'vitest'
import { parseHash, sameRoute, toHash } from './route'

describe('해시 파싱', () => {
  it('빈 해시는 빈 라우트다', () => {
    expect(parseHash('')).toEqual({})
    expect(parseHash('#')).toEqual({})
    expect(parseHash('#/')).toEqual({})
  })

  it('리뷰 id 를 읽는다', () => {
    expect(parseHash('#/reviews/12')).toEqual({ reviewId: 12 })
  })

  it('음수·0·문자 id 를 받지 않는다', () => {
    expect(parseHash('#/reviews/0')).toEqual({})
    expect(parseHash('#/reviews/abc')).toEqual({})
    expect(parseHash('#/reviews/-3')).toEqual({})
  })

  it('필터와 선택을 읽는다', () => {
    expect(parseHash('#/reviews/7?severity=major&hideResolved=1&f=abc')).toEqual({
      reviewId: 7,
      severity: 'major',
      hideResolved: true,
      findingId: 'abc',
    })
  })

  it('모르는 severity 는 무시한다 — 조용히 전부 걸러내지 않는다', () => {
    expect(parseHash('#/reviews/7?severity=urgent')).toEqual({ reviewId: 7 })
  })

  it('토글은 1 일 때만 켠다', () => {
    expect(parseHash('#/reviews/7?hideResolved=0')).toEqual({ reviewId: 7 })
    expect(parseHash('#/reviews/7?hideOutdated=true')).toEqual({ reviewId: 7 })
  })
})

describe('해시 생성', () => {
  it('리뷰가 없으면 루트다', () => {
    expect(toHash({})).toBe('#/')
    expect(toHash({ severity: 'critical' })).toBe('#/')
  })

  it('왕복해도 같다', () => {
    const routes = [
      { reviewId: 3 },
      { reviewId: 3, severity: 'minor' as const },
      { reviewId: 9, hideResolved: true, hideOutdated: true },
      { reviewId: 9, findingId: 'deadbeef', severity: 'critical' as const },
    ]
    for (const r of routes) {
      expect(parseHash(toHash(r)), toHash(r)).toEqual(r)
    }
  })

  it('꺼진 토글은 쿼리를 만들지 않는다', () => {
    expect(toHash({ reviewId: 1, hideResolved: false })).toBe('#/reviews/1')
  })

  it('같은 상태를 비교한다 — 불필요한 history 를 막는다', () => {
    expect(sameRoute({ reviewId: 1 }, { reviewId: 1, hideResolved: false })).toBe(true)
    expect(sameRoute({ reviewId: 1 }, { reviewId: 2 })).toBe(false)
  })
})
