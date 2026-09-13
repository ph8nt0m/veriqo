import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { appliedMigrations, closeDb, type Db, openDb, SCHEMA_VERSION } from './db.js'
import {
  activeFindings,
  cancelStaleRunning,
  dismissFinding,
  findReusable,
  finishReview,
  isDismissed,
  type NewFinding,
  precisionStats,
  prune,
  recentReviews,
  saveFindings,
  saveRejected,
  startReview,
} from './reviews.js'
import { findings, reviews } from './schema.js'

let db: Db
let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'veriqo-store-'))
  db = openDb({ path: join(dir, 'test.db') })
})

afterEach(async () => {
  closeDb(db)
  await rm(dir, { recursive: true, force: true })
})

const review = (over: Partial<Parameters<typeof startReview>[1]> = {}) => ({
  reviewKey: 'repo1:patch1:cfg1:rules1:0.1.0',
  repoId: 'github.com/acme/app',
  patchId: 'patch1',
  trigger: 'cli' as const,
  provider: 'local-claude-code',
  ...over,
})

const finding = (over: Partial<NewFinding> = {}): NewFinding => ({
  id: 'f1',
  reviewId: 1,
  file: 'src/a.ts',
  lineStart: 10,
  lineEnd: 12,
  type: 'Potential issue',
  severity: 'major',
  category: 'functional correctness',
  effortEffort: 'low',
  effortReward: 'high',
  confidence: 900,
  verdict: 'CONFIRMED',
  shortSummary: 'null 체크 누락',
  summary: 'user 가 null 일 때 크래시한다',
  failureScenario: 'getUser() 가 null 을 반환하면 .name 접근에서 TypeError',
  agentPrompt: 'src/a.ts 10-12 줄에서 user 의 null 을 확인하라',
  provenance: { dimension: 'correctness' },
  suggestedPatch: null,
  comment: null,
  estimatedReviewMinutes: null,
  reachability: null,
  exploitability: null,
  ...over,
})

describe('마이그레이션', () => {
  it('스키마를 적용하고 버전을 기록한다', () => {
    const applied = appliedMigrations(db)
    expect(applied).toHaveLength(SCHEMA_VERSION)
    expect(applied.at(-1)?.version).toBe(SCHEMA_VERSION)
  })

  it('다시 열어도 중복 적용하지 않는다 (멱등)', async () => {
    const path = join(dir, 'reopen.db')
    const a = openDb({ path })
    closeDb(a)
    const b = openDb({ path })
    expect(appliedMigrations(b)).toHaveLength(SCHEMA_VERSION)
    closeDb(b)
  })

  it('WAL 과 foreign_keys 를 켠다 (데몬·CLI 동시 접근용)', () => {
    const mode = db.$client.pragma('journal_mode', { simple: true })
    expect(String(mode).toLowerCase()).toBe('wal')
    expect(db.$client.pragma('foreign_keys', { simple: true })).toBe(1)
  })
})

describe('reviewKey 멱등성 (ADR-0003)', () => {
  it('같은 reviewKey 를 두 번 시작하면 기존 것을 돌려준다', () => {
    const first = startReview(db, review())
    expect(first.created).toBe(true)

    const second = startReview(db, review())
    expect(second.created).toBe(false)
    expect(second.review.id).toBe(first.review.id)
    expect(db.select().from(reviews).all()).toHaveLength(1)
  })

  it('DB 가 UNIQUE 를 강제한다 (우회 삽입도 거부)', () => {
    startReview(db, review())
    expect(() => db.insert(reviews).values(review()).run()).toThrow(/UNIQUE/i)
  })

  it('patchId 가 같아도 설정이 다르면 다른 리뷰다', () => {
    startReview(db, review())
    const other = startReview(db, review({ reviewKey: 'repo1:patch1:cfg2:rules1:0.1.0' }))
    expect(other.created).toBe(true)
    expect(db.select().from(reviews).all()).toHaveLength(2)
  })

  it('success 만 재사용 대상이다 (ADR-0020: 나머지는 아무것도 말해주지 않았다)', () => {
    const { review: r } = startReview(db, review())
    expect(findReusable(db, r.reviewKey)).toBeUndefined() // running

    for (const status of ['skipped', 'error', 'rate_limited', 'cancelled'] as const) {
      finishReview(db, r.id, { status })
      expect(findReusable(db, r.reviewKey), status).toBeUndefined()
    }
    finishReview(db, r.id, { status: 'success' })
    expect(findReusable(db, r.reviewKey)?.id).toBe(r.id)
  })
})

