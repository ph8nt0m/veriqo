import { and, desc, eq } from 'drizzle-orm'
import type { Db } from './db.js'
import { plans } from './schema.js'

/**
 * 구현 계획 저장 (ADR-0019).
 *
 * **버전을 덮지 않는다.** 리파인할 때마다 새 행이 생긴다 — 무엇을·언제·왜
 * 결정했는지가 감사 추적이고, 덮어쓰면 "예전엔 왜 저렇게 했지"에 답할 수 없다.
 */

export type PlanRow = typeof plans.$inferSelect

export type NewPlan = {
  repoId: string
  issueNumber: number
  markdown: string
  planJson: unknown
  createdBy?: string
  refineRequest?: string
}

/**
 * 새 버전을 저장한다.
 *
 * 버전 번호는 **우리가 센다.** 호출자가 넘기게 하면 경쟁 상태에서 같은
 * 번호가 두 번 쓰이고, 유니크 인덱스가 터진다.
 */
export function savePlan(db: Db, input: NewPlan): PlanRow {
  const version = (latestPlan(db, input.repoId, input.issueNumber)?.version ?? 0) + 1
  return db
    .insert(plans)
    .values({
      repoId: input.repoId,
      issueNumber: input.issueNumber,
      version,
      markdown: input.markdown,
      planJson: input.planJson,
      ...(input.createdBy !== undefined ? { createdBy: input.createdBy } : {}),
      ...(input.refineRequest !== undefined ? { refineRequest: input.refineRequest } : {}),
    })
    .returning()
    .get()
}

export function latestPlan(db: Db, repoId: string, issueNumber: number): PlanRow | undefined {
  return db
    .select()
    .from(plans)
    .where(and(eq(plans.repoId, repoId), eq(plans.issueNumber, issueNumber)))
    .orderBy(desc(plans.version))
    .limit(1)
    .get()
}

/** 모든 버전. **최신순** — 감사할 때는 최근 것부터 본다 */
export function planHistory(db: Db, repoId: string, issueNumber: number): PlanRow[] {
  return db
    .select()
    .from(plans)
    .where(and(eq(plans.repoId, repoId), eq(plans.issueNumber, issueNumber)))
    .orderBy(desc(plans.version))
    .all()
}
