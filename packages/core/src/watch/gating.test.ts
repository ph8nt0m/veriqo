import { describe, expect, it } from 'vitest'
import {
  CLUSTER_THRESHOLD,
  CLUSTER_WINDOW_MS,
  detectPushCluster,
  gatingFrom,
  isSuperseded,
  type PrSnapshot,
  shouldReview,
} from './gating.js'

const pr = (over: Partial<PrSnapshot> = {}): PrSnapshot => ({
  number: 7,
  headSha: 'abc',
  baseRef: 'main',
  authorLogin: 'ph8nt0m',
  draft: false,
  labels: [],
  ...over,
})

describe('기본 게이팅', () => {
  it('평범한 PR 은 리뷰한다', () => {
    expect(shouldReview(pr())).toEqual({ review: true })
  })

  it('draft 는 기본으로 리뷰하지 않는다', () => {
    // draft 는 "아직 보지 마라"는 명시적 신호다.
    const d = shouldReview(pr({ draft: true }))
    expect(d.review).toBe(false)
    if (!d.review) expect(d.reason).toContain('draft')
  })

  it('draft 를 켜면 리뷰한다', () => {
    expect(shouldReview(pr({ draft: true }), { includeDraft: true }).review).toBe(true)
  })

  it('봇 PR 은 기본으로 리뷰하지 않는다', () => {
    const d = shouldReview(pr({ authorLogin: 'dependabot[bot]' }))
    expect(d.review).toBe(false)
    if (!d.review) expect(d.reason).toContain('봇')
  })

  it('봇을 켜면 리뷰한다', () => {
    expect(shouldReview(pr({ authorLogin: 'dependabot[bot]' }), { includeBots: true }).review).toBe(
      true,
    )
  })

  it('draft 가 라벨보다 먼저 판정된다', () => {
    // 사용자 의도가 더 명확한 신호를 먼저 본다.
    const d = shouldReview(pr({ draft: true, labels: ['needs-review'] }), {
      onlyLabels: ['needs-review'],
    })
    expect(d.review).toBe(false)
    if (!d.review) expect(d.reason).toContain('draft')
  })
})

describe('라벨 게이팅', () => {
  it('제외 라벨이 있으면 리뷰하지 않는다', () => {
    const d = shouldReview(pr({ labels: ['wip'] }), { ignoreLabels: ['wip'] })
    expect(d.review).toBe(false)
    if (!d.review) expect(d.reason).toContain('wip')
  })

  it('필요 라벨이 없으면 리뷰하지 않는다', () => {
    const d = shouldReview(pr({ labels: ['chore'] }), { onlyLabels: ['review-me'] })
    expect(d.review).toBe(false)
    if (!d.review) expect(d.reason).toContain('review-me')
  })

  it('필요 라벨이 있으면 리뷰한다', () => {
    expect(shouldReview(pr({ labels: ['review-me'] }), { onlyLabels: ['review-me'] }).review).toBe(
      true,
    )
  })

  it('빈 목록은 조건이 없는 것으로 본다', () => {
    expect(shouldReview(pr(), { onlyLabels: [] }).review).toBe(true)
  })
})

describe('작성자·브랜치 게이팅', () => {
  it('대상 작성자만 리뷰한다', () => {
    const d = shouldReview(pr({ authorLogin: 'someone' }), { onlyAuthors: ['ph8nt0m'] })
    expect(d.review).toBe(false)
    if (!d.review) expect(d.reason).toContain('someone')
  })

  it('base 브랜치를 정확히 비교한다', () => {
    expect(shouldReview(pr({ baseRef: 'main' }), { baseBranches: ['main'] }).review).toBe(true)
    expect(shouldReview(pr({ baseRef: 'dev' }), { baseBranches: ['main'] }).review).toBe(false)
  })

  it('base 브랜치에 정규식을 허용한다', () => {
    expect(
      shouldReview(pr({ baseRef: 'release/1.2' }), { baseBranches: ['release/.*'] }).review,
    ).toBe(true)
  })

  it('잘못된 정규식에 던지지 않는다', () => {
    // 던지면 watch 루프가 멈춘다.
    expect(shouldReview(pr({ baseRef: 'main' }), { baseBranches: ['[invalid'] }).review).toBe(false)
  })
})

describe('설정에서 게이팅 읽기', () => {
  it('auto_review 의 라벨·브랜치·draft 를 읽는다', () => {
    const g = gatingFrom({
      reviews: { auto_review: { labels: ['x'], base_branches: ['main'], drafts: true } },
    })
    expect(g.onlyLabels).toEqual(['x'])
    expect(g.baseBranches).toEqual(['main'])
    expect(g.includeDraft).toBe(true)
  })

  it('설정이 비면 조건 없음이다', () => {
    expect(gatingFrom({})).toEqual({})
  })

  it('빈 배열은 조건으로 넣지 않는다', () => {
    expect(gatingFrom({ reviews: { auto_review: { labels: [] } } }).onlyLabels).toBeUndefined()
  })
})

describe('푸시 클러스터 감지', () => {
  const now = 1_000_000_000_000

  it(`${CLUSTER_WINDOW_MS / 60000}분 내 ${CLUSTER_THRESHOLD}회면 클러스터다`, () => {
    const ts = [now - 1000, now - 2000, now - 3000]
    expect(detectPushCluster(ts, now)).toEqual({ clustered: true, recentCount: 3 })
  })

  it('2회면 클러스터가 아니다', () => {
    expect(detectPushCluster([now - 1000, now - 2000], now).clustered).toBe(false)
  })

  it('창 밖의 푸시는 세지 않는다', () => {
    const ts = [now - 1000, now - 2000, now - CLUSTER_WINDOW_MS - 1]
    const r = detectPushCluster(ts, now)
    expect(r.recentCount).toBe(2)
    expect(r.clustered).toBe(false)
  })

  it('빈 목록을 다룬다', () => {
    expect(detectPushCluster([], now)).toEqual({ clustered: false, recentCount: 0 })
  })
})

describe('superseded 판정', () => {
  it('head 가 바뀌면 superseded 다', () => {
    // 리뷰 중 새 푸시가 랜딩하면 그 결과는 PR 에 도달하지 않는다.
    expect(isSuperseded('abc', 'def')).toBe(true)
  })

  it('같으면 아니다', () => {
    expect(isSuperseded('abc', 'abc')).toBe(false)
  })
})
