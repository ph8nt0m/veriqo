import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import type { Db } from './db.js'
import { dismissals, findings, rejectedCandidates, reviews } from './schema.js'

export type ReviewStatus =
  | 'running'
  | 'success'
  | 'skipped'
  | 'error'
  | 'rate_limited'
  | 'cancelled'
export type TriggerKind = 'cli' | 'hook' | 'watch' | 'command' | 'plugin'

export type NewReview = {
  reviewKey: string
  repoId: string
  patchId: string
  trigger: TriggerKind
  provider: string
  headSha?: string
  baseSha?: string
  prNumber?: number
}

export type ReviewRow = typeof reviews.$inferSelect
export type FindingRow = typeof findings.$inferSelect

/**
 * 리뷰를 시작한다. 같은 `reviewKey` 가 이미 있으면 **새로 만들지 않고 기존 것을 돌려준다**.
 *
 * 이것이 ADR-0003 의 멱등성 계약이다. 반환값의 `created` 로 호출자가 판단한다:
 *   created: true   → 리뷰를 실행해야 한다
 *   created: false  → 기존 결과를 재사용한다 (단 실패한 런은 재시도 대상이다)
 */
export function startReview(db: Db, input: NewReview): { review: ReviewRow; created: boolean } {
  const existing = db.select().from(reviews).where(eq(reviews.reviewKey, input.reviewKey)).get()
  if (existing !== undefined) return { review: existing, created: false }

  const row = db
    .insert(reviews)
    .values({
      reviewKey: input.reviewKey,
      repoId: input.repoId,
      patchId: input.patchId,
      trigger: input.trigger,
      provider: input.provider,
      status: 'running',
      ...(input.headSha !== undefined ? { headSha: input.headSha } : {}),
      ...(input.baseSha !== undefined ? { baseSha: input.baseSha } : {}),
      ...(input.prNumber !== undefined ? { prNumber: input.prNumber } : {}),
    })
    .returning()
    .get()
  return { review: row, created: true }
}

/**
 * 재사용 가능한 완료 리뷰를 찾는다.
 *
 * **`success` 만 재사용한다** (ADR-0020). skipped·error·rate_limited·cancelled 는
 * "아무것도 말해주지 않았다"는 뜻이므로 재리뷰해야 한다.
 */
export function findReusable(db: Db, reviewKey: string): ReviewRow | undefined {
  return db
    .select()
    .from(reviews)
    .where(and(eq(reviews.reviewKey, reviewKey), eq(reviews.status, 'success')))
    .get()
}

export type FinishInput = {
  status: Exclude<ReviewStatus, 'running'>
  statusDetail?: string
  costUsdMicros?: number
  inputTokens?: number
  outputTokens?: number
  cacheReadTokens?: number
  durationMs?: number
}

export function finishReview(db: Db, reviewId: number, input: FinishInput): void {
  db.update(reviews)
    .set({
      status: input.status,
      finishedAt: Math.floor(Date.now() / 1000),
      ...(input.statusDetail !== undefined ? { statusDetail: input.statusDetail } : {}),
      ...(input.costUsdMicros !== undefined ? { costUsd: input.costUsdMicros } : {}),
      ...(input.inputTokens !== undefined ? { inputTokens: input.inputTokens } : {}),
      ...(input.outputTokens !== undefined ? { outputTokens: input.outputTokens } : {}),
      ...(input.cacheReadTokens !== undefined ? { cacheReadTokens: input.cacheReadTokens } : {}),
      ...(input.durationMs !== undefined ? { durationMs: input.durationMs } : {}),
    })
    .where(eq(reviews.id, reviewId))
    .run()
}

/** 실행 중으로 남은 리뷰를 취소로 바꾼다. 데몬 재시작 후 정리용. */
export function cancelStaleRunning(db: Db, olderThanSeconds: number): number {
  const cutoff = Math.floor(Date.now() / 1000) - olderThanSeconds
  const res = db
    .update(reviews)
    .set({
      status: 'cancelled',
      statusDetail: '프로세스가 종료되어 미완료로 남았다',
      finishedAt: Math.floor(Date.now() / 1000),
    })
    .where(and(eq(reviews.status, 'running'), sql`${reviews.startedAt} < ${cutoff}`))
    .run()
  return res.changes
}

/** id 로 리뷰 행을 찾는다. 대시보드 상세 화면이 쓴다 */
export function findReviewById(db: Db, id: number): ReviewRow | undefined {
  return db.select().from(reviews).where(eq(reviews.id, id)).get()
}

/** reviewKey 로 리뷰 행을 찾는다. 상태를 가리지 않는다 (findReusable 은 success 만 본다) */
export function findByKey(db: Db, reviewKey: string): ReviewRow | undefined {
  return db.select().from(reviews).where(eq(reviews.reviewKey, reviewKey)).get()
}

