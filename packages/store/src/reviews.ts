import { and, desc, eq, inArray, isNotNull, isNull, notExists, sql } from 'drizzle-orm'
import type { Db } from './db.js'
import {
  checkVerdicts,
  dimensionResults,
  dismissals,
  findings,
  rejectedCandidates,
  reviews,
} from './schema.js'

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
  /** head 커밋 시각(epoch 초). 푸시부터 게시까지를 재는 기준점 */
  headPushedAt?: number
  /** 감시 루프가 리뷰 대상으로 판단한 시각(epoch 초). 우리 대기만 재는 기준점 */
  queuedAt?: number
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
      ...(input.headPushedAt !== undefined ? { headPushedAt: input.headPushedAt } : {}),
      ...(input.queuedAt !== undefined ? { queuedAt: input.queuedAt } : {}),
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

/**
 * 이 PR 을 **마지막으로 성공적으로 리뷰한** 런.
 *
 * 증분 리뷰의 출발점이다. 푸시할 때마다 PR 전체를 처음부터 다시 보면 커밋
 * 하나를 더할 때마다 전체 비용이 다시 나간다 — 실측으로 같은 PR 재리뷰가
 * 하루 지출의 절반이었다 (`acme-auth-api#63` 한 건이 3회 $44).
 *
 * **`success` 만 본다.** 실패한 런은 무엇을 봤는지 보장할 수 없으므로 그것을
 * 기준으로 "그 이후만 보면 된다"고 말할 수 없다.
 */
export function findLastReviewed(
  db: Db,
  repoId: string,
  prNumber: number,
): { id: number; headSha: string; baseSha?: string } | undefined {
  const row = db
    .select()
    .from(reviews)
    .where(
      and(
        eq(reviews.repoId, repoId),
        eq(reviews.prNumber, prNumber),
        eq(reviews.status, 'success'),
      ),
    )
    .orderBy(desc(reviews.id))
    .get()
  if (row?.headSha === null || row?.headSha === undefined) return undefined
  return {
    id: row.id,
    headSha: row.headSha,
    ...(row.baseSha !== null ? { baseSha: row.baseSha } : {}),
  }
}

