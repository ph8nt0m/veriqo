/**
 * 수락(acceptance) 판정 (ADR-0008 2차 개정).
 *
 * **"resolve 했다"를 수락으로 세면 학습이 오염된다.** 이 파일의 전부가 그
 * 한 문장이다. 스레드가 닫혔다는 것은 사람이 머지 블로커를 치웠다는 뜻이지
 * 우리 지적이 옳았다는 뜻이 아니다. 둘을 섞으면 틀린 지적이 "수락됨"으로
 * 기록되고, 그 신호로 만든 룰이 다음 리뷰를 망친다.
 *
 * 그래서 판정은 **provider 의 스레드 상태가 아니라 코드가 실제로 바뀌었는지**
 * 에 기댄다. 수락 4가지 중 셋은 **다음 증분 리뷰의 확인**을 함께 요구한다.
 */

/** 수락으로 세는 4가지 (ADR-0008) */
export const ACCEPTED_RULES = [
  'suggestion_applied',
  'ai_fix_verified',
  'manual_fix_verified',
  'reply_confirmed',
] as const
export type AcceptedRule = (typeof ACCEPTED_RULES)[number]

/** 수락으로 세지 않는 6가지 (ADR-0008) */
export const NOT_ACCEPTED_RULES = [
  'provider_resolved',
  'resolve_command',
  'partial_fix',
  'ignored',
  'partial_thread',
  'dismiss_learning',
] as const
export type NotAcceptedRule = (typeof NOT_ACCEPTED_RULES)[number]

export type AcceptanceSignals = {
  /** 원클릭 제안(suggestion 블록)을 적용했나 */
  suggestionApplied?: boolean
  /** Fix with AI · Autofix 가 커밋했나 */
  aiFixCommitted?: boolean
  /** 사용자가 직접 고쳐 푸시했나 */
  manuallyFixed?: boolean
  /** 리뷰 스레드 답글이 수정을 확인했나 */
  replyConfirmed?: boolean
  /**
   * **다음 증분 리뷰가 변경을 확인했나.**
   *
   * 수락 4가지 중 셋이 이것을 요구한다. `undefined` 는 "아직 증분 리뷰가
   * 돌지 않았다"는 뜻이고, `false` 와 다르다 — 전자는 보류, 후자는 확인
   * 실패다.
   */
  verifiedInNextReview?: boolean
  /** provider UI 에서 사람이 수동 resolve 했나 */
  providerResolved?: boolean
  /** `@veriqo resolve` 명령으로 닫혔나 */
  resolveCommand?: boolean
  /** 일부만 고쳤나 */
  partialFix?: boolean
  /** 다중 코멘트 스레드에서 일부 코멘트만 처리했나 */
  partialThread?: boolean
  /** 이 지적을 앞으로 안 보려고 learning 을 만들었나 */
  dismissLearning?: boolean
}

export type Acceptance =
  | { verdict: 'accepted'; rule: AcceptedRule; why: string }
  | { verdict: 'not_accepted'; rule: NotAcceptedRule; why: string }
  /** **아직 모른다.** 수락도 비수락도 아니다 */
  | { verdict: 'pending'; why: string }

/**
 * 신호에서 수락 여부를 판정한다.
 *
 * 세 값을 돌려주는 것이 핵심이다. `pending` 을 없애고 두 값으로 접으면 둘 중
 * 하나가 거짓이 된다 — 아직 확인 못 한 것을 `accepted` 로 세면 학습이
 * 부풀고, `not_accepted` 로 세면 실제로 고친 사람의 신호를 버린다.
 */
