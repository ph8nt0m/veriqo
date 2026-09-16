import { describe, expect, it } from 'vitest'
import { resolveScope, ScopeError, validateScope } from './scope.js'

/**
 * 스코프 해석 (ADR-0003).
 *
 * `baseCommit` 이 주어진 경로는 git 을 부르지 않으므로 순수 함수처럼 볼 수
 * 있다 — 기본 브랜치 자동 감지 경로만 git 이 필요하다.
 */

describe('스코프 플래그 검증', () => {
  it('모순되는 조합을 리뷰 시작 전에 거부한다', () => {
    expect(() => validateScope({ committed: true, uncommitted: true })).toThrow(ScopeError)
    expect(() => validateScope({ committed: true, includeUntracked: true })).toThrow(ScopeError)
    expect(() => validateScope({ base: 'main', baseCommit: 'abc' })).toThrow(ScopeError)
    expect(() => validateScope({ uncommitted: true, base: 'main' })).toThrow(ScopeError)
  })

  it('head 커밋만 주는 것을 거부한다 — 조용히 다른 범위를 보게 된다', () => {
    // base 를 자동 감지하면 "두 커밋 사이"가 아니라 "감지된 base 부터 head 까지"가 된다.
    expect(() => validateScope({ headCommit: 'bbb' })).toThrow(ScopeError)
  })

  it('head 커밋과 --uncommitted 를 함께 쓰지 못한다', () => {
    expect(() =>
      validateScope({ headCommit: 'bbb', baseCommit: 'aaa', uncommitted: true }),
    ).toThrow(ScopeError)
  })

  it('base + head 는 정상 조합이다', () => {
    expect(() =>
      validateScope({ committed: true, baseCommit: 'aaa', headCommit: 'bbb' }),
    ).not.toThrow()
  })
})

describe('리비전 범위 해석', () => {
  it('base 만 주면 워킹 트리와 비교한다 — 리뷰 시점에는 체크아웃이 곧 head 다', async () => {
    const s = await resolveScope('/nonexistent', { committed: true, baseCommit: 'aaa' })
    expect(s.range).toBe('aaa')
  })

  it('base + head 는 두 커밋 사이로 고정한다', async () => {
    const s = await resolveScope('/nonexistent', {
      committed: true,
      baseCommit: 'aaa',
      headCommit: 'bbb',
    })
    // 이것이 옛 리뷰의 diff 를 다시 뜰 때 필요한 형태다. 클론 하나를 여러 PR 이
    // 나눠 쓰므로, 워킹 트리를 보면 남의 PR 변경이 섞인다.
    expect(s.range).toBe('aaa..bbb')
  })

  it('세 점이 아니라 두 점이다', async () => {
    // `A...B` 는 merge-base 부터인데, `baseCommit` 은 리뷰 시점에 이미
    // merge-base 로 풀린 값이다. 세 점을 쓰면 한 번 더 거슬러 올라간다.
    const s = await resolveScope('/nonexistent', { baseCommit: 'aaa', headCommit: 'bbb' })
    expect(s.range).not.toContain('...')
  })
})
