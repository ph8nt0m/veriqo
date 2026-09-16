import { describe, expect, it } from 'vitest'
import { openDb } from './db.js'
import {
  activeFindings,
  dismissFinding,
  heldFindings,
  type NewFinding,
  saveFindings,
  startReview,
} from './reviews.js'

const row = (id: string, over: Partial<NewFinding> = {}): NewFinding => ({
  id,
  reviewId: 1,
  fingerprint: `fp-${id}`,
  file: 'src/a.ts',
  lineStart: 1,
  lineEnd: 1,
  type: 'Potential issue',
  severity: 'minor',
  category: 'functional correctness',
  effortEffort: 'low',
  effortReward: 'high',
  confidence: 600,
  verdict: 'PLAUSIBLE',
  shortSummary: '요약',
  summary: '설명',
  failureScenario: '시나리오',
  agentPrompt: '고쳐라',
  provenance: '{}',
  suggestedPatch: null,
  comment: null,
  estimatedReviewMinutes: null,
  reachability: null,
  exploitability: null,
  ...over,
})

function seeded() {
  const db = openDb({ path: ':memory:' })
  startReview(db, {
    reviewKey: 'k',
    repoId: 'r',
    patchId: 'p',
    trigger: 'cli',
    provider: 'claude',
  })
  return db
}

describe('보류 finding 저장', () => {
  it('**보류를 버리지 않는다** — 프로세스가 끝나도 남는다', () => {
    const db = seeded()
    saveFindings(db, [
      row('a'.repeat(32)),
      row('b'.repeat(32), { heldReason: '확신 60% 가 임계 70% 미만' }),
    ])
    expect(heldFindings(db, 1).map((f) => f.id)).toEqual(['b'.repeat(32)])
    expect(heldFindings(db, 1)[0]?.heldReason).toContain('임계')
    db.$client.close()
  })

  it('`activeFindings` 는 보류를 돌려주지 않는다 — 게이트가 무력해지면 안 된다', () => {
    const db = seeded()
    saveFindings(db, [
      row('a'.repeat(32)),
      row('b'.repeat(32), { heldReason: '보류' }),
      row('c'.repeat(32), { heldReason: '보류' }),
    ])
    expect(activeFindings(db, 1).map((f) => f.id)).toEqual(['a'.repeat(32)])
    db.$client.close()
  })

  it('보류가 없으면 빈 배열이다', () => {
    const db = seeded()
    saveFindings(db, [row('a'.repeat(32))])
    expect(heldFindings(db, 1)).toEqual([])
    db.$client.close()
  })

  it('무시 결정은 게시된 것에만 걸린다', () => {
    const db = seeded()
    saveFindings(db, [row('a'.repeat(32)), row('b'.repeat(32), { heldReason: '보류' })])
    dismissFinding(db, { findingId: 'a'.repeat(32), repoId: 'r' })
    expect(activeFindings(db, 1)).toEqual([])
    // 보류는 무시와 무관하게 남는다 — 다른 축이다.
    expect(heldFindings(db, 1)).toHaveLength(1)
    db.$client.close()
  })

  it('재리뷰에서 보류가 게시로 승격되면 덮어쓴다', () => {
    const db = seeded()
    const id = 'a'.repeat(32)
    saveFindings(db, [row(id, { heldReason: '확신 부족' })])
    expect(activeFindings(db, 1)).toHaveLength(0)
    // 같은 id 로 다시 저장 — 이번엔 게시.
    saveFindings(db, [row(id, { heldReason: null })])
    expect(activeFindings(db, 1)).toHaveLength(1)
    expect(heldFindings(db, 1)).toHaveLength(0)
    db.$client.close()
  })
})
