import { readFile } from 'node:fs/promises'
import type { OrgPr } from '@veriqo/core'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_MAX_PER_CYCLE,
  defaultConcurrentReviews,
  type EarlyPassDeps,
  earlyPassReason,
  passDocsOnlyEarly,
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

  it('한도로 자른 PR 도 차례가 된 목록에는 남는다 — 통과를 먼저 보고할 수 있게', () => {
    const prs = Array.from({ length: 7 }, (_, i) => pr({ number: i + 1 }))
    const plan = planCycle(prs, new Map(), {}, NOW, 1)
    expect(plan.review.map((p) => p.number)).toEqual([1])
    expect(plan.due.map((p) => p.number)).toEqual([1, 2, 3, 4, 5, 6, 7])
  })

  it('이미 끝낸 head 는 차례가 된 목록에도 없다', () => {
    const s = new Map<string, PrState>([
      [prKey(pr()), { pushTimes: [], lastSeenHead: 'head-1', reviewedHead: 'head-1' }],
    ])
    expect(planCycle([pr()], s, {}, NOW, 5).due).toEqual([])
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

  /**
   * 6 일 때 실측 (2026-09-22, 표본 49개): PR 자리가 찬 시간이 53% 였고 그중 37% 는
   * **Devin 자리가 남아 있었다** — PR 상한만 막고 모델은 놀았다. 리뷰 한 건이 쓰는
   * 세션은 1.18개라 8자리는 PR 6.8건을 감당한다.
   */
  it('Devin 은 8 이다 — 세션 자리는 따로 묶이고 먼저 온 PR 이 먼저 받는다', () => {
    expect(
      defaultConcurrentReviews({ VERIQO_PROVIDER: 'devin', VERIQO_DEVIN_MODEL: 'swe-2-max' }),
    ).toBe(8)
  })

  it('설정이 깨졌으면 보수적인 쪽이다', () => {
    expect(defaultConcurrentReviews({ VERIQO_PROVIDER: 'devin' })).toBe(3)
  })
})

describe('문서만 바뀐 PR 의 먼저 통과', () => {
  const docs = pr({ number: 9, changedPaths: ['README.md', 'docs/a.mdx'] })

  it('리뷰가 건너뛸 PR 만 고른다 — 리뷰와 같은 판정이다', () => {
    expect(earlyPassReason(docs)).toContain('문서만')
    expect(earlyPassReason(pr({ changedPaths: ['README.md', 'src/a.ts'] }))).toBeUndefined()
  })

  it('변경 파일을 전부 모르면 고르지 않는다', () => {
    expect(earlyPassReason(pr())).toBeUndefined()
    expect(earlyPassReason(pr({ changedPaths: [] }))).toBeUndefined()
  })

  /** 기본은 "막을 이유 없음". 테스트마다 하나씩 바꾼다 */
  const fakeDeps = (over: Partial<EarlyPassDeps> = {}) => {
    const posted: Array<{ key: string; state: string; description: string }> = []
    const logs: string[] = []
    const deps: EarlyPassDeps = {
      paused: () => undefined,
      carried: () => false,
      ourStatus: async () => undefined,
      configBlocks: async () => false,
      post: async (p, check) => {
        posted.push({ key: prKey(p), ...check })
      },
      log: (l) => logs.push(l),
      ...over,
    }
    return { deps, posted, logs }
  }

  it('리뷰가 달 것과 같은 통과를 먼저 단다', async () => {
    const { deps, posted, logs } = fakeDeps()
    await passDocsOnlyEarly([docs], deps)
    expect(posted).toEqual([
      {
        key: 'acme/acme-app#9',
        state: 'success',
        description: '리뷰 건너뜀 — 문서만 변경되었다',
      },
    ])
    expect(logs.join('\n')).toContain('기다리지 않고')
  })

  it('코드가 섞이면 손대지 않는다 — 부르지도 않는다', async () => {
    let asked = false
    const { deps, posted } = fakeDeps({
      ourStatus: async () => {
        asked = true
        return undefined
      },
    })
    await passDocsOnlyEarly([pr({ changedPaths: ['README.md', 'src/a.ts'] })], deps)
    expect(posted).toEqual([])
    expect(asked, '문서 전용이 아니면 API 를 부를 이유가 없다').toBe(false)
  })

  it('사람이 멈춘 PR 은 건드리지 않는다', async () => {
    const { deps, posted } = fakeDeps({ paused: () => '`@veriqo pause` 로 멈춰 있다' })
    await passDocsOnlyEarly([docs], deps)
    expect(posted).toEqual([])
  })

  it('이전 지적이 살아 있으면 리뷰 차례에 맡긴다 — 그 지적으로 판정해야 한다', async () => {
    const { deps, posted, logs } = fakeDeps({ carried: () => true })
    await passDocsOnlyEarly([docs], deps)
    expect(posted).toEqual([])
    expect(logs.join('\n')).toContain('이전 지적')
  })

  it('우리 상태가 이미 있으면 덮지 않는다', async () => {
    for (const state of ['success', 'failure', 'pending'] as const) {
      const { deps, posted } = fakeDeps({ ourStatus: async () => state })
      await passDocsOnlyEarly([docs], deps)
      expect(posted, state).toEqual([])
    }
  })

  it('머지를 막는 체크가 설정돼 있으면 체크 판정을 기다린다', async () => {
    const { deps, posted, logs } = fakeDeps({ configBlocks: async () => true })
    await passDocsOnlyEarly([docs], deps)
    expect(posted).toEqual([])
    expect(logs.join('\n')).toContain('머지를 막는 체크')
  })

  it('설정을 못 읽으면 통과를 달지 않는다 — 모르는 것을 통과로 읽지 않는다', async () => {
    const { deps, posted, logs } = fakeDeps({
      configBlocks: async () => {
        throw new Error('.coderabbit.yaml 를 온전히 읽지 못했다')
      },
    })
    await passDocsOnlyEarly([docs], deps)
    expect(posted).toEqual([])
    expect(logs.join('\n')).toContain('리뷰 차례에 단다')
  })

  it('한 PR 의 실패가 나머지를 막지 않는다', async () => {
    const other = pr({ number: 10, changedPaths: ['CHANGELOG.md'] })
    const { deps, posted } = fakeDeps({
      post: async (p, check) => {
        if (p.number === 9) throw new Error('HTTP 502')
        posted.push({ key: prKey(p), ...check })
      },
    })
    await passDocsOnlyEarly([docs, other], deps)
    expect(posted.map((p) => p.key)).toEqual(['acme/acme-app#10'])
  })
})

