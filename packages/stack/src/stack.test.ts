import type { FileDiff, Finding } from '@veriqo/core'
import { describe, expect, it } from 'vitest'
import { buildStack } from './build.js'
import { anchorFindings, isComplete, originLabel } from './model.js'
import { decideRecovery, keepOnFailure } from './recovery.js'
import { architectureImpact, blastRadius, findCycles, overview } from './views.js'

/** 라인 1..n 이 바뀐 파일 */
const file = (path: string, lines: number): FileDiff => ({
  path,
  kind: 'modified',
  binary: false,
  hunks: [
    {
      oldStart: 1,
      oldCount: lines,
      newStart: 1,
      newCount: lines,
      heading: '',
      lines: Array.from({ length: lines }, (_, i) => ({
        kind: 'add' as const,
        text: `line ${i + 1}`,
        newLine: i + 1,
      })),
    },
  ],
})

const range = (start: number, end: number, summary = '무언가를 한다') => ({
  start,
  end,
  summary,
  complexity: 'low' as const,
})

const raw = (layers: unknown[]) => ({ layers })

const layer = (over: Record<string, unknown> = {}) => ({
  number: 1,
  title: '세션 검증 추가',
  rationale: '계약과 구현과 테스트가 한 덩이로 움직인다',
  files: [{ path: 'a.ts', ranges: [range(1, 5)] }],
  dependsOn: [],
  ...over,
})

const build = (rawOut: unknown, files: FileDiff[] = [file('a.ts', 10)]) =>
  buildStack({ snapshotId: 'snap1', files, raw: rawOut })

describe('정상 생성', () => {
  it('손댈 것이 없으면 generated 다', () => {
    const s = build(raw([layer()]))
    expect(s.origin).toBe('generated')
    expect(s.notes).toEqual([])
    expect(isComplete(s)).toBe(true)
  })

  it('다이어그램이 있으면 담는다', () => {
    const s = build(raw([layer({ diagram: { kind: 'class', mermaid: 'classDiagram\n A' } })]))
    expect(s.layers[0]?.diagram?.kind).toBe('class')
  })

  it('다이어그램이 없어도 정상이다 — 시시한 것을 만들지 않는다', () => {
    expect(build(raw([layer()])).layers[0]?.diagram).toBeUndefined()
  })
})

describe('복구', () => {
  it('없는 파일을 빼고 그 사실을 남긴다 — 리뷰 스코프가 거짓말이 되면 안 된다', () => {
    const s = build(
      raw([
        layer({
          files: [
            { path: 'a.ts', ranges: [range(1, 3)] },
            { path: 'ghost.ts', ranges: [range(1, 3)] },
          ],
        }),
      ]),
    )
    expect(s.origin).toBe('repaired')
    expect(s.layers[0]?.files.map((f) => f.path)).toEqual(['a.ts'])
    expect(s.notes.join()).toContain('ghost.ts')
  })

  it('파일 끝을 넘는 range 를 자른다 — 버리면 요약을 잃는다', () => {
    const s = build(raw([layer({ files: [{ path: 'a.ts', ranges: [range(5, 9999)] }] })]))
    expect(s.layers[0]?.files[0]?.ranges[0]?.end).toBe(10)
    expect(s.notes.join()).toContain('파일 끝')
  })

  it('뒤집힌 range 를 바로잡는다', () => {
    const s = build(raw([layer({ files: [{ path: 'a.ts', ranges: [range(8, 2)] }] })]))
    expect(s.layers[0]?.files[0]?.ranges[0]).toMatchObject({ start: 2, end: 8 })
  })

  it('range 를 시작 라인 순으로 둔다 — 화면이 위아래로 튀면 안 된다', () => {
    const s = build(raw([layer({ files: [{ path: 'a.ts', ranges: [range(7, 8), range(1, 2)] }] })]))
    expect(s.layers[0]?.files[0]?.ranges.map((r) => r.start)).toEqual([1, 7])
  })

  it('번호를 1부터 다시 매긴다', () => {
    const s = build(raw([layer({ number: 5 }), layer({ number: 9, title: '두 번째 레이어다' })]))
    expect(s.layers.map((l) => l.number)).toEqual([1, 2])
    expect(s.notes.join()).toContain('다시 매겼다')
  })

  it('의존도 함께 옮긴다', () => {
    const s = build(
      raw([layer({ number: 5 }), layer({ number: 9, title: '두 번째', dependsOn: [5] })]),
    )
    expect(s.layers[1]?.dependsOn).toEqual([1])
  })

  it('가리키는 대상이 없는 의존을 버린다 — 없는 레이어로 링크를 만들면 안 된다', () => {
    const s = build(raw([layer({ dependsOn: [42] })]))
    expect(s.layers[0]?.dependsOn).toEqual([])
  })

  it('자기 자신에 대한 의존을 버린다', () => {
    expect(build(raw([layer({ dependsOn: [1] })])).layers[0]?.dependsOn).toEqual([])
  })

  it('빠진 파일을 "기타 변경"으로 모은다 — 리뷰 안 된 것처럼 보이면 안 된다', () => {
    const s = build(raw([layer()]), [file('a.ts', 10), file('b.ts', 4)])
    expect(s.origin).toBe('repaired')
    const last = s.layers.at(-1)
    expect(last?.title).toBe('기타 변경')
    expect(last?.files.map((f) => f.path)).toEqual(['b.ts'])
    expect(last?.rationale).toContain('빠뜨린 것이 아니라')
  })

  it('복구해도 불완전으로 표시하지 않는다 — 고칠 수 있는 종류였다', () => {
    const s = build(raw([layer({ dependsOn: [42] })]))
    expect(isComplete(s)).toBe(true)
  })
})

