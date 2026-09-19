import type { OrgPr } from '@veriqo/core'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_MAX_PER_CYCLE,
  defaultConcurrentReviews,
  planCycle,
  prKey,
  seedWatchedHeads,
  startLine,
} from './org-watch-command.js'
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

describe('감시 시작 로그', () => {
  /**
   * 데몬은 이 명령을 `once: true` 로 부르고 주기는 자기가 잡는다.
   * 그런데 쓰지도 않는 기본 간격(60초)을 찍고 있어서, 대시보드에서 120초로
   * 설정해도 로그가 "60초 간격"이라 **설정이 안 먹은 것처럼 보였다.**
   * 실제로 그렇게 오해하고 디버깅에 시간을 썼다.
   */
  it('`once` 면 간격을 말하지 않는다 — 쓰지 않는 값이다', () => {
    expect(startLine({ org: 'acme', once: true, maxPerCycle: 2 })).toBe(
      'acme 조직 감시 1회 · 회차당 최대 2개 · 머지 차단 안 함',
    )
  })

  it('계속 도는 모드에서는 간격을 말한다', () => {
    expect(startLine({ org: 'acme', intervalSeconds: 120, maxPerCycle: 2 })).toBe(
      'acme 조직 감시 시작 — 120초 간격 · 회차당 최대 2개 · 머지 차단 안 함',
    )
  })

  /**
   * 게이트 값은 DB 에서 와서 watcher → orgWatch → postCommand → decideCheck 로
   * 여러 겹을 지난다. 어디서 끊겨도 조용하고, 끊기면 **지적이 있어도 머지가
   * 막히지 않는다** — 켰다고 믿는 채로.
   */
  it('머지 차단 기준을 적는다 — 끊겨도 조용한 값이다', () => {
    expect(startLine({ org: 'acme', once: true, maxPerCycle: 1, failOn: 'critical' })).toContain(
      '머지 차단 critical',
    )
  })

  it('설정하지 않았으면 안 함이라고 적는다', () => {
    expect(startLine({ org: 'acme', once: true, maxPerCycle: 1 })).toContain('머지 차단 안 함')
  })

  it('dry-run 을 표시한다', () => {
    expect(startLine({ org: 'acme', once: true, maxPerCycle: 1, dryRun: true })).toContain(
      '(dry-run)',
    )
  })
})

describe('재시작 뒤의 회차', () => {
  /**
   * 끝낸 head 가 메모리에만 있어서, 데몬을 재시작할 때마다 열린 PR 전부를 다시
   * 처리했다 — pre-merge 체크·워크스루·Change Stack 세션이 PR 마다 다시 떴다.
   */
  it('DB 에 적힌 head 와 같으면 다시 처리하지 않는다', () => {
    const s = new Map<string, PrState>()
    seedWatchedHeads([pr()], s, () => 'head-1')
    expect(planCycle([pr()], s, {}, NOW, 5).review).toEqual([])
  })

  it('새 푸시가 있으면 처리한다', () => {
    const s = new Map<string, PrState>()
    seedWatchedHeads([pr({ headSha: 'head-2' })], s, () => 'head-1')
    expect(planCycle([pr({ headSha: 'head-2' })], s, {}, NOW, 5).review).toHaveLength(1)
  })

  it('기록이 없으면 처리한다', () => {
    const s = new Map<string, PrState>()
    seedWatchedHeads([pr()], s, () => undefined)
    expect(planCycle([pr()], s, {}, NOW, 5).review).toHaveLength(1)
  })

  it('메모리 상태가 이미 있으면 DB 로 덮지 않는다', () => {
    const s = new Map<string, PrState>([
      [prKey(pr()), { pushTimes: [1, 2], lastSeenHead: 'head-0' }],
    ])
    seedWatchedHeads([pr()], s, () => 'head-1')
    expect(s.get(prKey(pr()))?.pushTimes).toEqual([1, 2])
  })
})

describe('동시에 리뷰할 PR 수', () => {
  it('claude 는 3 이다 — 돈과 기계', () => {
    expect(defaultConcurrentReviews({})).toBe(3)
  })

  it('Devin 은 6 이다 — 세션 자리는 따로 묶이고 먼저 온 PR 이 먼저 받는다', () => {
    expect(
      defaultConcurrentReviews({ VERIQO_PROVIDER: 'devin', VERIQO_DEVIN_MODEL: 'swe-2-max' }),
    ).toBe(6)
  })

  it('설정이 깨졌으면 보수적인 쪽이다', () => {
    expect(defaultConcurrentReviews({ VERIQO_PROVIDER: 'devin' })).toBe(3)
  })
})
