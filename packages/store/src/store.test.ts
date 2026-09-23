import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { appliedMigrations, closeDb, type Db, openDb, SCHEMA_VERSION } from './db.js'
import {
  activeFindings,
  cancelRunningByTrigger,
  cancelStaleRunning,
  dismissFinding,
  findingCounts,
  findLastReviewed,
  findReusable,
  finishReview,
  isDismissed,
  loadCheckVerdict,
  type NewFinding,
  precisionStats,
  prune,
  recentReviews,
  repoSummaries,
  saveCheckVerdict,
  saveFindings,
  saveRejected,
  startReview,
} from './reviews.js'
import { checkVerdicts, findings, reviews } from './schema.js'
import { getWatchedOrg, upsertWatchedOrg } from './watch.js'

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
  fingerprint: 'fp1',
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

  it('두 프로세스가 동시에 열어도 마이그레이션이 한 번만 적용된다', () => {
    // 데몬과 CLI 가 같이 뜨면 둘 다 "아직 안 됐다"로 보고 둘 다 ALTER 를
    // 시도해 뒤늦은 쪽이 `duplicate column name` 으로 죽었다.
    const path = join(dir, 'concurrent-migrate.db')
    const a = openDb({ path })
    const b = openDb({ path })
    expect(appliedMigrations(a)).toHaveLength(SCHEMA_VERSION)
    expect(appliedMigrations(b)).toHaveLength(SCHEMA_VERSION)
    // 세 번째가 붙어도 그대로다
    const c = openDb({ path })
    expect(appliedMigrations(c)).toHaveLength(SCHEMA_VERSION)
    closeDb(a)
    closeDb(b)
    closeDb(c)
  })

  it('WAL 과 foreign_keys 를 켠다 (데몬·CLI 동시 접근용)', () => {
    const mode = db.$client.pragma('journal_mode', { simple: true })
    expect(String(mode).toLowerCase()).toBe('wal')
    expect(db.$client.pragma('foreign_keys', { simple: true })).toBe(1)
  })
})

describe('근거 카운터 (마이그레이션 2)', () => {
  it('toolsRan·heldCount 를 기록하고 읽는다', () => {
    // merge readiness 의 confidence 가 이 두 값에 기댄다. 기록하지 않으면
    // 대시보드가 정적분석이 돌았을 때도 "근거가 얕다"를 영구히 말한다.
    const { review: r } = startReview(db, review())
    finishReview(db, r.id, { status: 'success', toolsRan: 3, heldCount: 2 })
    const row = db.select().from(reviews).where(eq(reviews.id, r.id)).get()
    expect(row?.toolsRan).toBe(3)
    expect(row?.heldCount).toBe(2)
  })

  it('주지 않으면 null 로 남는다 — 0 으로 추측하지 않는다', () => {
    // "0개 돌았다"와 "모른다"는 다른 말이다.
    const { review: r } = startReview(db, review())
    finishReview(db, r.id, { status: 'error' })
    const row = db.select().from(reviews).where(eq(reviews.id, r.id)).get()
    expect(row?.toolsRan).toBeNull()
    expect(row?.heldCount).toBeNull()
  })
})

describe('최근 리뷰 정렬', () => {
  it('같은 초에 들어온 런도 최신이 먼저다', () => {
    // startedAt 은 초 단위다. 타이를 id 로 깨지 않으면 SQLite 가 오래된 것부터
    // 돌려주고, 대시보드가 `[0]` 을 "가장 최근"으로 고르므로 옛 런이 열린다.
    const ids: number[] = []
    for (let i = 0; i < 5; i += 1) {
      ids.push(startReview(db, review({ reviewKey: `key-${i}` })).review.id)
    }
    const got = recentReviews(db, 'github.com/acme/app').map((r) => r.id)
    expect(got).toEqual([...ids].reverse())
  })

  it('startedAt 이 다르면 그것이 우선이다', () => {
    const older = startReview(db, review({ reviewKey: 'old' })).review
    const newer = startReview(db, review({ reviewKey: 'new' })).review
    // 옛 런의 시각을 미래로 밀면 그것이 먼저 와야 한다.
    db.update(reviews)
      .set({ startedAt: newer.startedAt + 100 })
      .where(eq(reviews.id, older.id))
      .run()
    expect(recentReviews(db, 'github.com/acme/app').map((r) => r.id)).toEqual([older.id, newer.id])
  })
})