export type FinishInput = {
  status: Exclude<ReviewStatus, 'running'>
  statusDetail?: string
  costUsdMicros?: number
  inputTokens?: number
  outputTokens?: number
  cacheReadTokens?: number
  durationMs?: number
  /** 실제로 돌아간 정적분석 도구 수. readiness confidence 의 근거다 */
  toolsRan?: number
  /** 게이트가 보류한 수 */
  heldCount?: number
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
      ...(input.toolsRan !== undefined ? { toolsRan: input.toolsRan } : {}),
      ...(input.heldCount !== undefined ? { heldCount: input.heldCount } : {}),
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

/**
 * 한 트리거의 `running` 행을 **나이와 상관없이** 취소로 바꾼다.
 *
 * 데몬이 시작할 때 쓴다. 데몬은 하나만 돌고 `watch` 리뷰는 데몬 안에서만
 * 돌므로, 시작 시점에 `running` 인 `watch` 행은 **이전 프로세스가 남긴 것**이다.
 * 나이로 기다리면(`cancelStaleRunning`) 그 PR 의 재리뷰가 몇 시간 막힌다.
 */
export function cancelRunningByTrigger(db: Db, trigger: TriggerKind, detail: string): number {
  const res = db
    .update(reviews)
    .set({
      status: 'cancelled',
      statusDetail: detail,
      finishedAt: Math.floor(Date.now() / 1000),
    })
    .where(and(eq(reviews.status, 'running'), eq(reviews.trigger, trigger)))
    .run()
  return res.changes
}

/** 끝난 차원의 출력을 남긴다. 같은 리뷰를 다시 돌릴 때 그 차원을 건너뛴다 */
export function saveDimensionResult(
  db: Db,
  reviewKey: string,
  dimension: string,
  output: unknown,
): void {
  db.insert(dimensionResults)
    .values({ reviewKey, dimension, output })
    .onConflictDoUpdate({
      target: [dimensionResults.reviewKey, dimensionResults.dimension],
      set: { output, createdAt: Math.floor(Date.now() / 1000) },
    })
    .run()
}

/** 남겨 둔 차원 출력. 없으면 undefined */
export function loadDimensionResult(
  db: Db,
  reviewKey: string,
  dimension: string,
): unknown | undefined {
  const row = db
    .select({ output: dimensionResults.output })
    .from(dimensionResults)
    .where(
      and(eq(dimensionResults.reviewKey, reviewKey), eq(dimensionResults.dimension, dimension)),
    )
    .get()
  return row?.output
}

/** 저장해 둔 체크 판정 하나. 없으면 undefined */
export function loadCheckVerdict(db: Db, cacheKey: string): unknown | undefined {
  return db
    .select({ verdict: checkVerdicts.verdict })
    .from(checkVerdicts)
    .where(eq(checkVerdicts.cacheKey, cacheKey))
    .get()?.verdict
}

/** 판정을 남긴다. 한 달 넘은 것은 이때 지운다 — 입력이 바뀌면 다시 쓰이지 않는다 */
export function saveCheckVerdict(db: Db, cacheKey: string, verdict: unknown): void {
  const at = Math.floor(Date.now() / 1000)
  db.insert(checkVerdicts)
    .values({ cacheKey, verdict, createdAt: at })
    .onConflictDoUpdate({ target: checkVerdicts.cacheKey, set: { verdict, createdAt: at } })
    .run()
  db.delete(checkVerdicts)
    .where(sql`${checkVerdicts.createdAt} < ${at - 30 * 86_400}`)
    .run()
}

/** 그 리뷰의 차원 출력을 지운다. 성공했거나 `--force` 일 때 */
export function clearDimensionResults(db: Db, reviewKey: string): number {
  return db.delete(dimensionResults).where(eq(dimensionResults.reviewKey, reviewKey)).run().changes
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

export type NewFinding = Omit<FindingRow, 'createdAt' | 'schemaVersion' | 'heldReason'> & {
  schemaVersion?: number
  /**
   * 게이트 보류 사유. **없으면 게시된 것**이다.
   *
   * 선택 필드로 두는 이유: 이 컬럼이 생기기 전에 쓰인 호출자가 전부
   * `heldReason: null` 을 적어야 하면, 새 필드를 더할 때마다 같은 일이 반복된다.
   */
  heldReason?: string | null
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

/**
 * 게시된 finding.
 *
 * **보류는 빼고 돌려준다.** 보류도 같은 테이블에 저장하지만(`held_reason`),
 * 기존 호출자가 갑자기 보류를 게시된 것으로 보면 인라인 코멘트가 확신 60%
 * 짜리까지 달린다 — 게이트를 둔 이유가 사라진다.
 */
export function activeFindings(db: Db, reviewId: number): FindingRow[] {
  const dismissed = db
    .select({ id: dismissals.findingId })
    .from(dismissals)
    .all()
    .map((r) => r.id)
  const all = db
    .select()
    .from(findings)
    .where(and(eq(findings.reviewId, reviewId), isNull(findings.heldReason)))
    .all()
  if (dismissed.length === 0) return all
  const set = new Set(dismissed)
  return all.filter((f) => !set.has(f.id))
}

/**
 * 게이트가 보류한 finding.
 *
 * 따로 묻게 한 이유: 대부분의 호출자는 게시된 것만 원한다. 한 함수가 둘 다
 * 돌려주면 필터를 잊은 곳이 생기고, 그것이 조용히 게이트를 무력화한다.
 */
export function heldFindings(db: Db, reviewId: number): FindingRow[] {
  return db
    .select()
    .from(findings)
    .where(and(eq(findings.reviewId, reviewId), isNotNull(findings.heldReason)))
    .all()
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

/**
 * 리포의 최근 리뷰. **최신이 먼저다.**
 *
 * `startedAt` 은 초 단위이므로 훅과 CLI 가 같은 초에 들어오면 동순위가 된다.
 * 그때 SQLite 의 반환 순서는 보장되지 않는다 — 실측으로 6개 런이 **오래된
 * 것부터** 나오는 것을 확인했다. 대시보드가 `[0]` 을 "가장 최근"으로 고르므로
 * id 로 타이를 깨야 한다.
 */
export function recentReviews(db: Db, repoId: string, limit = 20): ReviewRow[] {
  return db
    .select()
    .from(reviews)
    .where(eq(reviews.repoId, repoId))
    .orderBy(desc(reviews.startedAt), desc(reviews.id))
    .limit(limit)
    .all()
}

/**
 * 리뷰별 finding 개수를 severity 로 쪼개 센다. 목록 화면이 쓴다.
 *
 * 행마다 `activeFindings` 를 부르면 목록 한 번에 쿼리가 50번 난다. 그것보다
 * **목록에 severity 분포가 보이는 것**이 중요하다 — 개수만 보이면 리뷰 하나를
 * 열어 봐야 급한지 알 수 있다.
 */
export type ReviewFindingCount = { reviewId: number; severity: string; count: number }

export function findingCounts(db: Db, reviewIds: readonly number[]): ReviewFindingCount[] {
  if (reviewIds.length === 0) return []
  return db
    .select({
      reviewId: findings.reviewId,
      severity: findings.severity,
      count: sql<number>`count(*)`,
    })
    .from(findings)
    .where(
      and(
        inArray(findings.reviewId, [...reviewIds]),
        // 무시한 finding 은 세지 않는다 — `activeFindings` 와 같은 규칙이다.
        notExists(
          db.select({ x: sql`1` }).from(dismissals).where(eq(dismissals.findingId, findings.id)),
        ),
      ),
    )
    .groupBy(findings.reviewId, findings.severity)
    .all()
}

/**
 * 리포별 요약. 대시보드의 리포 선택기가 쓴다.
 *
 * **마지막 런의 상태를 함께 준다.** 목록에서 `success` 아닌 런을 구분하지 못하면
 * 사용자가 조용한 리포를 "문제 없음"으로 읽는다 (ADR-0020).
 */
export type RepoSummary = {
  repoId: string
  reviews: number
  lastStartedAt: number
  lastStatus: ReviewStatus
}

export function repoSummaries(db: Db): RepoSummary[] {
  const grouped = db
    .select({
      repoId: reviews.repoId,
      n: sql<number>`count(*)`,
      last: sql<number>`max(${reviews.startedAt})`,
    })
    .from(reviews)
    .groupBy(reviews.repoId)
    .all()

  const out: RepoSummary[] = []
  for (const g of grouped) {
    // 그룹이 있으면 행도 있다. 없으면 경합이므로 조용히 건너뛴다.
    const last = recentReviews(db, g.repoId, 1)[0]
    if (last === undefined) continue
    out.push({
      repoId: g.repoId,
      reviews: g.n,
      lastStartedAt: g.last,
      lastStatus: last.status,
    })
  }
  return out.sort((a, b) => b.lastStartedAt - a.lastStartedAt)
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
