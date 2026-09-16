import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import type { Db } from './db.js'
import { learnings } from './schema.js'

/**
 * learnings 저장 (ADR-0008).
 *
 * **판단은 여기 없다.** 적용 여부·스코프 해석·마스킹은 `@veriqo/learnings`
 * 가 하고, 이 파일은 읽고 쓰기만 한다.
 */

export type LearningRow = typeof learnings.$inferSelect

export type NewLearning = {
  repoId: string
  /** 이미 마스킹된 텍스트여야 한다 */
  text: string
  scope?: 'auto' | 'local' | 'global'
  source?: 'chat' | 'file' | 'csv' | 'auto'
  status?: 'pending' | 'approved' | 'rejected'
  createdBy?: string
  filePattern?: string
  sourcePrNumber?: number
  prScoped?: boolean
  evidenceCount?: number
}

export function addLearning(db: Db, input: NewLearning): LearningRow {
  return db
    .insert(learnings)
    .values({
      repoId: input.repoId,
      text: input.text,
      ...(input.scope !== undefined ? { scope: input.scope } : {}),
      ...(input.source !== undefined ? { source: input.source } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.createdBy !== undefined ? { createdBy: input.createdBy } : {}),
      ...(input.filePattern !== undefined ? { filePattern: input.filePattern } : {}),
      ...(input.sourcePrNumber !== undefined ? { sourcePrNumber: input.sourcePrNumber } : {}),
      ...(input.prScoped !== undefined ? { prScoped: input.prScoped } : {}),
      ...(input.evidenceCount !== undefined ? { evidenceCount: input.evidenceCount } : {}),
      // 승인 상태로 바로 넣으면 승인 시각도 지금이다.
      ...(input.status === 'approved' ? { approvedAt: Math.floor(Date.now() / 1000) } : {}),
    })
    .returning()
    .get()
}

export type ListFilter = {
  repoId?: string
  status?: 'pending' | 'approved' | 'rejected'
  createdBy?: string
  /** 파일 패턴 정확 일치. 대시보드 필터가 쓴다 */
  filePattern?: string
  limit?: number
}

/**
 * 목록. **기본 정렬은 마지막 사용 내림차순**이다 (ADR-0008 대시보드).
 *
 * 한 번도 안 쓴 것은 `NULL` 이라 뒤로 간다 — 그것이 맞다. "Never Used" 는
 * 별도 KPI 카드로 세지, 목록 맨 위에 둘 것은 아니다.
 */
export function listLearnings(db: Db, filter: ListFilter = {}): LearningRow[] {
  const where = [
    ...(filter.repoId !== undefined ? [eq(learnings.repoId, filter.repoId)] : []),
    ...(filter.status !== undefined ? [eq(learnings.status, filter.status)] : []),
    ...(filter.createdBy !== undefined ? [eq(learnings.createdBy, filter.createdBy)] : []),
    ...(filter.filePattern !== undefined ? [eq(learnings.filePattern, filter.filePattern)] : []),
  ]
  const q = db.select().from(learnings)
  const rows = (where.length > 0 ? q.where(and(...where)) : q)
    // `id` 로 한 번 더 자른다 — `last_used_at` 이 같은 행의 순서가 SQLite 에서
    // 보장되지 않는다.
    .orderBy(desc(learnings.lastUsedAt), desc(learnings.id))
    .limit(filter.limit ?? 200)
    .all()
  return rows
}

export function findLearning(db: Db, id: number): LearningRow | undefined {
  return db.select().from(learnings).where(eq(learnings.id, id)).get()
}

/**
 * 리뷰에 쓸 후보.
 *
 * 거부된 것만 뺀다 — `pending` 을 여기서 거르지 않는 이유는 `approval_delay`
 * 가 지나면 자동 승인이기 때문이다. **그 판단은 `isApplicable` 이 한다.**
 */
export function candidateLearnings(db: Db, repoId: string): LearningRow[] {
  return db
    .select()
    .from(learnings)
    .where(
      and(
        eq(learnings.repoId, repoId),
        or(eq(learnings.status, 'pending'), eq(learnings.status, 'approved')),
      ),
    )
    .orderBy(desc(learnings.id))
    .all()
}

export type LearningUpdate = {
  text?: string
  scope?: 'auto' | 'local' | 'global'
  filePattern?: string | null
  status?: 'pending' | 'approved' | 'rejected'
}

