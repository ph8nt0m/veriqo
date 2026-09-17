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

describe('영구 건너뛰기 — 게이트를 교착시키면 안 된다', () => {
  const pr = (over: Partial<PrSnapshot> = {}): PrSnapshot => ({
    number: 1,
    headSha: 'abc1234',
    authorLogin: 'alice',
    baseRef: 'main',
    draft: false,
    labels: [],
    ...over,
  })

  /**
   * `veriqo/review` 를 필수 체크로 걸면 이 플래그가 곧 **PR 이 풀리느냐**가
   * 된다. 영영 안 볼 PR 에 아무것도 보고하지 않으면 GitHub 은 무한정 기다리고,
   * 리뷰가 올 리 없으니 아무도 풀 수 없다. 실제로 dependabot PR 이 그렇게 묶였다.
   */
  it('봇 PR 은 영구다 — 리뷰가 올 리 없다', () => {
    const d = shouldReview(pr({ authorLogin: 'dependabot[bot]' }))
    expect(d.review).toBe(false)
    expect(d.review === false && d.permanent).toBe(true)
  })

  it('draft 는 일시적이다 — ready 가 되면 리뷰한다', () => {
    const d = shouldReview(pr({ draft: true }))
    expect(d.review).toBe(false)
    // 통과를 보고하면 **리뷰도 안 하고 초록**이 된다. draft 는 머지도 안 되므로
    // 기다리게 두는 것이 맞다.
    expect(d.review === false && d.permanent).toBe(false)
  })

  it('라벨·작성자·base 로 걸러진 것은 영구다', () => {
    const cases: Array<[string, ReturnType<typeof shouldReview>]> = [
      ['제외 라벨', shouldReview(pr({ labels: ['skip'] }), { ignoreLabels: ['skip'] })],
      ['필요 라벨 없음', shouldReview(pr(), { onlyLabels: ['review-me'] })],
      ['작성자 아님', shouldReview(pr(), { onlyAuthors: ['bob'] })],
      ['base 아님', shouldReview(pr({ baseRef: 'dev' }), { baseBranches: ['main'] })],
    ]
    for (const [label, d] of cases) {
      expect(d.review, label).toBe(false)
      expect(d.review === false && d.permanent, label).toBe(true)
    }
  })

  it('리뷰하기로 했으면 permanent 자체가 없다', () => {
    expect(shouldReview(pr())).toEqual({ review: true })
  })
})
