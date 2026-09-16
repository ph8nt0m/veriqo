import {
  detectAddressed,
  detectionRate,
  detectMissed,
  type HumanComment,
  isLearnable,
  judgeAcceptance,
  type OurFinding,
  signalsFrom,
} from '@veriqo/learnings'
import { type Db, feedbackKinds, priorFindings, recordFeedback } from '@veriqo/store'

/**
 * 직전 리뷰의 지적이 이번 변경에서 어떻게 됐는지 기록한다 (ADR-0008).
 *
 * **판정하지 못한 것은 기록하지 않는다.** `pending` 을 남기면 나중에 실제로
 * 판정될 때 같은 지적을 두 번 세게 되고, 수락률이 조용히 부풀거나 꺼진다.
 */

export type AcceptanceInput = {
  repoId: string
  prNumber: number
  /** 방금 끝난 리뷰 */
  reviewId: number
  /** 이번 리뷰가 낸 지적의 지문 */
  current: readonly string[]
  /** 이번 리뷰가 본 파일 */
  reviewedFiles: readonly string[]
  onLog?: (line: string) => void
}

export type AcceptanceSummary = {
  accepted: number
  notAccepted: number
  pending: number
}

export type MissedRecordInput = {
  repoId: string
  comments: readonly HumanComment[]
  findings: readonly OurFinding[]
  selfLogin: string
  prAuthor?: string
  onLog?: (line: string) => void
}

/**
 * 사람이 짚었는데 우리가 못 잡은 것을 기록한다 (ADR-0008 §3).
 *
 * **집계 신호로만 쓴다.** 매칭이 휴리스틱이라 개별 룰을 자동 생성하는 근거로는
 * 쓰지 않는다 — 틀린 매칭 하나가 잘못된 룰을 만들면 그 룰이 다음 리뷰를 망친다.
 *
 * 같은 코멘트를 두 번 세지 않는다. 증분 리뷰가 돌 때마다 같은 사람 코멘트가
 * 다시 보이므로, 코멘트 id 를 키로 써서 멱등성을 얻는다.
 */
export function recordMissed(db: Db, input: MissedRecordInput): number {
  const r = detectMissed({
    comments: input.comments,
    findings: input.findings,
    selfLogin: input.selfLogin,
    ...(input.prAuthor !== undefined ? { prAuthor: input.prAuthor } : {}),
  })
  if (r.missed.length === 0) return 0

  const known = feedbackKinds(
    db,
    r.missed.map((m) => missedKey(m.commentId)),
  )
  let recorded = 0
  for (const m of r.missed) {
    const key = missedKey(m.commentId)
    if ((known.get(key) ?? []).includes('missed')) continue
    recordFeedback(db, {
      repoId: input.repoId,
      kind: 'missed',
      findingId: key,
      note: `${m.path}:${m.line} (@${m.author}) ${m.excerpt}`,
    })
    recorded += 1
  }

  if (recorded > 0) {
    const rate = detectionRate(r)
    input.onLog?.(
      rate.reportable
        ? `미탐지 ${recorded}건 — 사람이 짚은 곳 중 ${rate.percent}% 를 우리도 짚었다 (${rate.note})`
        : `미탐지 ${recorded}건 — ${rate.note}`,
    )
  }
  return recorded
}

/**
 * 미탐지 기록의 키.
 *
 * `feedback.findingId` 를 재사용하되 **접두어로 구분한다.** 이것은 우리
 * finding 의 id 가 아니라 사람 코멘트의 id 라서, 섞이면 존재하지 않는
 * finding 을 가리키는 행이 된다.
 */
export function missedKey(commentId: number): string {
  return `comment:${commentId}`
}

/**
 * 우리 로그인을 알 수 없을 때 쓰는 자리표시자.
 *
 * **빈 문자열을 쓰지 않는다.** 코멘트 작성자가 비어 있는 경우와 겹쳐서,
 * 우리 코멘트가 사람 지적으로 기록될 수 있다.
 */
export const NO_SELF_LOGIN = '\u0000unknown-self'

export function recordAcceptance(db: Db, input: AcceptanceInput): AcceptanceSummary {
  const summary: AcceptanceSummary = { accepted: 0, notAccepted: 0, pending: 0 }

  const prior = priorFindings(db, {
    repoId: input.repoId,
    prNumber: input.prNumber,
    beforeReviewId: input.reviewId,
  })
  // 첫 리뷰면 비교할 것이 없다. 지문이 빈 옛 데이터도 여기서 걸러진다.
  if (prior === undefined || prior.findings.length === 0) return summary

  const verdicts = detectAddressed({
    prior: prior.findings,
    current: input.current,
    reviewedFiles: input.reviewedFiles,
  })
  const kinds = feedbackKinds(
    db,
    verdicts.map((v) => v.findingId),
  )

  for (const v of verdicts) {
    const observed = kinds.get(v.findingId) ?? []

    // **판정할 수 없는 것을 "무시"로 접지 않는다.**
    //
    // `judgeAcceptance` 는 신호가 하나도 없으면 `ignored` 를 준다. 닫힌 PR
    // 에서는 그것이 맞다 — 아무 일도 안 일어났으면 무시다. 하지만 증분 리뷰가
    // 그 파일을 **보지도 않았다면** 무시가 아니라 아직 모르는 것이다. 다음
    // 커밋에서 고칠 수도 있는 지적을 리뷰마다 비수락으로 세면 수락률이 매
    // 커밋 내려간다.
    if (v.verified === undefined && observed.length === 0) {
      summary.pending += 1
      continue
    }

    const judged = judgeAcceptance(signalsFrom({ verified: v.verified, kinds: observed }))
    if (judged.verdict === 'pending' || !isLearnable(judged)) {
      summary.pending += 1
      continue
    }
    if (judged.verdict === 'accepted') {
      summary.accepted += 1
      recordFeedback(db, {
        repoId: input.repoId,
        // 어느 규칙이 판정했는지 그대로 남긴다 — 나중에 "왜 수락으로 셌나"를
        // 물을 수 있어야 한다.
        kind: acceptedKind(judged.rule),
        findingId: v.findingId,
        note: judged.why,
      })
      continue
    }
    summary.notAccepted += 1
    // 비수락 중 기록할 가치가 있는 것은 **우리가 이미 아는 행동**뿐이다.
    // `ignored` 는 행동이 아니라 행동의 부재라 매번 행을 만들면 테이블이
    // 지적 수만큼 커지면서 아무것도 알려 주지 않는다.
    if (judged.rule === 'dismiss_learning') {
      recordFeedback(db, {
        repoId: input.repoId,
        kind: 'dismissed',
        findingId: v.findingId,
        note: judged.why,
      })
    }
  }

  if (summary.accepted + summary.notAccepted > 0) {
    input.onLog?.(
      `수락 판정: 수락 ${summary.accepted}개, 비수락 ${summary.notAccepted}개` +
        (summary.pending > 0 ? `, 보류 ${summary.pending}개` : ''),
    )
  }
  return summary
}

/** 수락 규칙 → 저장 종류 */
function acceptedKind(
  rule: 'suggestion_applied' | 'ai_fix_verified' | 'manual_fix_verified' | 'reply_confirmed',
): 'accepted_suggestion' | 'accepted_ai_fix' | 'accepted_manual' | 'accepted_reply' {
  switch (rule) {
    case 'suggestion_applied':
      return 'accepted_suggestion'
    case 'ai_fix_verified':
      return 'accepted_ai_fix'
    case 'reply_confirmed':
      return 'accepted_reply'
    case 'manual_fix_verified':
      return 'accepted_manual'
  }
}
