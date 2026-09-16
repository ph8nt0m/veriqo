import { eq, inArray } from 'drizzle-orm'
import type { Db } from './db.js'
import { readFindings } from './schema.js'

/**
 * 읽은 finding 추적 (ADR-0020 티어 C).
 *
 * **무시와 섞지 않는다.** 무시는 "이건 문제가 아니다"라는 판단이고 읽음은
 * "이건 봤다"는 사실이다. 섞으면 다 읽은 리뷰가 지적 없는 리뷰처럼 보이고,
 * 학습 신호도 오염된다 (ADR-0008 — 무시는 비수락 신호다).
 */

export function markRead(db: Db, repoId: string, findingIds: readonly string[]): number {
  if (findingIds.length === 0) return 0
  let n = 0
  for (const id of findingIds) {
    const r = db.insert(readFindings).values({ findingId: id, repoId }).onConflictDoNothing().run()
    n += r.changes
  }
  return n
}

export function markUnread(db: Db, findingIds: readonly string[]): number {
  if (findingIds.length === 0) return 0
  return db
    .delete(readFindings)
    .where(inArray(readFindings.findingId, [...findingIds]))
    .run().changes
}

/** 이 리포에서 읽은 finding id */
export function readIds(db: Db, repoId: string): Set<string> {
  return new Set(
    db
      .select({ id: readFindings.findingId })
      .from(readFindings)
      .where(eq(readFindings.repoId, repoId))
      .all()
      .map((r) => r.id),
  )
}
