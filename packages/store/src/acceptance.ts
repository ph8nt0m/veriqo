import { and, desc, eq, gte, inArray, ne } from 'drizzle-orm'
import type { Db } from './db.js'
import { dismissals, feedback, findings, reviews } from './schema.js'

/**
 * 수락 판정에 필요한 저장 (ADR-0008).
 *
 * **판단은 여기 없다** — `@veriqo/learnings` 의 `judgeAcceptance` 가 한다.
 * 이 파일은 그것이 필요로 하는 두 가지를 준다: 이전 리뷰의 지적과, 사용자가
 * 한 행동의 기록.
 */

export type FeedbackKind =
  | 'accepted_suggestion'
  | 'accepted_ai_fix'
  | 'accepted_manual'
  | 'accepted_reply'
  | 'dismissed'
  | 'resolved_command'
  | 'missed'

export function recordFeedback(
  db: Db,
  input: { repoId: string; kind: FeedbackKind; findingId?: string; note?: string },
): void {
  db.insert(feedback)
    .values({
      repoId: input.repoId,
      kind: input.kind,
      ...(input.findingId !== undefined ? { findingId: input.findingId } : {}),
      ...(input.note !== undefined ? { note: input.note } : {}),
    })
    .run()
}

/** 이 지적들에 대해 기록된 행동. `judgeAcceptance` 의 입력이 된다 */
export function feedbackKinds(db: Db, findingIds: readonly string[]): Map<string, string[]> {
  const out = new Map<string, string[]>()
  if (findingIds.length === 0) return out
  const rows = db
    .select({ findingId: feedback.findingId, kind: feedback.kind })
    .from(feedback)
    .where(inArray(feedback.findingId, [...findingIds]))
    .all()
  for (const r of rows) {
    if (r.findingId === null) continue
    const list = out.get(r.findingId) ?? []
    list.push(r.kind)
    out.set(r.findingId, list)
  }
  return out
}

export type PriorFindingRow = { findingId: string; fingerprint: string; file: string }

/**
 * 같은 PR 의 **직전** 성공 리뷰가 낸 지적.
 *
 * 지문이 빈 행은 뺀다 — 마이그레이션 8 이전 데이터이고, 역산할 수 없다.
 * 넣으면 전부 같은 지문(`''`)으로 묶여 잘못된 판정이 나온다.
 */
export function priorFindings(
  db: Db,
  input: { repoId: string; prNumber: number; beforeReviewId: number },
): { reviewId: number; findings: PriorFindingRow[] } | undefined {
  const prev = db
    .select({ id: reviews.id })
    .from(reviews)
    .where(
      and(
        eq(reviews.repoId, input.repoId),
        eq(reviews.prNumber, input.prNumber),
        eq(reviews.status, 'success'),
        ne(reviews.id, input.beforeReviewId),
      ),
    )
    .orderBy(desc(reviews.id))
    .limit(1)
    .get()
  if (prev === undefined || prev.id >= input.beforeReviewId) return undefined

  const rows = db
    .select({
      findingId: findings.id,
      fingerprint: findings.fingerprint,
      file: findings.file,
    })
    .from(findings)
    .where(eq(findings.reviewId, prev.id))
    .all()

  return { reviewId: prev.id, findings: rows.filter((r) => r.fingerprint !== '') }
}

export type DismissalRow = { category: string; at: number }

/**
 * 무시된 finding 의 카테고리와 시각 (ADR-0008 §5 시간 감쇠).
 *
 * `dismissals` 와 `findings` 를 조인한다 — 무시 기록에는 카테고리가 없고,
 * 어느 종류의 지적이 반복 무시되는지가 감쇠의 입력이다.
 */
export function dismissalHistory(db: Db, repoId: string, since: number): DismissalRow[] {
  return db
    .select({ category: findings.category, at: dismissals.createdAt })
    .from(dismissals)
    .innerJoin(findings, eq(dismissals.findingId, findings.id))
    .where(and(eq(dismissals.repoId, repoId), gte(dismissals.createdAt, since)))
    .all()
}

export type AcceptanceCounts = {
  accepted: number
  notAccepted: number
  /** 사람이 지적했으나 우리가 놓친 것 (ADR-0008 미탐지 학습) */
  missed: number
}

/**
 * 수락률 집계.
 *
 * **비율을 여기서 계산하지 않는다.** 분모가 작을 때 퍼센트를 보여 주면
 * n=3 에서 "수락률 33%" 같은 숫자가 나오고, 그것은 정보가 아니라 잡음이다 —
 * 표시할지는 호출자가 개수를 보고 정한다.
 */
export function acceptanceCounts(db: Db, repoId: string): AcceptanceCounts {
  const rows = db
    .select({ kind: feedback.kind })
    .from(feedback)
    .where(eq(feedback.repoId, repoId))
    .all()
  return {
    accepted: rows.filter((r) => r.kind.startsWith('accepted_')).length,
    notAccepted: rows.filter((r) => r.kind === 'dismissed' || r.kind === 'resolved_command').length,
    missed: rows.filter((r) => r.kind === 'missed').length,
  }
}