describe('합성', () => {
  it('스키마가 깨지면 살려 쓰지 않는다', () => {
    const s = build({ nope: true })
    expect(s.origin).toBe('synthetic')
    expect(isComplete(s)).toBe(false)
  })

  it('레이어가 하나도 안 남으면 합성한다', () => {
    const s = build(raw([layer({ files: [{ path: 'ghost.ts', ranges: [range(1, 2)] }] })]))
    expect(s.origin).toBe('synthetic')
  })

  it('합성은 변경 전체를 한 덩이로 둔다 — 나눈 것처럼 보이면 안 된다', () => {
    const s = build({ nope: true }, [file('a.ts', 3), file('b.ts', 3)])
    expect(s.layers).toHaveLength(1)
    expect(s.layers[0]?.files).toHaveLength(2)
  })

  it('불완전하다고 말한다 — "결함 없음"으로 읽히면 안 된다', () => {
    const s = build({ nope: true })
    expect(s.layers[0]?.rationale).toContain('불완전')
    expect(originLabel(s.origin)).toContain('불완전')
  })
})

describe('finding 앵커', () => {
  const finding = (over: Partial<Finding> = {}): Finding =>
    ({
      id: 'f1',
      fingerprint: 'fp1',
      file: 'a.ts',
      lineStart: 3,
      lineEnd: 3,
      type: 'Potential issue',
      severity: 'major',
      category: 'functional correctness',
      effort: { effort: 'low', reward: 'high' },
      confidence: 0.9,
      verdict: 'CONFIRMED',
      shortSummary: 's',
      summary: 's',
      failureScenario: 'f',
      agentPrompt: 'a',
      provenance: { dimension: 'correctness' },
      ...over,
    }) as Finding

  const stack = build(
    raw([
      layer({
        files: [
          {
            path: 'a.ts',
            ranges: [range(1, 10, '파일 전체를 감싼다'), range(2, 4, '좁은 구간이다')],
          },
        ],
      }),
    ]),
  )

  it('range 에 붙는다 — 파일이 아니다', () => {
    const r = anchorFindings(stack, [finding()])
    expect(r.anchored[0]?.range?.summary).toBe('좁은 구간이다')
  })

  it('가장 좁은 range 를 고른다 — 넓은 쪽이 이기면 엉뚱한 구간을 가리킨다', () => {
    const r = anchorFindings(stack, [finding({ lineStart: 3, lineEnd: 3 })])
    expect(r.anchored[0]?.range?.end).toBe(4)
  })

  it('겹치는 range 가 없으면 파일에 붙인다 — 버리지 않는다', () => {
    const s = build(raw([layer({ files: [{ path: 'a.ts', ranges: [range(1, 2)] }] })]))
    const r = anchorFindings(s, [finding({ lineStart: 9, lineEnd: 9 })])
    expect(r.anchored).toHaveLength(1)
    expect(r.anchored[0]?.range).toBeUndefined()
  })

  it('파일이 레이어에 없으면 unanchored 로 남긴다', () => {
    const r = anchorFindings(stack, [finding({ file: 'ghost.ts' })])
    expect(r.unanchored).toHaveLength(1)
  })
})

