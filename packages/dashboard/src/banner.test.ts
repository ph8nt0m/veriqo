import { describe, expect, it } from 'vitest'
import { emptyMessage, statusBanner } from './banner'
import type { ViewStatus } from './types'

const NOT_SUCCESS: ViewStatus[] = ['skipped', 'error', 'rate_limited', 'cancelled', 'running']

describe('상태 배너', () => {
  it('success 면 배너가 없다 — 그때만 화면을 그대로 믿는다', () => {
    expect(statusBanner('success')).toBeUndefined()
  })

  it('나머지 다섯 상태는 모두 배너를 만든다', () => {
    for (const s of NOT_SUCCESS) {
      const b = statusBanner(s)
      expect(b, s).toBeDefined()
      expect(b?.title.length, s).toBeGreaterThan(0)
      expect(b?.body.length, s).toBeGreaterThan(0)
    }
  })

  it('실패한 런은 "결함이 없다"로 읽히지 않게 말한다', () => {
    for (const s of ['error', 'rate_limited', 'cancelled', 'skipped'] as ViewStatus[]) {
      expect(statusBanner(s)?.body, s).toContain('아무것도 말해주지 않았다')
    }
  })

  it('진행 중은 실패가 아니다 — 다른 톤과 다른 말을 쓴다', () => {
    const b = statusBanner('running')
    expect(b?.tone).toBe('busy')
    expect(b?.body).not.toContain('아무것도 말해주지 않았다')
    expect(b?.body).toContain('최종 결과가 아니다')
  })

  it('상태 부연을 그대로 싣는다', () => {
    expect(statusBanner('error', 'spawn ENOENT')?.detail).toBe('spawn ENOENT')
  })

  it('빈 부연은 싣지 않는다 — 빈 줄을 렌더하지 않기 위해서다', () => {
    expect(statusBanner('error', '')).not.toHaveProperty('detail')
    expect(statusBanner('error')).not.toHaveProperty('detail')
  })

  it('null 부연도 싣지 않는다 — DB 는 없는 값을 null 로 준다', () => {
    // 이 경계를 막지 않으면 진행 중 리뷰의 배너 아래에 빈 상자가 뜬다.
    expect(statusBanner('running', null)).not.toHaveProperty('detail')
  })

  it('오류와 취소는 다른 톤이다', () => {
    expect(statusBanner('error')?.tone).toBe('bad')
    expect(statusBanner('cancelled')?.tone).toBe('muted')
  })
})

describe('빈 화면 문구', () => {
  it('성공한 빈 화면은 좋은 소식으로 말한다', () => {
    const m = emptyMessage({ status: 'success', total: 0, filtered: false })
    expect(m.title).toContain('없다')
    expect(m.body).toContain('정상적으로')
  })

  it('실패한 빈 화면은 정보 부재로 말한다', () => {
    for (const s of NOT_SUCCESS) {
      const m = emptyMessage({ status: s, total: 0, filtered: false })
      expect(m.body, s).toContain('확인되지 않았다')
    }
  })

  it('필터가 걸러낸 화면은 그 사실을 말한다', () => {
    const m = emptyMessage({ status: 'success', total: 14, filtered: true })
    expect(m.title).toContain('필터')
    expect(m.body).toContain('14개')
  })

  it('필터가 걸려도 런이 실패면 런 얘기를 먼저 한다', () => {
    // 필터 문구가 "14개 있다"고 말하면 실패한 런을 성공으로 읽게 된다.
    const m = emptyMessage({ status: 'error', total: 3, filtered: true })
    expect(m.body).toContain('확인되지 않았다')
  })
})