export function judgeAcceptance(s: AcceptanceSignals): Acceptance {
  // **부분 해결이 먼저다.** 일부만 고치고 답글로 "고쳤다"고 하면 답글 규칙에
  // 걸려 수락이 되는데, CodeRabbit 은 부분 해결을 수락으로 세지 않는다.
  if (s.partialFix === true) {
    return {
      verdict: 'not_accepted',
      rule: 'partial_fix',
      why: '일부만 고쳤다 — 부분 해결은 수락이 아니다',
    }
  }
  if (s.partialThread === true) {
    return {
      verdict: 'not_accepted',
      rule: 'partial_thread',
      why: '스레드의 코멘트 일부만 처리했다',
    }
  }

  // ① 원클릭 제안 적용 + 다음 증분 리뷰 확인
  if (s.suggestionApplied === true) {
    return verified(
      s,
      'suggestion_applied',
      '제안을 적용했고 다음 리뷰가 확인했다',
      '제안을 적용했다',
    )
  }
  // ② Fix with AI 커밋 + 검증
  if (s.aiFixCommitted === true) {
    return verified(
      s,
      'ai_fix_verified',
      'AI 수정이 커밋됐고 다음 리뷰가 확인했다',
      'AI 수정이 커밋됐다',
    )
  }
  // ③ 직접 수정·푸시 + 다음 증분 리뷰에서 addressed
  if (s.manuallyFixed === true) {
    return verified(s, 'manual_fix_verified', '직접 고쳤고 다음 리뷰가 확인했다', '직접 고쳤다')
  }
  // ④ 리뷰 스레드 답글로 수정 확인.
  //    **이것만 증분 리뷰 확인을 요구하지 않는다** — 사람이 스레드에서
  //    명시적으로 확인한 것이 근거이기 때문이다 (ADR-0008 수락 ④).
  if (s.replyConfirmed === true) {
    return {
      verdict: 'accepted',
      rule: 'reply_confirmed',
      why: '스레드 답글이 수정을 확인했다',
    }
  }

  // 여기부터는 수락 신호가 없다. **비수락 이유를 고른다.**
  //
  // 순서는 "무엇이 일어났는지 가장 구체적으로 말해 주는가"다. dismiss 용
  // learning 이 가장 구체적이고, 아무 일도 없었던 것이 가장 덜 구체적이다.
  if (s.dismissLearning === true) {
    return {
      verdict: 'not_accepted',
      rule: 'dismiss_learning',
      // 코드가 바뀌거나 사용자가 확인하지 않는 한 플래그를 뒤집지 않는다.
      why: '앞으로 안 보려고 learning 을 만들었다 — 지적이 옳았다는 근거가 아니다',
    }
  }
  if (s.resolveCommand === true) {
    return {
      verdict: 'not_accepted',
      rule: 'resolve_command',
      why: '`resolve` 명령은 머지 블로커만 치운다 — 수락이 아니다',
    }
  }
  if (s.providerResolved === true) {
    return {
      verdict: 'not_accepted',
      rule: 'provider_resolved',
      why: 'provider 에서 수동 resolve 했다 — 코드가 바뀌었다는 근거가 아니다',
    }
  }

  // 아무 신호도 없다. **적극 거부와 미조치를 구분하지 않는다** (ADR-0008).
  // 구분하려면 "왜 안 고쳤나"를 알아야 하는데 그것을 추측하면 틀린다.
  return {
    verdict: 'not_accepted',
    rule: 'ignored',
    why: '조치가 없었다 — 거부인지 미조치인지는 구분하지 않는다',
  }
}

/**
 * 증분 리뷰 확인이 필요한 수락 3종의 공통부.
 *
 * `undefined`(아직 안 돌았다)와 `false`(확인 실패)를 다르게 다룬다. 전자는
 * `pending` 이고, 후자는 **수락이 아니다** — 고쳤다고 했는데 코드에 반영되지
 * 않은 상태를 수락으로 세면 안 된다.
 */
function verified(
  s: AcceptanceSignals,
  rule: AcceptedRule,
  yes: string,
  claimed: string,
): Acceptance {
  if (s.verifiedInNextReview === true) return { verdict: 'accepted', rule, why: yes }
  if (s.verifiedInNextReview === false) {
    return {
      verdict: 'not_accepted',
      rule: 'ignored',
      why: `${claimed}고 했지만 다음 리뷰에서 변경을 확인하지 못했다`,
    }
  }
  return { verdict: 'pending', why: `${claimed} — 다음 증분 리뷰의 확인을 기다린다` }
}

/** 학습 신호로 쓸 수 있는 판정인가. `pending` 은 아직 쓰지 않는다 */
export function isLearnable(a: Acceptance): boolean {
  return a.verdict !== 'pending'
}