/**
 * 리뷰 행을 지운다. findings·rejected_candidates 가 FK cascade 로 함께 사라진다.
 *
 * 재리뷰 전에 부른다. 같은 행에 덮어쓰면 **이번 리뷰가 더 이상 보고하지 않는
 * 옛 finding 이 남아** 다음 캐시 조회에서 부활한다 — `saveFindings` 는 upsert 라
 * 사라진 finding 을 지우지 않는다.
 */
export function deleteReview(db: Db, reviewId: number): void {
  db.delete(reviews).where(eq(reviews.id, reviewId)).run()
}

export type NewFinding = Omit<FindingRow, 'createdAt' | 'schemaVersion'> & {
  schemaVersion?: number
}

/**
 * findings 를 저장한다.
 *
 * `id` 는 안정적 해시이므로 재리뷰에서 같은 결함이 같은 id 로 온다.
 * 그때는 **덮어쓴다** — 같은 결함의 최신 표현을 유지하되 사용자의 무시 결정은
 * 별도 테이블에 있으므로 영향받지 않는다.
 */
export function saveFindings(db: Db, rows: readonly NewFinding[]): void {
  if (rows.length === 0) return
  const tx = db.$client.transaction(() => {
    for (const r of rows) {
      db.insert(findings)
        .values(r)
        .onConflictDoUpdate({ target: findings.id, set: { ...r } })
        .run()
    }
  })
  tx()
}

export function saveRejected(
  db: Db,
  reviewId: number,
  rows: readonly { file: string; dimension: string; summary: string; rebuttal: string }[],
): void {
  if (rows.length === 0) return
  db.insert(rejectedCandidates)
    .values(rows.map((r) => ({ ...r, reviewId })))
    .run()
}

/** 무시되지 않은 findings. 게시 대상을 고를 때 쓴다. */
export function activeFindings(db: Db, reviewId: number): FindingRow[] {
  const dismissed = db
    .select({ id: dismissals.findingId })
    .from(dismissals)
    .all()
    .map((r) => r.id)
  const all = db.select().from(findings).where(eq(findings.reviewId, reviewId)).all()
  if (dismissed.length === 0) return all
  const set = new Set(dismissed)
  return all.filter((f) => !set.has(f.id))
}

export function dismissFinding(
  db: Db,
  input: { findingId: string; repoId: string; reason?: string },
): void {
  db.insert(dismissals)
    .values({
      findingId: input.findingId,
      repoId: input.repoId,
      ...(input.reason !== undefined ? { reason: input.reason } : {}),
    })
    .onConflictDoNothing()
    .run()
}

export function isDismissed(db: Db, findingId: string): boolean {
  return db.select().from(dismissals).where(eq(dismissals.findingId, findingId)).get() !== undefined
}

/** 리포의 최근 리뷰 */
export function recentReviews(db: Db, repoId: string, limit = 20): ReviewRow[] {
  return db
    .select()
    .from(reviews)
    .where(eq(reviews.repoId, repoId))
    .orderBy(desc(reviews.startedAt))
    .limit(limit)
    .all()
}

/**
 * 정밀도 지표 (ADR-0009).
 * REJECTED 비율이 5% 미만이면 Stage 2 검증이 일하지 않는다는 신호다.
 */
export function precisionStats(
  db: Db,
  repoId: string,
): { findings: number; rejected: number; rejectionRate: number } {
  const ids = db
    .select({ id: reviews.id })
    .from(reviews)
    .where(and(eq(reviews.repoId, repoId), eq(reviews.status, 'success')))
    .all()
    .map((r) => r.id)
  if (ids.length === 0) return { findings: 0, rejected: 0, rejectionRate: 0 }

  const f = db
    .select({ n: sql<number>`count(*)` })
    .from(findings)
    .where(inArray(findings.reviewId, ids))
    .get()
  const r = db
    .select({ n: sql<number>`count(*)` })
    .from(rejectedCandidates)
    .where(inArray(rejectedCandidates.reviewId, ids))
    .get()
  const fn = f?.n ?? 0
  const rn = r?.n ?? 0
  const total = fn + rn
  return { findings: fn, rejected: rn, rejectionRate: total === 0 ? 0 : rn / total }
}

/** 보존 정책에 따라 오래된 데이터를 지운다 (ADR-0011). */
export function prune(
  db: Db,
  opts: { reviewDays?: number; rejectedDays?: number; transcriptDays?: number } = {},
): { reviews: number; rejected: number } {
  const day = 24 * 60 * 60
  const nowS = Math.floor(Date.now() / 1000)
  const reviewCutoff = nowS - (opts.reviewDays ?? 90) * day
  const rejectedCutoff = nowS - (opts.rejectedDays ?? 14) * day

  // findings·transcripts 는 FK cascade 로 함께 지워진다.
  const rej = db
    .delete(rejectedCandidates)
    .where(sql`${rejectedCandidates.createdAt} < ${rejectedCutoff}`)
    .run()
  const rev = db.delete(reviews).where(sql`${reviews.startedAt} < ${reviewCutoff}`).run()
  return { reviews: rev.changes, rejected: rej.changes }
}
