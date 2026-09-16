import { describe, expect, it } from 'vitest'
import { flatten, KEY_HINTS, keyAction, move, stepFile, totalCount } from './select'
import type { Triaged, ViewableFinding } from './types'

const f = (id: string): ViewableFinding =>
  ({
    id,
    file: 'src/a.ts',
    lineStart: 1,
    lineEnd: 1,
    type: 'Potential issue',
    severity: 'major',
    category: 'functional correctness',
    effort: { effort: 'low', reward: 'high' },
    confidence: 0.9,
    verdict: 'CONFIRMED',
    shortSummary: id,
    summary: id,
    failureScenario: 'fs',
    agentPrompt: 'ap',
    provenance: { dimension: 'logic' },
  }) as ViewableFinding

const triaged = (over: Partial<Triaged> = {}): Triaged => ({
  blockers: [],
  highPriority: [],
  pending: [],
  advisory: [],
  ...over,
})

describe('평탄화', () => {
  it('triage 순서를 따른다 — severity 로 다시 정렬하지 않는다', () => {
    const t = triaged({
      advisory: [f('adv')],
      pending: [f('pend')],
      blockers: [f('block')],
      highPriority: [f('high')],
    })
    expect(flatten(t).map((e) => e.finding.id)).toEqual(['block', 'high', 'pend', 'adv'])
  })

  it('각 항목이 어느 섹션에서 왔는지 기억한다', () => {
    const t = triaged({ pending: [f('p')] })
    expect(flatten(t)[0]?.section).toBe('pending')
  })

  it('총합을 센다', () => {
    expect(totalCount(triaged({ blockers: [f('a')], advisory: [f('b'), f('c')] }))).toBe(3)
    expect(totalCount(triaged())).toBe(0)
  })
})

describe('선택 이동', () => {
  const ids = ['a', 'b', 'c']

  it('선택이 없으면 첫 항목을 고른다', () => {
    expect(move(ids, undefined, 1)).toBe('a')
    expect(move(ids, undefined, -1)).toBe('a')
  })

  it('끝에서 멈춘다 — 순환하지 않는다', () => {
    expect(move(ids, 'c', 1)).toBe('c')
    expect(move(ids, 'a', -1)).toBe('a')
  })

  it('사라진 선택은 처음으로 되돌린다', () => {
    // 필터가 선택된 finding 을 걸러낸 경우. undefined 를 남기면 j 가 죽는다.
    expect(move(ids, 'zzz', 1)).toBe('a')
  })

  it('빈 목록에서는 선택이 없다', () => {
    expect(move([], 'a', 1)).toBeUndefined()
  })
})

describe('키 동작', () => {
  it('j·k 와 방향키가 같은 일을 한다', () => {
    expect(keyAction({ key: 'j' })).toEqual({ kind: 'next' })
    expect(keyAction({ key: 'ArrowDown' })).toEqual({ kind: 'next' })
    expect(keyAction({ key: 'k' })).toEqual({ kind: 'prev' })
    expect(keyAction({ key: 'ArrowUp' })).toEqual({ kind: 'prev' })
  })

  it('입력 필드 안에서는 아무것도 하지 않는다', () => {
    expect(keyAction({ key: 'j', inEditable: true })).toBeUndefined()
  })

  it('수정 키 조합을 가로채지 않는다 — ⌘R 은 브라우저 것이다', () => {
    expect(keyAction({ key: 'r', metaKey: true })).toBeUndefined()
    expect(keyAction({ key: 'r', ctrlKey: true })).toBeUndefined()
    expect(keyAction({ key: 'j', altKey: true })).toBeUndefined()
  })

  it('모르는 키는 무시한다', () => {
    expect(keyAction({ key: 'q' })).toBeUndefined()
  })

  it('안내에 나온 키가 실제로 동작한다', () => {
    // 안내와 구현이 벌어지면 사용자가 도구를 고장으로 본다.
    const keys = KEY_HINTS.flatMap((h) => h.keys.split(' / '))
    const mapped = new Map([
      ['j', 'next'],
      ['k', 'prev'],
      ['⏎', 'open'],
      ['esc', 'close'],
      ['r', 'refresh'],
      ['0', 'clearFilter'],
    ])
    for (const k of keys) {
      const real = k === '⏎' ? 'Enter' : k === 'esc' ? 'Escape' : k
      expect(keyAction({ key: real })?.kind, k).toBe(mapped.get(k))
    }
  })
})

describe('파일 이동 — "전체"가 첫 파일 앞에 있다', () => {
  const paths = ['a.ts', 'b.ts', 'c.ts']

  it('전체에서 L 을 누르면 첫 파일이다', () => {
    expect(stepFile(paths, undefined, 1)).toBe('a.ts')
  })

  it('첫 파일에서 H 를 누르면 전체로 돌아온다 — 되돌릴 수 없는 문이면 안 된다', () => {
    expect(stepFile(paths, 'a.ts', -1)).toBeUndefined()
  })

  it('전체에서 H 를 더 눌러도 전체다', () => {
    expect(stepFile(paths, undefined, -1)).toBeUndefined()
  })

  it('마지막 파일에서 L 을 더 누르면 그 자리다 — 순환하면 끝을 알 수 없다', () => {
    expect(stepFile(paths, 'c.ts', 1)).toBe('c.ts')
  })

  it('고른 파일이 사라졌으면 전체에 있는 것으로 친다', () => {
    expect(stepFile(paths, 'zzz.ts', 1)).toBe('a.ts')
    expect(stepFile(paths, 'zzz.ts', -1)).toBeUndefined()
  })

  it('파일이 없으면 전체뿐이다', () => {
    expect(stepFile([], undefined, 1)).toBeUndefined()
  })
})
