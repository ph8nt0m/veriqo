import type { Category } from '@veriqo/core'
import { describe, expect, it } from 'vitest'
import {
  DECAY_FLOOR,
  DECAY_MIN_DISMISSALS,
  DECAY_WINDOW_DAYS,
  decayByCategory,
  decayedConfidence,
  decayNote,
} from './decay.js'

const NOW = 1_700_000_000
const DAY = 86_400
const C: Category = 'maintainability and code quality'
const S: Category = 'security and privacy'

const events = (n: number, category: Category = C, daysAgo = 1) =>
  Array.from({ length: n }, () => ({ category, at: NOW - daysAgo * DAY }))

describe('감쇠 집계', () => {
  it('한두 번은 패턴이 아니다', () => {
    expect(decayByCategory(events(DECAY_MIN_DISMISSALS - 1), NOW).size).toBe(0)
  })

  it('임계를 넘으면 감쇠가 시작된다', () => {
    const d = decayByCategory(events(DECAY_MIN_DISMISSALS), NOW)
    expect(d.get(C)).toBeCloseTo(0.05)
  })

  it('무시가 쌓이면 더 깎는다', () => {
    const d = decayByCategory(events(DECAY_MIN_DISMISSALS + 2), NOW)
    expect(d.get(C)).toBeCloseTo(0.15)
  })

  it('창 밖은 세지 않는다 — 마음을 바꿔도 안 돌아오면 안 된다', () => {
    const old = events(10, C, DECAY_WINDOW_DAYS + 1)
    expect(decayByCategory(old, NOW).size).toBe(0)
  })

  it('카테고리를 섞지 않는다', () => {
    const d = decayByCategory([...events(5, C), ...events(1, S)], NOW)
    expect(d.has(C)).toBe(true)
    expect(d.has(S)).toBe(false)
  })
})

describe('감쇠 적용', () => {
  it('감쇠가 없으면 그대로다', () => {
    expect(decayedConfidence(0.9, C, new Map())).toBe(0.9)
  })

  it('확신을 깎는다', () => {
    expect(decayedConfidence(0.9, C, new Map([[C, 0.1]]))).toBeCloseTo(0.8)
  })

  it('바닥 아래로 내려가지 않는다 — 영구 침묵은 감쇠보다 비싸다', () => {
    expect(decayedConfidence(0.95, C, new Map([[C, 0.9]]))).toBe(DECAY_FLOOR)
  })

  it('이미 바닥보다 낮으면 더 깎지 않는다', () => {
    expect(decayedConfidence(0.5, C, new Map([[C, 0.2]]))).toBe(DECAY_FLOOR)
  })
})

describe('감쇠 설명', () => {
  it('없으면 undefined 다', () => {
    expect(decayNote(new Map())).toBeUndefined()
  })

  it('조용해진 이유를 말한다', () => {
    const n = decayNote(new Map([[C, 0.15]]))
    expect(n).toContain('반복 무시')
    expect(n).toContain('15%')
    expect(n).toContain(C)
  })

  it('순서가 결정론적이다', () => {
    const a = decayNote(
      new Map([
        [S, 0.1],
        [C, 0.1],
      ]),
    )
    const b = decayNote(
      new Map([
        [C, 0.1],
        [S, 0.1],
      ]),
    )
    expect(a).toBe(b)
  })
})