describe('리뷰별 severity 분포 (목록 화면)', () => {
  it('severity 로 쪼개 센다', () => {
    const { review: r } = startReview(db, review())
    saveFindings(db, [
      finding({ id: 'a', reviewId: r.id, severity: 'critical' }),
      finding({ id: 'b', reviewId: r.id, severity: 'critical' }),
      finding({ id: 'c', reviewId: r.id, severity: 'minor' }),
    ])
    const counts = findingCounts(db, [r.id])
    const crit = counts.find((c) => c.severity === 'critical')
    expect(crit?.count).toBe(2)
    expect(counts.find((c) => c.severity === 'minor')?.count).toBe(1)
  })

  it('무시한 finding 은 세지 않는다 — activeFindings 와 같은 규칙이다', () => {
    const { review: r } = startReview(db, review())
    saveFindings(db, [
      finding({ id: 'a', reviewId: r.id, severity: 'major' }),
      finding({ id: 'b', reviewId: r.id, severity: 'major' }),
    ])
    dismissFinding(db, { findingId: 'a', repoId: 'github.com/acme/app' })
    expect(findingCounts(db, [r.id])).toEqual([{ reviewId: r.id, severity: 'major', count: 1 }])
  })

  it('빈 입력에 쿼리를 날리지 않는다', () => {
    expect(findingCounts(db, [])).toEqual([])
  })
})

