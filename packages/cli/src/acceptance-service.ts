import { detectAddressed, isLearnable, judgeAcceptance, signalsFrom } from '@veriqo/learnings'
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
