import { describe, expect, it } from 'vitest'
import type { Learning } from './record.js'
import { MAX_PROMPT_LEARNINGS, selectLearnings, toRuleEntries } from './select.js'

const NOW = 1_700_000_000

const l = (over: Partial<Learning> = {}): Learning => ({
  id: 1,
  repoId: 'r',
  text: '에러를 삼키지 마라',
  scope: 'auto',
  status: 'approved',
  source: 'chat',
  prScoped: false,
  evidenceCount: 1,
  usageCount: 0,
  createdAt: NOW - 86_400,
  updatedAt: NOW - 86_400,
  ...over,
})

const pick = (learnings: Learning[], over: Record<string, unknown> = {}) =>
  selectLearnings({ learnings, now: NOW, approvalDelayDays: 0, ...over })

describe('선택', () => {
  it('적용 가능한 것을 고른다', () => {
    expect(pick([l()]).selected).toHaveLength(1)
  })

  it('빠진 이유를 남긴다 — "왜 안 먹나"에 답할 것이 있어야 한다', () => {
    const r = pick([l({ status: 'rejected' })])
    expect(r.selected).toHaveLength(0)
    expect(r.excluded[0]?.reason).toContain('거부')
    expect(r.excluded[0]?.id).toBe(1)
  })

  it('파일 한정을 걸러낸다', () => {
    const r = pick([l({ filePattern: 'src/api' })], { files: ['README.md'] })
    expect(r.selected).toHaveLength(0)
    expect(r.excluded[0]?.reason).toContain('src/api')
  })

  it('다른 PR 의 PR 한정 learning 을 뺀다', () => {
    const r = pick([l({ prScoped: true, sourcePrNumber: 3 })], { prNumber: 9 })
    expect(r.selected).toHaveLength(0)
  })
})

describe('순서와 상한', () => {
  it('많이 쓰인 것을 먼저 넣는다 — 잘리는 쪽이 안 쓰인 규약이어야 한다', () => {
    const r = pick([l({ id: 1, usageCount: 0 }), l({ id: 2, usageCount: 5 })])
    expect(r.selected.map((s) => s.id)).toEqual([2, 1])
  })

  it('동점은 id 로 자른다 — 프리픽스가 흔들리면 캐시 히트율이 0 이 된다', () => {
    const r = pick([l({ id: 9, usageCount: 2 }), l({ id: 3, usageCount: 2 })])
    expect(r.selected.map((s) => s.id)).toEqual([3, 9])
  })

  it('상한을 넘으면 그 사실을 이유로 남긴다', () => {
    const many = Array.from({ length: 5 }, (_, i) => l({ id: i + 1 }))
    const r = pick(many, { limit: 3 })
    expect(r.selected).toHaveLength(3)
    expect(r.excluded).toHaveLength(2)
    expect(r.excluded[0]?.reason).toContain('상한 3개')
  })

  it('기본 상한이 있다', () => {
    const many = Array.from({ length: MAX_PROMPT_LEARNINGS + 2 }, (_, i) => l({ id: i + 1 }))
    expect(pick(many).selected).toHaveLength(MAX_PROMPT_LEARNINGS)
  })
})

describe('룰 변환', () => {
  it('path instructions 보다 뒤다', () => {
    expect(toRuleEntries([l()])[0]?.priority).toBe(1)
  })

  it('출처를 id 로 남긴다 — 어느 learning 이 걸렸는지 추적할 수 있어야 한다', () => {
    expect(toRuleEntries([l({ id: 42 })])[0]?.source).toBe('learning:42')
  })

  it('파일 패턴을 범위로 넘긴다', () => {
    expect(toRuleEntries([l({ filePattern: 'src/api' })])[0]?.scope).toBe('src/api')
  })

  it('빈 패턴은 범위를 만들지 않는다', () => {
    expect(toRuleEntries([l({ filePattern: '' })])[0]?.scope).toBeUndefined()
  })
})