describe('Overview', () => {
  const stack = build(
    raw([layer(), layer({ number: 2, title: '두 번째 레이어다', dependsOn: [1] })]),
  )

  it('레이어별 수를 센다', () => {
    const o = overview(stack, [])
    expect(o.layers).toHaveLength(2)
    expect(o.totalFiles).toBe(1)
  })

  it('finding 이 없으면 topSeverity 가 없다 — none 과 다르다', () => {
    expect(overview(stack, []).layers[0]?.topSeverity).toBeUndefined()
  })

  it('합성이면 불완전을 전한다', () => {
    expect(overview(build({ nope: true }), []).complete).toBe(false)
  })

  it('못 붙인 finding 수를 숨기지 않는다', () => {
    const o = overview(stack, [
      {
        id: 'x',
        fingerprint: 'x',
        file: 'ghost.ts',
        lineStart: 1,
        lineEnd: 1,
        type: 'Nitpick',
        severity: 'minor',
        category: 'functional correctness',
        effort: { effort: 'low', reward: 'low' },
        confidence: 0.9,
        verdict: 'CONFIRMED',
        shortSummary: 's',
        summary: 's',
        failureScenario: 'f',
        agentPrompt: 'a',
        provenance: { dimension: 'correctness' },
      },
    ])
    expect(o.unanchored).toBe(1)
  })
})

describe('Blast Radius', () => {
  it('여러 레이어에 걸친 파일을 표시한다 — 관심사가 섞였다는 신호다', () => {
    const s = build(
      raw([
        layer({ files: [{ path: 'a.ts', ranges: [range(1, 3)] }] }),
        layer({ number: 2, title: '두 번째', files: [{ path: 'a.ts', ranges: [range(6, 8)] }] }),
      ]),
    )
    expect(blastRadius(s, []).crossLayer).toEqual(['a.ts'])
  })

  it('한 레이어에만 있으면 표시하지 않는다', () => {
    expect(blastRadius(build(raw([layer()])), []).crossLayer).toEqual([])
  })
})

describe('Architecture Impact', () => {
  it('dependsOn 에서 간선을 만든다 — 번호 순서로 추론하지 않는다', () => {
    const s = build(raw([layer(), layer({ number: 2, title: '두 번째', dependsOn: [1] })]))
    expect(architectureImpact(s).edges).toEqual([{ from: 2, to: 1 }])
  })

  it('의존이 없으면 간선도 없다 — 번호가 이어진다고 만들지 않는다', () => {
    const s = build(raw([layer(), layer({ number: 2, title: '두 번째' })]))
    expect(architectureImpact(s).edges).toEqual([])
  })

  it('다이어그램이 없으면 0 이다 — 탭을 비운다', () => {
    expect(architectureImpact(build(raw([layer()]))).withDiagram).toBe(0)
  })
})

describe('순환 의존', () => {
  const l = (number: number, dependsOn: number[]) => ({
    number,
    title: `L${number}`,
    rationale: 'r',
    files: [],
    dependsOn,
  })

  it('없으면 빈 배열이다', () => {
    expect(findCycles([l(1, []), l(2, [1])])).toEqual([])
  })

  it('찾아서 보여준다 — 조용히 간선을 끊으면 그래프가 왜 이상한지 알 수 없다', () => {
    const c = findCycles([l(1, [2]), l(2, [1])])
    expect(c).toHaveLength(1)
    expect(c[0]?.sort()).toEqual([1, 2])
  })

  it('같은 순환을 회전만 다르게 여러 번 담지 않는다', () => {
    expect(findCycles([l(1, [2]), l(2, [3]), l(3, [1])])).toHaveLength(1)
  })

  it('자기 자신 의존도 순환이다', () => {
    expect(findCycles([l(1, [1])])).toHaveLength(1)
  })
})

