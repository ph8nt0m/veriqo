import { desc, eq } from 'drizzle-orm'
import type { Db } from './db.js'
import { changeStacks } from './schema.js'

/**
 * Change Stack 저장 (ADR-0020).
 *
 * **스냅샷 단위로 한 번만 만든다.** 같은 `patchId` 로 다시 리뷰해도 기존
 * 레이어를 그대로 쓴다 — 모델 생성물이라 재생성하면 제목과 순서가 달라지고,
 * 그러면 사용자가 저장한 링크와 코멘트 앵커가 전부 깨진다.
 */

export type StackRow = typeof changeStacks.$inferSelect

export type NewStack = {
  snapshotId: string
  repoId: string
  reviewId?: number
  origin: 'generated' | 'repaired' | 'synthetic' | 'deferred'
  layers: unknown[]
  notes: string[]
}

/**
 * 저장한다.
 *
 * **`synthetic` 이 기존 것을 덮지 않는다.** 한 번 제대로 생성된 스택이
 * 있는데 다음 실행이 실패해 합성으로 떨어지면, 덮어쓰는 순간 좋은 데이터를
 * 잃고 사용자 화면이 "불완전"으로 바뀐다.
 */
export function saveStack(db: Db, input: NewStack): { saved: boolean; reason?: string } {
  const existing = findStack(db, input.snapshotId)
  if (existing !== undefined) {
    // 아직 만들지 않은 것은 있는 것을 덮지 않는다.
    if (input.origin === 'deferred') {
      return { saved: false, reason: '이 스냅샷의 스택이 이미 있다' }
    }
    if (
      input.origin === 'synthetic' &&
      existing.origin !== 'synthetic' &&
      existing.origin !== 'deferred'
    ) {
      return { saved: false, reason: '이미 정상 생성된 스택이 있어 합성으로 덮지 않았다' }
    }
    if (existing.origin !== 'synthetic' && existing.origin !== 'deferred') {
      return { saved: false, reason: '이 스냅샷의 스택이 이미 있다 — 레이어를 고정한다' }
    }
  }

  db.insert(changeStacks)
    .values({
      snapshotId: input.snapshotId,
      repoId: input.repoId,
      origin: input.origin,
      layers: input.layers,
      notes: input.notes,
      ...(input.reviewId !== undefined ? { reviewId: input.reviewId } : {}),
    })
    .onConflictDoUpdate({
      target: changeStacks.snapshotId,
      set: { origin: input.origin, layers: input.layers, notes: input.notes },
    })
    .run()
  return { saved: true }
}

export function findStack(db: Db, snapshotId: string): StackRow | undefined {
  return db.select().from(changeStacks).where(eq(changeStacks.snapshotId, snapshotId)).get()
}

/**
 * 최근 스냅샷. 셀렉터가 쓴다.
 *
 * **최대 25개** (ADR-0020). 그 이상은 나열하지도 해석하지도 않는다 —
 * 오래된 스냅샷은 앵커가 이미 옮겨졌을 가능성이 높다.
 */
export const MAX_SNAPSHOTS = 25

export function recentStacks(db: Db, repoId: string, limit = MAX_SNAPSHOTS): StackRow[] {
  return db
    .select()
    .from(changeStacks)
    .where(eq(changeStacks.repoId, repoId))
    .orderBy(desc(changeStacks.createdAt), desc(changeStacks.snapshotId))
    .limit(Math.min(limit, MAX_SNAPSHOTS))
    .all()
}

export function deleteStack(db: Db, snapshotId: string): boolean {
  return db.delete(changeStacks).where(eq(changeStacks.snapshotId, snapshotId)).run().changes > 0
}
