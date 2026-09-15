import { and, eq, inArray } from 'drizzle-orm'
import type { Db } from './db.js'
import { firedTriggers } from './schema.js'

/**
 * 체크박스 트리거의 멱등성 (ADR-0018 Part 4).
 *
 * **체크박스는 눌러도 체크된 채로 남는다.** 명령 코멘트와 달리 "한 번 읽고
 * 끝"이 아니므로, 돌린 것을 기억하지 않으면 폴링마다 같은 액션이 다시 돈다.
 *
 * 기억을 **영구히 두지도 않는다**. 미체크로 돌아온 트리거는 잊어야 사용자가
 * 다시 체크했을 때 새 요청으로 처리된다.
 */

export type FiredTrigger = {
  repoId: string
  prNumber: number
  commentId: number
  triggerKey: string
}

/** 돌렸다고 기록한다. 같은 키를 두 번 기록해도 안전하다 */
export function markFired(db: Db, input: FiredTrigger): void {
  db.insert(firedTriggers)
    .values({
      repoId: input.repoId,
      prNumber: input.prNumber,
      commentId: input.commentId,
      triggerKey: input.triggerKey,
    })
    .onConflictDoNothing()
    .run()
}

/** 이 PR 에서 이미 돌린 `commentId:triggerKey` 집합 */
export function firedKeys(db: Db, repoId: string, prNumber: number): Set<string> {
  const rows = db
    .select({ commentId: firedTriggers.commentId, triggerKey: firedTriggers.triggerKey })
    .from(firedTriggers)
    .where(and(eq(firedTriggers.repoId, repoId), eq(firedTriggers.prNumber, prNumber)))
    .all()
  return new Set(rows.map((r) => `${r.commentId}:${r.triggerKey}`))
}

/**
 * 미체크로 돌아온 트리거를 잊는다.
 *
 * **이것이 재실행을 가능하게 하는 유일한 경로다.** 지우지 않으면 두 번째
 * 체크가 조용히 무시되고, 사용자는 체크해 놓고 기다린다.
 */
export function forgetFired(db: Db, commentId: number, triggerKeys: readonly string[]): number {
  if (triggerKeys.length === 0) return 0
  const r = db
    .delete(firedTriggers)
    .where(
      and(
        eq(firedTriggers.commentId, commentId),
        inArray(firedTriggers.triggerKey, [...triggerKeys]),
      ),
    )
    .run()
  return r.changes
}

/** PR 이 닫히거나 기록을 지울 때 함께 지운다 */
export function forgetPrTriggers(db: Db, repoId: string, prNumber: number): number {
  const r = db
    .delete(firedTriggers)
    .where(and(eq(firedTriggers.repoId, repoId), eq(firedTriggers.prNumber, prNumber)))
    .run()
  return r.changes
}