describe('보여주지 못한 파일', () => {
  it('우리가 안 보여준 것을 모델 탓으로 기록하지 않는다', () => {
    const s = buildStack({
      snapshotId: 'snap1',
      files: [file('a.ts', 5), file('big.ts', 9)],
      raw: raw([layer()]),
      unseen: ['big.ts'],
    })
    const last = s.layers.at(-1)
    expect(last?.title).toBe('보여주지 못한 변경')
    expect(last?.rationale).toContain('우리가 안 보여준')
    expect(s.notes.join()).toContain('예산을 넘어')
    expect(s.notes.join()).not.toContain('레이어에 빠진')
  })

  it('보여줬는데 안 묶인 것은 모델 쪽으로 기록한다', () => {
    const s = buildStack({
      snapshotId: 'snap1',
      files: [file('a.ts', 5), file('b.ts', 5)],
      raw: raw([layer()]),
      unseen: [],
    })
    expect(s.layers.at(-1)?.title).toBe('기타 변경')
    expect(s.notes.join()).toContain('레이어에 빠진')
  })

  it('두 원인이 섞이면 레이어를 따로 만든다 — 한 덩이로 묶으면 원인이 사라진다', () => {
    const s = buildStack({
      snapshotId: 'snap1',
      files: [file('a.ts', 5), file('shown.ts', 5), file('hidden.ts', 5)],
      raw: raw([layer()]),
      unseen: ['hidden.ts'],
    })
    const titles = s.layers.map((l) => l.title)
    expect(titles).toContain('보여주지 못한 변경')
    expect(titles).toContain('기타 변경')
  })
})

describe('복구 액션', () => {
  const base = { runStatus: 'success' as const, hasSummary: true }
  const good = build(raw([layer()]))

  it('자료가 다 있으면 할 일이 없다', () => {
    expect(decideRecovery({ ...base, stack: good }).action).toBe('none')
  })

  it('요약만 없으면 요약만 다시 만든다 — 스냅샷을 유지한다', () => {
    const d = decideRecovery({ ...base, hasSummary: false, stack: good })
    expect(d.action).toBe('summary_only')
    expect(d.why).toContain('스냅샷을 유지')
  })

  it('합성 스택이면 레이어만 다시 만든다 — findings 는 정상이다', () => {
    const d = decideRecovery({ ...base, stack: build({ nope: true }) })
    expect(d.action).toBe('stack_only')
    expect(d.why).toContain('findings 는 정상')
  })

  it('레이어가 없으면 레이어만 만든다', () => {
    expect(decideRecovery({ ...base, stack: undefined }).action).toBe('stack_only')
  })

  it('런이 실패했으면 전체 재리뷰다 — 좁은 복구로 못 고친다', () => {
    for (const s of ['error', 'cancelled', 'rate_limited', 'skipped'] as const) {
      const d = decideRecovery({ runStatus: s, hasSummary: false })
      expect(d.action, s).toBe('full_review')
    }
  })

  it('돌고 있으면 큐에 넣지 않는다', () => {
    const d = decideRecovery({ ...base, runStatus: 'running' })
    expect(d.queueable).toBe(false)
  })

  it('이미 진행 중이면 두 번째를 큐에 넣지 않는다 — 나중 것이 앞 결과를 덮는다', () => {
    const d = decideRecovery({ ...base, hasSummary: false, inFlight: true })
    expect(d.action).toBe('none')
    expect(d.queueable).toBe(false)
    expect(d.why).toContain('진행 중')
  })

  it('가장 좁은 것을 고른다 — 요약이 없어도 합성 스택이 먼저다', () => {
    // 둘 다 문제면 레이어 쪽이 더 근본이다. 요약은 레이어를 읽어 만든다.
    const d = decideRecovery({ ...base, hasSummary: false, stack: build({ nope: true }) })
    expect(d.action).toBe('stack_only')
  })
})

describe('실패 시 보존', () => {
  it('재생성이 실패하면 이전 자료를 유지한다 — 화면이 비면 원래 있던 것까지 잃는다', () => {
    expect(keepOnFailure('예전 요약', undefined)).toBe('예전 요약')
  })

  it('성공하면 새 것을 쓴다', () => {
    expect(keepOnFailure('예전', '새것')).toBe('새것')
  })

  it('둘 다 없으면 undefined 다', () => {
    expect(keepOnFailure(undefined, undefined)).toBeUndefined()
  })
})