export function updateLearning(db: Db, id: number, input: LearningUpdate): LearningRow | undefined {
  const now = Math.floor(Date.now() / 1000)
  const set = {
    ...(input.text !== undefined ? { text: input.text } : {}),
    ...(input.scope !== undefined ? { scope: input.scope } : {}),
    ...(input.filePattern !== undefined ? { filePattern: input.filePattern } : {}),
    ...(input.status !== undefined ? { status: input.status } : {}),
    // 승인으로 바뀌는 순간만 시각을 찍는다. 다시 승인해도 최초 시각을 남긴다.
    ...(input.status === 'approved' ? { approvedAt: now } : {}),
    updatedAt: now,
  }
  return db.update(learnings).set(set).where(eq(learnings.id, id)).returning().get()
}

export function deleteLearning(db: Db, id: number): boolean {
  return db.delete(learnings).where(eq(learnings.id, id)).run().changes > 0
}

/**
 * 사용 기록.
 *
 * **리뷰에 실제로 들어갔을 때만 센다.** 후보로 뽑힌 것을 세면 KPI 의
 * "Never Used" 가 영영 0 이 되어 쓸모없는 learning 을 찾을 수 없다.
 */
export function recordUsage(db: Db, ids: readonly number[]): number {
  if (ids.length === 0) return 0
  return db
    .update(learnings)
    .set({
      usageCount: sql`${learnings.usageCount} + 1`,
      lastUsedAt: Math.floor(Date.now() / 1000),
    })
    .where(inArray(learnings.id, [...ids]))
    .run().changes
}

/**
 * 소스 PR 이 머지되면 리포 전역으로 승격한다 (ADR-0008).
 *
 * **머지 없이 닫히면 그대로 둔다** — 버려진 PR 의 규약을 전역으로 올리면
 * 채택되지 않은 결정이 규칙이 된다.
 */
export function promoteMergedPr(db: Db, repoId: string, prNumber: number): number {
  return db
    .update(learnings)
    .set({ prScoped: false, updatedAt: Math.floor(Date.now() / 1000) })
    .where(
      and(
        eq(learnings.repoId, repoId),
        eq(learnings.sourcePrNumber, prNumber),
        eq(learnings.prScoped, true),
      ),
    )
    .run().changes
}

export type LearningStats = {
  total: number
  /** 30일 내 사용 */
  active: number
  /** 한 번도 안 쓴 것 */
  neverUsed: number
  /** 이번 주에 만든 것 */
  createdThisWeek: number
}

/** 대시보드 KPI 카드 4개 (ADR-0008 · ADR-0020) */
export function learningStats(db: Db, repoId?: string, now = Date.now() / 1000): LearningStats {
  const rows =
    repoId === undefined
      ? db.select().from(learnings).all()
      : db.select().from(learnings).where(eq(learnings.repoId, repoId)).all()
  const day = 86_400
  return {
    total: rows.length,
    active: rows.filter((r) => r.lastUsedAt !== null && now - r.lastUsedAt <= 30 * day).length,
    neverUsed: rows.filter((r) => r.usageCount === 0).length,
    createdThisWeek: rows.filter((r) => now - r.createdAt <= 7 * day).length,
  }
}

/** 소스 PR 목록. 대시보드가 최근 20개를 보여 준다 (ADR-0008) */
export function sourcePrs(db: Db, repoId: string, limit = 20): number[] {
  const rows = db
    .select({ pr: learnings.sourcePrNumber })
    .from(learnings)
    .where(and(eq(learnings.repoId, repoId), sql`${learnings.sourcePrNumber} IS NOT NULL`))
    .orderBy(desc(learnings.sourcePrNumber))
    .all()
  const seen: number[] = []
  for (const r of rows) {
    if (r.pr === null || seen.includes(r.pr)) continue
    seen.push(r.pr)
    if (seen.length >= limit) break
  }
  return seen
}

/**
 * `knowledge_base.opt_out` — **즉시·불가역 삭제** (ADR-0008).
 *
 * 비활성화가 아니라 삭제다. 사용자가 끄겠다고 했는데 데이터가 남아 있으면
 * 끈 것이 아니다.
 */
export function purgeLearnings(db: Db, repoId?: string): number {
  const q = db.delete(learnings)
  return (repoId === undefined ? q : q.where(eq(learnings.repoId, repoId))).run().changes
}

/** 한 번도 안 쓴 learning. 정리 흐름이 쓴다 */
export function neverUsedLearnings(db: Db, repoId: string): LearningRow[] {
  return db
    .select()
    .from(learnings)
    .where(and(eq(learnings.repoId, repoId), isNull(learnings.lastUsedAt)))
    .orderBy(desc(learnings.id))
    .all()
}