describe('리포 요약 (대시보드 선택기)', () => {
  it('리포별 개수·마지막 상태를 최근 순으로 준다', () => {
    const { review: a } = startReview(db, review({ reviewKey: 'k1', repoId: 'r/one' }))
    finishReview(db, a.id, { status: 'success' })
    startReview(db, review({ reviewKey: 'k2', repoId: 'r/one' }))
    const { review: c } = startReview(db, review({ reviewKey: 'k3', repoId: 'r/two' }))
    finishReview(db, c.id, { status: 'error' })

    const sums = repoSummaries(db)
    const one = sums.find((s) => s.repoId === 'r/one')
    const two = sums.find((s) => s.repoId === 'r/two')
    expect(one?.reviews).toBe(2)
    expect(two?.reviews).toBe(1)
    // 마지막 런이 error 였다는 것이 목록에서 보여야 한다 (ADR-0020).
    expect(two?.lastStatus).toBe('error')
  })

  it('리뷰가 없으면 빈 목록이다', () => {
    expect(repoSummaries(db)).toEqual([])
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

  it('데몬이 시작할 때 이전 데몬의 watch 리뷰를 나이와 상관없이 치운다', () => {
    // 방금 시작한 것처럼 보여도 이전 프로세스의 것이다 — 나이로 기다리면
    // 그 PR 의 재리뷰가 몇 시간 막힌다.
    const watch = startReview(db, review({ trigger: 'watch' })).review
    const cli = startReview(db, review({ reviewKey: 'k-cli', patchId: 'p-cli' })).review

    expect(cancelRunningByTrigger(db, 'watch', '이전 데몬')).toBe(1)
    const status = (id: number) => db.select().from(reviews).where(eq(reviews.id, id)).get()?.status
    expect(status(watch.id)).toBe('cancelled')
    // 사용자가 터미널에서 돌리는 리뷰는 건드리지 않는다.
    expect(status(cli.id)).toBe('running')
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

describe('푸시 시각', () => {
  it('리뷰 행에 남는다 — 사용자가 겪는 지연의 기준점이다', () => {
    const { review: r } = startReview(db, review({ headSha: 'h1', headPushedAt: 1_790_000_000 }))
    const row = db.select().from(reviews).where(eq(reviews.id, r.id)).get()
    expect(row?.headPushedAt).toBe(1_790_000_000)
  })

  it('모르면 비운다 — 지어낸 기준으로 재면 지연이 0 으로 보인다', () => {
    const { review: r } = startReview(db, review({ reviewKey: 'k-nopush', patchId: 'p-nopush' }))
    const row = db.select().from(reviews).where(eq(reviews.id, r.id)).get()
    expect(row?.headPushedAt).toBeNull()
  })

  /**
   * **두 기준점을 따로 남긴다.**
   *
   * 커밋 시각으로 대기를 재면 우리가 기다린 것이 아닌 시간이 섞인다 — draft 로 있던
   * 시간, 데몬이 꺼져 있던 시간, 라벨이 붙기 전 시간. 실측 (2026-09-23): draft 였다가
   * 해제된 acme-infra#186 이 **521분 대기**로 계산됐고 그 수치를 보고 자리 부족을
   * 의심했다. 같은 착오를 하루에 세 번 했다.
   */
  it('리뷰 대상이 된 시각을 따로 남긴다 — 커밋 시각과 섞으면 대기를 못 잰다', () => {
    const { review: r } = startReview(
      db,
      review({
        reviewKey: 'k-queued',
        patchId: 'p-queued',
        headPushedAt: 1_790_000_000,
        queuedAt: 1_790_030_000,
      }),
    )
    const row = db.select().from(reviews).where(eq(reviews.id, r.id)).get()
    expect(row?.headPushedAt).toBe(1_790_000_000)
    expect(row?.queuedAt).toBe(1_790_030_000)
    // 두 값이 다르다는 것이 요점이다 — 같으면 나눠 볼 이유가 없다.
    expect(row?.queuedAt).not.toBe(row?.headPushedAt)
  })

  it('감시가 시작한 것이 아니면 비운다 — CLI 단발 실행에는 줄이 없다', () => {
    const { review: r } = startReview(db, review({ reviewKey: 'k-noq', patchId: 'p-noq' }))
    const row = db.select().from(reviews).where(eq(reviews.id, r.id)).get()
    expect(row?.queuedAt).toBeNull()
  })
})

describe('체크 판정 캐시', () => {
  it('같은 키면 저장한 판정을 돌려준다', () => {
    const verdict = { name: 'title', status: 'passed', explanation: 'ok' }
    expect(loadCheckVerdict(db, 'k')).toBeUndefined()
    saveCheckVerdict(db, 'k', verdict)
    expect(loadCheckVerdict(db, 'k')).toEqual(verdict)
    // 같은 키로 다시 쓰면 덮는다.
    saveCheckVerdict(db, 'k', { name: 'title', status: 'violated', explanation: 'no' })
    expect(loadCheckVerdict(db, 'k')).toMatchObject({ status: 'violated' })
  })

  it('한 달 넘은 것은 쓸 때 지운다 — 입력이 바뀐 키는 다시 쓰이지 않는다', () => {
    saveCheckVerdict(db, 'old', { status: 'passed' })
    db.$client.prepare('UPDATE check_verdicts SET created_at = 0').run()
    saveCheckVerdict(db, 'new', { status: 'passed' })
    expect(
      db
        .select()
        .from(checkVerdicts)
        .all()
        .map((r) => r.cacheKey),
    ).toEqual(['new'])
  })
})

describe('직전 리뷰', () => {
  it('비교한 base 도 돌려준다 — rebase 뒤 증분이 그것으로 파일을 가린다', () => {
    const { review: r } = startReview(
      db,
      review({ prNumber: 7, headSha: 'h1', baseSha: 'b1', trigger: 'watch' }),
    )
    finishReview(db, r.id, { status: 'success' })
    expect(findLastReviewed(db, 'github.com/acme/app', 7)).toEqual({
      id: r.id,
      headSha: 'h1',
      baseSha: 'b1',
    })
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

describe('머지 차단 기준 (fail_on)', () => {
  it('기본은 막지 않는다 — 켜는 것은 사람이 정한다', () => {
    const db = openDb({ path: ':memory:' })
    try {
      expect(upsertWatchedOrg(db, { org: 'acme' }).failOn).toBeNull()
    } finally {
      closeDb(db)
    }
  })

  it('설정하고 다시 읽는다', () => {
    const db = openDb({ path: ':memory:' })
    try {
      upsertWatchedOrg(db, { org: 'acme' })
      upsertWatchedOrg(db, { org: 'acme', failOn: 'major' })
      expect(getWatchedOrg(db, 'acme')?.failOn).toBe('major')
    } finally {
      closeDb(db)
    }
  })

  it('null 은 끄는 것이고 undefined 는 안 건드리는 것이다', () => {
    const db = openDb({ path: ':memory:' })
    try {
      upsertWatchedOrg(db, { org: 'acme', failOn: 'critical' })
      // 간격만 바꾼다 — 게이트가 조용히 꺼지면 안 된다.
      upsertWatchedOrg(db, { org: 'acme', intervalSeconds: 300 })
      expect(getWatchedOrg(db, 'acme')?.failOn).toBe('critical')
      upsertWatchedOrg(db, { org: 'acme', failOn: null })
      expect(getWatchedOrg(db, 'acme')?.failOn).toBeNull()
    } finally {
      closeDb(db)
    }
  })
})
