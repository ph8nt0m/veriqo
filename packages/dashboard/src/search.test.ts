import { describe, expect, it } from 'vitest'
import { groupBySource, PER_SOURCE_LIMIT, search, TOTAL_LIMIT } from './search'
import type { LearningEntry, ReviewListItem, StackResponse, ViewableFinding } from './types'

const finding = (over: Partial<ViewableFinding> = {}): ViewableFinding =>
  ({
    id: 'f1',
    fingerprint: 'fp1',
    file: 'src/auth/session.ts',
    lineStart: 3,
    lineEnd: 3,
    type: 'Potential issue',
    severity: 'major',
    category: 'functional correctness',
    effort: { effort: 'low', reward: 'high' },
    confidence: 0.9,
    verdict: 'CONFIRMED',
    shortSummary: '토큰 비교가 상수 시간이 아니다',
    summary: '세션 토큰을 === 로 비교한다',
    failureScenario: 'f',
    agentPrompt: 'a',
    provenance: { dimension: 'security' },
    ...over,
  }) as ViewableFinding

const stack = () =>
  ({
    stack: {
      snapshotId: 's1',
      origin: 'generated',
      layers: [
        {
          number: 1,
          title: '세션 검증 추가',
          rationale: '계약과 구현이 한 덩이다',
          files: [
            { path: 'src/auth/session.ts', ranges: [] },
            { path: 'src/auth/session.test.ts', ranges: [] },
          ],
          dependsOn: [],
        },
      ],
      notes: [],
    },
  }) as unknown as StackResponse

const learning = (over: Partial<LearningEntry> = {}): LearningEntry =>
  ({
    id: 1,
    repoId: 'r',
    text: '토큰은 상수 시간으로 비교하라',
    scope: 'auto',
    status: 'approved',
    source: 'chat',
    prScoped: false,
    usageCount: 0,
    createdAt: 0,
    updatedAt: 0,
    ...over,
  }) as LearningEntry

const run = (over: Partial<ReviewListItem> = {}): ReviewListItem =>
  ({
    id: 7,
    reviewKey: 'k',
    patchId: 'p',
    status: 'success',
    trigger: 'watch',
    startedAt: 0,
    costUsd: 0,
    findings: 0,
    bySeverity: {},
    ...over,
  }) as ReviewListItem

const all = (query: string) =>
  search({
    query,
    findings: [finding()],
    stack: stack(),
    learnings: [learning()],
    runs: [run()],
  })

describe('다섯 소스', () => {
  it('빈 질의는 아무것도 안 준다 — 전부 주면 상한에 걸려 임의 목록이 된다', () => {
    expect(all('').hits).toEqual([])
    expect(all('   ').hits).toEqual([])
  })

  it('지적을 찾는다', () => {
    expect(all('상수 시간').hits.some((h) => h.source === 'findings')).toBe(true)
  })

  it('파일을 찾는다', () => {
    expect(all('session').hits.some((h) => h.source === 'files')).toBe(true)
  })

  it('레이어를 찾는다', () => {
    expect(all('세션 검증').hits.some((h) => h.source === 'layers')).toBe(true)
  })

  it('learning 을 찾는다', () => {
    expect(all('비교하라').hits.some((h) => h.source === 'learnings')).toBe(true)
  })

  it('리뷰를 찾는다', () => {
    expect(all('watch').hits.some((h) => h.source === 'runs')).toBe(true)
  })

  it('대소문자를 무시한다', () => {
    expect(all('SESSION').hits.length).toBeGreaterThan(0)
  })

  it('맞는 것이 없으면 빈 결과다', () => {
    expect(all('없는단어').hits).toEqual([])
  })

  it('같은 파일이 여러 레이어에 있어도 한 번만 낸다', () => {
    const files = all('session').hits.filter((h) => h.source === 'files')
    expect(new Set(files.map((h) => h.id)).size).toBe(files.length)
  })
})

describe('상한', () => {
  it('소스당 60개를 넘지 않고 잘린 수를 말한다', () => {
    const many = Array.from({ length: PER_SOURCE_LIMIT + 5 }, (_, i) =>
      finding({ id: `f${i}`, shortSummary: `토큰 문제 ${i}` }),
    )
    const r = search({ query: '토큰', findings: many })
    expect(r.hits).toHaveLength(PER_SOURCE_LIMIT)
    expect(r.truncated.findings).toBe(5)
  })

  it('잘리지 않으면 truncated 에 키를 만들지 않는다', () => {
    expect(search({ query: '토큰', findings: [finding()] }).truncated).toEqual({})
  })

  it('전체 200개를 넘지 않는다', () => {
    const src = (n: number, prefix: string) =>
      Array.from({ length: n }, (_, i) =>
        finding({ id: `${prefix}${i}`, shortSummary: `토큰 ${i}` }),
      )
    // 소스 하나로는 60이 상한이라 전체 상한을 못 넘긴다. 다섯 소스를 다 채운다.
    const r = search({
      query: '토큰',
      findings: src(60, 'a'),
      learnings: Array.from({ length: 60 }, (_, i) => learning({ id: i, text: `토큰 규약 ${i}` })),
      runs: Array.from({ length: 60 }, (_, i) => run({ id: i, trigger: '토큰' })),
      stack: stack(),
    })
    expect(r.hits.length).toBeLessThanOrEqual(TOTAL_LIMIT)
  })
})

describe('순서', () => {
  it('원본 순서를 지킨다 — 점수를 매기면 같은 질의에 다른 순서가 나온다', () => {
    const a = search({ query: '토큰', findings: [finding({ id: 'x' }), finding({ id: 'y' })] })
    const b = search({ query: '토큰', findings: [finding({ id: 'x' }), finding({ id: 'y' })] })
    expect(a.hits.map((h) => h.id)).toEqual(b.hits.map((h) => h.id))
    expect(a.hits.map((h) => h.id)).toEqual(['x', 'y'])
  })

  it('소스 순서가 고정이다', () => {
    const g = groupBySource(all('session').hits)
    const order = g.map(([s]) => s)
    expect(order).toEqual([...order].sort((x, y) => order.indexOf(x) - order.indexOf(y)))
  })

  it('빈 소스는 묶음에 없다', () => {
    const g = groupBySource(search({ query: '토큰', findings: [finding()] }).hits)
    expect(g.map(([s]) => s)).toEqual(['findings'])
  })
})
