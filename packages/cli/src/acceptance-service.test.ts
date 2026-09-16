import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  acceptanceCounts,
  closeDb,
  type Db,
  finishReview,
  type NewFinding,
  openDb,
  recordFeedback,
  saveFindings,
  startReview,
} from '@veriqo/store'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { recordAcceptance } from './acceptance-service.js'

let db: Db
let dir: string
const R = 'github.com/acme/app'

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'veriqo-accept-'))
  db = openDb({ path: join(dir, 'test.db') })
})
afterEach(async () => {
  closeDb(db)
  await rm(dir, { recursive: true, force: true })
})

const finding = (over: Partial<NewFinding>): NewFinding => ({
  id: 'f1',
  fingerprint: 'fp1',
  reviewId: 1,
  file: 'src/a.ts',
  lineStart: 1,
  lineEnd: 2,
  type: 'Potential issue',
  severity: 'major',
  category: 'functional correctness',
  effortEffort: 'low',
  effortReward: 'high',
  confidence: 900,
  verdict: 'CONFIRMED',
  shortSummary: 's',
  summary: 's',
  failureScenario: 'f',
  agentPrompt: 'a',
  provenance: { dimension: 'correctness' },
  suggestedPatch: null,
  comment: null,
  estimatedReviewMinutes: null,
  reachability: null,
  exploitability: null,
  ...over,
})

/** 리뷰 하나를 만들고 지적을 저장한다 */
const review = (key: string, prNumber: number, rows: NewFinding[]): number => {
  const { review } = startReview(db, {
    repoId: R,
    reviewKey: key,
    patchId: key,
    trigger: 'watch',
    prNumber,
    provider: 'local-claude-code',
  })
  finishReview(db, review.id, { status: 'success' })
  saveFindings(
    db,
    rows.map((r) => ({ ...r, reviewId: review.id })),
  )
  return review.id
}

describe('수락 판정 기록', () => {
  it('첫 리뷰면 비교할 것이 없다', () => {
    const id = review('k1', 7, [finding({})])
    const s = recordAcceptance(db, {
      repoId: R,
      prNumber: 7,
      reviewId: id,
      current: ['fp1'],
      reviewedFiles: ['src/a.ts'],
    })
    expect(s).toEqual({ accepted: 0, notAccepted: 0, pending: 0 })
  })

  it('지적이 사라지고 파일이 바뀌었으면 수락이다', () => {
    review('k1', 7, [finding({})])
    const second = review('k2', 7, [])
    const s = recordAcceptance(db, {
      repoId: R,
      prNumber: 7,
      reviewId: second,
      current: [],
      reviewedFiles: ['src/a.ts'],
    })
    expect(s.accepted).toBe(1)
    expect(acceptanceCounts(db, R).accepted).toBe(1)
  })

  it('지적이 그대로면 수락이 아니다', () => {
    review('k1', 7, [finding({})])
    const second = review('k2', 7, [finding({ id: 'f2' })])
    const s = recordAcceptance(db, {
      repoId: R,
      prNumber: 7,
      reviewId: second,
      current: ['fp1'],
      reviewedFiles: ['src/a.ts'],
    })
    expect(s.accepted).toBe(0)
    expect(s.notAccepted).toBe(1)
  })

  it('안 본 파일은 보류다 — 손대지 않은 지적을 수락으로 세면 안 된다', () => {
    review('k1', 7, [finding({})])
    const second = review('k2', 7, [])
    const s = recordAcceptance(db, {
      repoId: R,
      prNumber: 7,
      reviewId: second,
      current: [],
      reviewedFiles: ['src/other.ts'],
    })
    expect(s.pending).toBe(1)
    expect(s.accepted).toBe(0)
    // **보류는 기록하지 않는다** — 나중에 판정될 때 두 번 세게 된다.
    expect(acceptanceCounts(db, R)).toEqual({ accepted: 0, notAccepted: 0, missed: 0 })
  })

  it('resolve 기록이 있으면 수락으로 세지 않는다', () => {
    review('k1', 7, [finding({})])
    recordFeedback(db, { repoId: R, kind: 'resolved_command', findingId: 'f1' })
    const second = review('k2', 7, [finding({ id: 'f2' })])
    const s = recordAcceptance(db, {
      repoId: R,
      prNumber: 7,
      reviewId: second,
      current: ['fp1'],
      reviewedFiles: ['src/a.ts'],
    })
    expect(s.accepted).toBe(0)
  })

  it('직접 고친 것을 수락으로 센다 — IDE 에서 고친 사람을 잃으면 안 된다', () => {
    review('k1', 7, [finding({})])
    const second = review('k2', 7, [])
    recordAcceptance(db, {
      repoId: R,
      prNumber: 7,
      reviewId: second,
      current: [],
      reviewedFiles: ['src/a.ts'],
    })
    expect(acceptanceCounts(db, R).accepted).toBe(1)
  })

  it('다른 PR 의 리뷰와 비교하지 않는다', () => {
    review('k1', 7, [finding({})])
    const other = review('k2', 9, [])
    const s = recordAcceptance(db, {
      repoId: R,
      prNumber: 9,
      reviewId: other,
      current: [],
      reviewedFiles: ['src/a.ts'],
    })
    expect(s).toEqual({ accepted: 0, notAccepted: 0, pending: 0 })
  })

  it('지문이 빈 옛 데이터는 판정에서 뺀다 — 전부 같은 값으로 묶인다', () => {
    review('k1', 7, [finding({ fingerprint: '' })])
    const second = review('k2', 7, [])
    const s = recordAcceptance(db, {
      repoId: R,
      prNumber: 7,
      reviewId: second,
      current: [],
      reviewedFiles: ['src/a.ts'],
    })
    expect(s).toEqual({ accepted: 0, notAccepted: 0, pending: 0 })
  })

  it('무시는 행을 만들지 않는다 — 행동의 부재로 테이블을 채우지 않는다', () => {
    review('k1', 7, [finding({})])
    const second = review('k2', 7, [finding({ id: 'f2' })])
    recordAcceptance(db, {
      repoId: R,
      prNumber: 7,
      reviewId: second,
      current: ['fp1'],
      reviewedFiles: ['src/a.ts'],
    })
    expect(acceptanceCounts(db, R)).toEqual({ accepted: 0, notAccepted: 0, missed: 0 })
  })
})
