import type { OrgPr } from '@veriqo/core'
import { describe, expect, it } from 'vitest'
import { DEFAULT_MAX_PER_CYCLE, planCycle, prKey } from './org-watch-command.js'
import type { PrState } from './watch-command.js'

const pr = (over: Partial<OrgPr> = {}): OrgPr => ({
  number: 1,
  title: 't',
  headSha: 'head-1',
  baseRef: 'main',
  authorLogin: 'dongjun',
  draft: false,
  labels: [],
  owner: 'acme',
  repo: 'acme-app',
  defaultBranch: 'main',
  ...over,
})

const NOW = 1_700_000_000_000

describe('PR 키', () => {
  it('조직·리포·번호를 모두 담는다 — 번호만 쓰면 리포 간에 겹친다', () => {
    expect(prKey(pr())).toBe('acme/acme-app#1')
    expect(prKey(pr({ repo: 'acme-api' }))).not.toBe(prKey(pr()))
  })
})

describe('회차 계획', () => {
  it('리뷰 대상을 고른다', () => {
    const s = new Map<string, PrState>()
    const { review } = planCycle([pr()], s, {}, NOW, 5)
    expect(review).toHaveLength(1)
  })

  it('봇 PR 을 기본으로 거른다', () => {
    const s = new Map<string, PrState>()
    const { review, skipped } = planCycle([pr({ authorLogin: 'dependabot[bot]' })], s, {}, NOW, 5)
    expect(review).toEqual([])
    expect(skipped[0]?.reason).toContain('봇')
  })

  it('draft 를 기본으로 거른다', () => {
    const s = new Map<string, PrState>()
    expect(planCycle([pr({ draft: true })], s, {}, NOW, 5).review).toEqual([])
    expect(
      planCycle([pr({ draft: true })], new Map(), { includeDraft: true }, NOW, 5).review,
    ).toHaveLength(1)
  })

  it('같은 head 를 두 번 리뷰하지 않는다', () => {
    const s = new Map<string, PrState>([
      [prKey(pr()), { pushTimes: [], lastSeenHead: 'head-1', reviewedHead: 'head-1' }],
    ])
    expect(planCycle([pr()], s, {}, NOW, 5).review).toEqual([])
  })

  it('head 가 바뀌면 다시 리뷰한다', () => {
    const s = new Map<string, PrState>([
      [prKey(pr()), { pushTimes: [], lastSeenHead: 'head-1', reviewedHead: 'head-1' }],
    ])
    expect(planCycle([pr({ headSha: 'head-2' })], s, {}, NOW, 5).review).toHaveLength(1)
  })

  it('첫 관측을 푸시로 세지 않는다', () => {
    // watch 를 켠 시점에 이미 있던 PR 이 클러스터로 오인되면 안 된다.
    const s = new Map<string, PrState>()
    planCycle([pr()], s, {}, NOW, 5)
    expect(s.get(prKey(pr()))?.pushTimes).toEqual([])
  })

  it('연속 푸시는 멈출 때까지 기다린다', () => {
    const key = prKey(pr())
    const s = new Map<string, PrState>([
      [key, { pushTimes: [NOW - 1000, NOW - 2000], lastSeenHead: 'head-0' }],
    ])
    const { review, skipped } = planCycle([pr({ headSha: 'head-1' })], s, {}, NOW, 5)
    expect(review).toEqual([])
    expect(skipped[0]?.reason).toContain('푸시')
  })

  it('한 회차 한도를 지킨다 — 첫 회차에 쿼터를 다 태우지 않는다', () => {
    const prs = Array.from({ length: 12 }, (_, i) => pr({ number: i + 1 }))
    expect(planCycle(prs, new Map(), {}, NOW, 5).review).toHaveLength(5)
    expect(DEFAULT_MAX_PER_CYCLE).toBe(5)
  })

  it('나머지는 다음 회차로 넘어간다', () => {
    const prs = Array.from({ length: 7 }, (_, i) => pr({ number: i + 1 }))
    const s = new Map<string, PrState>()
    const first = planCycle(prs, s, {}, NOW, 5).review.map((p) => p.number)
    // 리뷰한 것을 기록하면 다음 회차에는 나머지가 온다
    for (const n of first) {
      const k = prKey(pr({ number: n }))
      const st = s.get(k)
      if (st !== undefined) st.reviewedHead = 'head-1'
    }
    expect(planCycle(prs, s, {}, NOW, 5).review.map((p) => p.number)).toEqual([6, 7])
  })

  it('건너뛴 이유를 처음 볼 때만 알린다', () => {
    const s = new Map<string, PrState>()
    const bot = pr({ authorLogin: 'x[bot]' })
    expect(planCycle([bot], s, {}, NOW, 5).skipped).toHaveLength(1)
    // 두 번째 회차에는 조용하다
    expect(planCycle([bot], s, {}, NOW, 5).skipped).toEqual([])
  })

  it('리포가 달라도 상태가 섞이지 않는다', () => {
    const s = new Map<string, PrState>()
    const a = pr({ repo: 'a', number: 1 })
    const b = pr({ repo: 'b', number: 1 })
    const { review } = planCycle([a, b], s, {}, NOW, 5)
    expect(review).toHaveLength(2)
    expect(s.size).toBe(2)
  })
})