/**
 * 웹훅이 가리킨 PR 이 그 회차의 한 자리를 받는다.
 *
 * 웹훅은 `maxPerCycle: 1` 로 돈다 — 한 번의 푸시가 여러 리뷰를 유발하지 않게
 * 하려는 것이다. 그런데 같은 리포에 리뷰할 PR 이 여럿이면 그 한 자리를 **다른
 * PR** 이 가져가고, 방금 푸시한 PR 은 다음 폴링(900초)까지 밀린다. 실측으로
 * 2026-09-22 하루에 27건이 그렇게 밀렸다.
 */
describe('웹훅이 가리킨 PR 을 먼저 집는다', () => {
  const three = [pr({ number: 1 }), pr({ number: 2 }), pr({ number: 3 })]

  it('한 자리뿐이면 가리킨 PR 이 받는다', () => {
    const { review } = planCycle(three, new Map(), {}, NOW, 1, 3)
    expect(review.map((p) => p.number)).toEqual([3])
  })

  it('안 가리키면 예전대로 앞에서부터다', () => {
    const { review } = planCycle(three, new Map(), {}, NOW, 1)
    expect(review.map((p) => p.number)).toEqual([1])
  })

  it('나머지 순서는 흐트러뜨리지 않는다', () => {
    const { review } = planCycle(three, new Map(), {}, NOW, 3, 2)
    expect(review.map((p) => p.number)).toEqual([2, 1, 3])
  })

  it('가리킨 PR 이 리뷰 대상이 아니면 아무것도 바꾸지 않는다', () => {
    const { review } = planCycle(three, new Map(), {}, NOW, 1, 99)
    expect(review.map((p) => p.number)).toEqual([1])
  })

  it('가리킨 PR 이 이미 첫 자리면 그대로다', () => {
    const { review } = planCycle(three, new Map(), {}, NOW, 2, 1)
    expect(review.map((p) => p.number)).toEqual([1, 2])
  })
})

/**
 * 한 PR 에 줄 서는 회차는 하나면 된다.
 *
 * 데몬은 웹훅 하나마다 회차를 따로 돌린다. 같은 PR 에 웹훅이 여러 번 오면 회차가
 * 겹쳐 쌓여 전부 PR 락 뒤에 줄을 섰다. 실측 (2026-09-22, acme-chat#124):
 *
 *     22:52  앞 리뷰가 끝나기를 기다린다
 *     22:53  앞 리뷰가 끝나기를 기다린다
 *     23:08  앞 리뷰가 끝나기를 기다린다
 *     23:25  31.9분 기다린 뒤 자리를 받았다
 *     23:25  17.1분 기다린 뒤 자리를 받았다
 *
 * 그 32분 동안 PR 자리는 평균 4.7/8, Devin 은 5.2/8 로 비어 있었다 — 자리가 없어서가
 * 아니라 같은 PR 의 회차들이 서로를 기다린 것이다.
 *
 * 여기서 검증하는 것은 **그 판정이 기대는 성질**이다: 뒤에 선 회차를 버려도 새 푸시가
 * 리뷰된다는 것은 `preparePrWorktree` 가 매번 `pull/N/head` 를 새로 fetch 하기
 * 때문이다. 이 성질이 깨지면 버리는 것이 곧 놓치는 것이 된다.
 */
describe('중복 회차', () => {
  it('작업 트리 준비가 최신 head 를 fetch 한다 — 먼저 선 회차가 새 푸시까지 본다', async () => {
    const src = await readFile(new URL('../../core/src/scm/workspace.ts', import.meta.url), 'utf8')
    // `pull/<번호>/head` 를 fetch 하고, HEAD 를 다시 읽어 sha 를 정한다.
    expect(src).toContain('pull/${input.number}/head')
    expect(src).toContain("'fetch'")
    expect(src).toMatch(/rev-parse['"],?\s*['"]HEAD/)
  })
})
