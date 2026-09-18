import { and, eq, inArray, sql } from 'drizzle-orm'
import type { Db } from './db.js'
import { processedComments, prState } from './schema.js'

/**
 * `@veriqo` 명령 표면의 저장 계층 (ADR-0016).
 *
 * 두 가지를 기억한다:
 * - **처리한 코멘트** — 같은 명령을 두 번 돌리지 않는다. 폴링이 60초마다
 *   같은 코멘트를 다시 보기 때문에 이것이 없으면 리뷰가 무한히 돈다.
 * - **PR 별 자동 리뷰 상태** — `pause`/`ignore`. `ignore` 는 지운 뒤 **다음
 *   커밋부터** 재개하므로 마지막으로 본 head 도 함께 둔다.
 */

export type CommentKind = 'review' | 'issue'

export type ProcessedComment = {
  commentId: number
  kind: CommentKind
  repoId: string
  prNumber: number
  command?: string
  acted?: boolean
}

/**
 * 이 코멘트를 처리했다고 기록한다.
 *
 * **이미 있으면 덮어쓰지 않는다.** 첫 처리 기록이 정본이다 — 재시도가 `acted`
 * 를 뒤집으면 "무엇을 했나"가 흐려진다.
 */
export function markProcessed(db: Db, input: ProcessedComment): void {
  db.insert(processedComments)
    .values({
      commentId: input.commentId,
      kind: input.kind,
      repoId: input.repoId,
      prNumber: input.prNumber,
      acted: input.acted === true,
      ...(input.command !== undefined ? { command: input.command } : {}),
    })
    .onConflictDoNothing()
    .run()
}

/**
 * 이 PR 에서 이미 처리한 코멘트 id.
 *
 * **종류별로 나눠 돌려준다.** issue comment 와 review comment 는 id 공간이
 * 다르므로 한 집합에 섞으면 처리하지 않은 명령을 처리한 것으로 본다.
 */
export function processedIds(
  db: Db,
  repoId: string,
  prNumber: number,
): Record<CommentKind, Set<number>> {
  const rows = db
    .select({ commentId: processedComments.commentId, kind: processedComments.kind })
    .from(processedComments)
    .where(and(eq(processedComments.repoId, repoId), eq(processedComments.prNumber, prNumber)))
    .all()
  const out: Record<CommentKind, Set<number>> = { review: new Set(), issue: new Set() }
  for (const r of rows) out[r.kind].add(r.commentId)
  return out
}

/** 특정 코멘트를 처리했나 */
export function isProcessed(db: Db, kind: CommentKind, commentId: number): boolean {
  return (
    db
      .select({ x: sql`1` })
      .from(processedComments)
      .where(and(eq(processedComments.kind, kind), eq(processedComments.commentId, commentId)))
      .get() !== undefined
  )
}

export type PrStateRow = typeof prState.$inferSelect

export function getPrState(db: Db, repoId: string, prNumber: number): PrStateRow | undefined {
  return db
    .select()
    .from(prState)
    .where(and(eq(prState.repoId, repoId), eq(prState.prNumber, prNumber)))
    .get()
}

export type PrStatePatch = {
  paused?: boolean
  ignored?: boolean
  /** `ignore` 를 마지막으로 본 시점의 head */
  ignoreHeadSha?: string
  /** 실패한 pre-merge 체크를 무시했나 */
  checksIgnored?: boolean
  checksIgnoredBy?: string
  /** 건너뛸 post-merge 액션 이름 */
  skippedActions?: string[]
  /** 액션을 전부 건너뛰나 */
  skipAllActions?: boolean
  /** 감시가 끝까지 처리한 head */
  watchedHeadSha?: string
}

/**
 * PR 상태를 갱신한다. 주지 않은 필드는 건드리지 않는다.
 *
 * 부분 갱신인 이유: `pause` 명령과 설명의 `ignore` 감지가 **서로 다른 경로**로
 * 들어온다. 한쪽이 전체를 덮으면 다른 쪽 상태가 조용히 사라진다.
 */
export function setPrState(
  db: Db,
  repoId: string,
  prNumber: number,
  patch: PrStatePatch,
): PrStateRow {
  const now = Math.floor(Date.now() / 1000)
  const set = {
    ...(patch.paused !== undefined ? { paused: patch.paused } : {}),
    ...(patch.ignored !== undefined ? { ignored: patch.ignored } : {}),
    ...(patch.ignoreHeadSha !== undefined ? { ignoreHeadSha: patch.ignoreHeadSha } : {}),
    ...(patch.checksIgnored !== undefined ? { checksIgnored: patch.checksIgnored } : {}),
    ...(patch.checksIgnoredBy !== undefined ? { checksIgnoredBy: patch.checksIgnoredBy } : {}),
    ...(patch.skippedActions !== undefined ? { skippedActions: patch.skippedActions } : {}),
    ...(patch.skipAllActions !== undefined ? { skipAllActions: patch.skipAllActions } : {}),
    ...(patch.watchedHeadSha !== undefined ? { watchedHeadSha: patch.watchedHeadSha } : {}),
    updatedAt: now,
  }
  return db
    .insert(prState)
    .values({
      repoId,
      prNumber,
      paused: patch.paused ?? false,
      ignored: patch.ignored ?? false,
      checksIgnored: patch.checksIgnored ?? false,
      skipAllActions: patch.skipAllActions ?? false,
      ...(patch.ignoreHeadSha !== undefined ? { ignoreHeadSha: patch.ignoreHeadSha } : {}),
      ...(patch.checksIgnoredBy !== undefined ? { checksIgnoredBy: patch.checksIgnoredBy } : {}),
      ...(patch.skippedActions !== undefined ? { skippedActions: patch.skippedActions } : {}),
      ...(patch.watchedHeadSha !== undefined ? { watchedHeadSha: patch.watchedHeadSha } : {}),
      updatedAt: now,
    })
    .onConflictDoUpdate({ target: [prState.repoId, prState.prNumber], set })
    .returning()
    .get()
}

/**
 * 닫힌 PR 의 기록을 지운다.
 *
 * 코멘트 기록은 PR 당 수십 개까지 쌓인다. 보존 정책(ADR-0011)이 리뷰를 지울 때
 * 함께 정리한다 — FK 가 없으므로 명시적으로 불러야 한다.
 */
export function forgetPrs(db: Db, repoId: string, prNumbers: readonly number[]): number {
  if (prNumbers.length === 0) return 0
  const nums = [...prNumbers]
  const a = db
    .delete(processedComments)
    .where(and(eq(processedComments.repoId, repoId), inArray(processedComments.prNumber, nums)))
    .run()
  db.delete(prState)
    .where(and(eq(prState.repoId, repoId), inArray(prState.prNumber, nums)))
    .run()
  return a.changes
}