describe('findings', () => {
  it('저장하고 조회한다', () => {
    const { review: r } = startReview(db, review())
    saveFindings(db, [finding({ reviewId: r.id })])
    const rows = db.select().from(findings).all()
    expect(rows).toHaveLength(1)
    expect(rows[0]?.failureScenario).toContain('TypeError')
    expect(rows[0]?.provenance).toEqual({ dimension: 'correctness' })
  })

  it('같은 id 는 덮어쓴다 (재리뷰에서 같은 결함이 같은 id 로 온다)', () => {
    const { review: r } = startReview(db, review())
    saveFindings(db, [finding({ reviewId: r.id, severity: 'minor' })])
    saveFindings(db, [finding({ reviewId: r.id, severity: 'critical' })])
    const rows = db.select().from(findings).all()
    expect(rows).toHaveLength(1)
    expect(rows[0]?.severity).toBe('critical')
  })

  it('리뷰를 지우면 findings 도 cascade 로 지워진다', () => {
    const { review: r } = startReview(db, review())
    saveFindings(db, [finding({ reviewId: r.id })])
    db.delete(reviews).run()
    expect(db.select().from(findings).all()).toHaveLength(0)
  })

  it('effort 2×2 를 두 컬럼으로 저장한다', () => {
    const { review: r } = startReview(db, review())
    saveFindings(db, [finding({ reviewId: r.id, effortEffort: 'high', effortReward: 'low' })])
    const row = db.select().from(findings).get()
    expect([row?.effortEffort, row?.effortReward]).toEqual(['high', 'low'])
  })
})

describe('무시 (dismissal)', () => {
  it('무시된 finding 은 활성 목록에서 빠진다', () => {
    const { review: r } = startReview(db, review())
    saveFindings(db, [
      finding({ id: 'keep', reviewId: r.id }),
      finding({ id: 'drop', reviewId: r.id }),
    ])
    dismissFinding(db, { findingId: 'drop', repoId: 'github.com/acme/app', reason: '의도된 동작' })

    expect(isDismissed(db, 'drop')).toBe(true)
    expect(activeFindings(db, r.id).map((f) => f.id)).toEqual(['keep'])
  })

  it('무시는 finding 을 덮어써도 유지된다 (별도 테이블이므로)', () => {
    const { review: r } = startReview(db, review())
    saveFindings(db, [finding({ id: 'f1', reviewId: r.id })])
    dismissFinding(db, { findingId: 'f1', repoId: 'github.com/acme/app' })
    saveFindings(db, [finding({ id: 'f1', reviewId: r.id, severity: 'critical' })])
    expect(isDismissed(db, 'f1')).toBe(true)
    expect(activeFindings(db, r.id)).toHaveLength(0)
  })

  it('같은 finding 을 두 번 무시해도 오류가 없다', () => {
    dismissFinding(db, { findingId: 'x', repoId: 'r' })
    expect(() => dismissFinding(db, { findingId: 'x', repoId: 'r' })).not.toThrow()
  })
})

describe('정밀도 지표 (ADR-0009)', () => {
  it('REJECTED 비율을 계산한다', () => {
    const { review: r } = startReview(db, review())
    finishReview(db, r.id, { status: 'success' })
    saveFindings(db, [
      finding({ id: 'a', reviewId: r.id }),
      finding({ id: 'b', reviewId: r.id }),
      finding({ id: 'c', reviewId: r.id }),
    ])
    saveRejected(db, r.id, [
      { file: 'src/a.ts', dimension: 'correctness', summary: '오탐', rebuttal: '이미 막혀 있다' },
    ])

    const stats = precisionStats(db, 'github.com/acme/app')
    expect(stats).toEqual({ findings: 3, rejected: 1, rejectionRate: 0.25 })
  })

  it('데이터가 없으면 0 이다', () => {
    expect(precisionStats(db, 'unknown')).toEqual({ findings: 0, rejected: 0, rejectionRate: 0 })
  })

  it('실패한 리뷰는 통계에서 제외한다', () => {
    const { review: r } = startReview(db, review())
    finishReview(db, r.id, { status: 'error' })
    saveFindings(db, [finding({ reviewId: r.id })])
    expect(precisionStats(db, 'github.com/acme/app').findings).toBe(0)
  })
})

describe('리뷰 생애주기', () => {
  it('텔레메트리를 기록한다 (관측용, 게이트 아님)', () => {
    const { review: r } = startReview(db, review())
    finishReview(db, r.id, {
      status: 'success',
      costUsdMicros: 70_000,
      inputTokens: 45_000,
      outputTokens: 3_000,
      cacheReadTokens: 22_000,
      durationMs: 180_000,
    })
    const row = db.select().from(reviews).get()
    expect(row?.costUsd).toBe(70_000)
    expect(row?.cacheReadTokens).toBe(22_000)
    expect(row?.finishedAt).toBeGreaterThan(0)
  })

  it('프로세스가 죽어 running 으로 남은 리뷰를 정리한다', () => {
    const { review: r } = startReview(db, review())
    // 시작 시각을 과거로 돌린다
    db.$client.prepare('UPDATE reviews SET started_at = ? WHERE id = ?').run(0, r.id)

    expect(cancelStaleRunning(db, 3600)).toBe(1)
    expect(db.select().from(reviews).get()?.status).toBe('cancelled')
  })

  it('최근 것부터 나열한다', () => {
    for (let i = 0; i < 3; i++) {
      const { review: r } = startReview(db, review({ reviewKey: `k${i}`, patchId: `p${i}` }))
      db.$client.prepare('UPDATE reviews SET started_at = ? WHERE id = ?').run(1000 + i, r.id)
    }
    expect(recentReviews(db, 'github.com/acme/app').map((r) => r.patchId)).toEqual([
      'p2',
      'p1',
      'p0',
    ])
  })
})

describe('prune (ADR-0011 보존 정책)', () => {
  it('오래된 리뷰와 그 findings 를 지운다', () => {
    const { review: old } = startReview(db, review({ reviewKey: 'old' }))
    const { review: fresh } = startReview(db, review({ reviewKey: 'fresh', patchId: 'p2' }))
    saveFindings(db, [finding({ id: 'oldF', reviewId: old.id })])
    saveFindings(db, [finding({ id: 'freshF', reviewId: fresh.id })])
    db.$client.prepare('UPDATE reviews SET started_at = 0 WHERE id = ?').run(old.id)

    const res = prune(db, { reviewDays: 90 })
    expect(res.reviews).toBe(1)
    expect(
      db
        .select()
        .from(findings)
        .all()
        .map((f) => f.id),
    ).toEqual(['freshF'])
  })

  it('rejected 는 더 짧은 보존 기간을 쓴다', () => {
    const { review: r } = startReview(db, review())
    saveRejected(db, r.id, [{ file: 'a', dimension: 'd', summary: 's', rebuttal: 'r' }])
    db.$client.prepare('UPDATE rejected_candidates SET created_at = 0').run()

    const res = prune(db, { reviewDays: 90, rejectedDays: 14 })
    expect(res.rejected).toBe(1)
    expect(res.reviews).toBe(0) // 리뷰 자체는 아직 안 오래됐다
  })
})

describe('동시 접근 (데몬 + CLI)', () => {
  it('두 커넥션이 같은 DB 를 읽고 쓴다', () => {
    const path = join(dir, 'concurrent.db')
    const daemon = openDb({ path })
    const cli = openDb({ path })

    const { review: r } = startReview(daemon, review())
    // CLI 가 데몬이 쓴 것을 본다
    expect(findReusable(cli, r.reviewKey)).toBeUndefined()
    finishReview(daemon, r.id, { status: 'success' })
    expect(findReusable(cli, r.reviewKey)?.id).toBe(r.id)

    // CLI 도 쓸 수 있고 데몬이 본다
    saveFindings(cli, [finding({ reviewId: r.id })])
    expect(db.$client.name).not.toBe(path) // 다른 DB 임을 확인
    expect(activeFindings(daemon, r.id)).toHaveLength(1)

    closeDb(daemon)
    closeDb(cli)
  })

  it('두 커넥션이 같은 reviewKey 를 넣으면 하나만 성공한다', () => {
    const path = join(dir, 'race.db')
    const a = openDb({ path })
    const b = openDb({ path })

    const first = startReview(a, review())
    const second = startReview(b, review())

    expect(first.created).toBe(true)
    expect(second.created).toBe(false)
    expect(second.review.id).toBe(first.review.id)

    closeDb(a)
    closeDb(b)
  })
})
