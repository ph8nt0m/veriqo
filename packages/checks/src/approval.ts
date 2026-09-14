import { blockingChecks } from './render.js'
import type { CheckResult } from './types.js'

/**
 * Request Changes Workflow (ADR-0017 Part 2).
 *
 * **승인은 기본값이 아니다.** 요건을 전부 충족했을 때만 제출하고, 하나라도
 * 모자라면 **왜 보류했는지** 남긴다 — "왜 승인이 안 됐나"에 답할 수 없으면
 * 사용자는 워크플로를 끈다.
 *
 * 마지막 관문은 **HEAD 불변 재확인**이다. 요건을 평가하는 동안 새 커밋이
 * 들어오면 우리가 승인하는 것은 보지 않은 코드다.
 */

export type ApprovalInput = {
  /** 현재 PR HEAD */
  headSha: string
  /** 리뷰를 완료한 커밋들 */
  reviewedShas: readonly string[]
  /** 마지막 리뷰의 결과 */
  lastRunStatus: 'success' | 'running' | 'error' | 'rate_limited' | 'cancelled' | 'skipped' | 'none'
  /** 해결되지 않은 필수 스레드 수 */
  unresolvedThreads: number
  checks: readonly CheckResult[]
  /**
   * 경로 필터로 **모든** 변경 파일이 제외됐나.
   *
   * 그때는 리뷰 내용을 스킵하되 나머지 요건은 평가하고 승인할 수 있다 —
   * 리뷰할 것이 없는 PR 을 영원히 보류하면 워크플로가 막힌다.
   */
  allFilesExcluded?: boolean
  /**
   * `@veriqo approve` 로 온 명시적 오버라이드.
   * 리뷰 완료·체크 통과 요건을 우회하지만 **HEAD 불변은 여전히 확인한다**.
   */
  override?: boolean
}

export type ApprovalDecision =
  | { approve: true; reason: string }
  | { approve: false; reason: string; hold: HoldReason }

/** 보류 사유. 각각이 서로 다른 조치를 요구한다 */
export type HoldReason =
  | 'no_review'
  | 'review_in_progress'
  | 'review_failed'
  | 'rate_limited'
  | 'head_not_reviewed'
  | 'unresolved_threads'
  | 'failed_checks'
  | 'head_changed'

export const HOLD_LABEL: Record<HoldReason, string> = {
  no_review: '아직 리뷰가 없다',
  review_in_progress: '리뷰가 진행 중이다',
  review_failed: '마지막 리뷰가 실패했다',
  rate_limited: '마지막 리뷰가 한도에 걸렸다',
  head_not_reviewed: '현재 HEAD 가 리뷰되지 않았다',
  unresolved_threads: '해결되지 않은 스레드가 있다',
  failed_checks: '실패한 pre-merge check 가 있다',
  head_changed: '요건을 확인하는 동안 HEAD 가 바뀌었다',
}

/**
 * 승인 요건을 평가한다.
 *
 * 순서는 **싼 것부터 · 근본적인 것부터**다. 리뷰가 아예 없으면 스레드나 체크를
 * 볼 이유가 없다.
 */
export function evaluateApproval(input: ApprovalInput): ApprovalDecision {
  const hold = (reason: HoldReason): ApprovalDecision => ({
    approve: false,
    hold: reason,
    reason: HOLD_LABEL[reason],
  })

  // 명시적 오버라이드는 리뷰·체크 요건을 건너뛴다. HEAD 확인은 아래에서 한다.
  if (input.override !== true) {
    switch (input.lastRunStatus) {
      case 'none':
        return hold('no_review')
      case 'running':
        return hold('review_in_progress')
      case 'error':
      case 'cancelled':
        return hold('review_failed')
      case 'rate_limited':
        // 한도 런에서도 해결된 스레드는 resolve 할 수 있지만, 최신 커밋이
        // 리뷰를 완료하지 않았으므로 승인은 보류한다.
        return hold('rate_limited')
      default:
        break
    }

    // **모든 파일이 제외됐으면 리뷰 내용 요건을 면제한다.** 리뷰할 것이 없는
    // PR 을 영원히 보류하면 워크플로가 막힌다.
    if (input.allFilesExcluded !== true && !input.reviewedShas.includes(input.headSha)) {
      return hold('head_not_reviewed')
    }
    if (input.unresolvedThreads > 0) return hold('unresolved_threads')
    if (blockingChecks(input.checks).length > 0) return hold('failed_checks')
  }

  return {
    approve: true,
    reason: input.override === true ? '명시적 승인 명령' : '승인 요건을 전부 충족했다',
  }
}

/**
 * 제출 **직전** HEAD 재확인.
 *
 * 요건 평가와 승인 제출 사이에 새 커밋이 들어오면 우리가 승인하는 것은
 * 보지 않은 코드다. 오버라이드도 이 관문은 통과해야 한다.
 */
export function confirmHead(evaluatedAt: string, now: string): ApprovalDecision | undefined {
  if (evaluatedAt === now) return undefined
  return { approve: false, hold: 'head_changed', reason: HOLD_LABEL.head_changed }
}

/**
 * 사용자에게 보여줄 보류 안내.
 *
 * **무엇을 하면 승인되는지** 함께 쓴다. 이유만 말하면 사용자가 기다려야 하는지
 * 행동해야 하는지 모른다.
 */
export const HOLD_NEXT_STEP: Record<HoldReason, string> = {
  no_review: '`@veriqo review` 로 리뷰를 돌리라',
  review_in_progress: '리뷰가 끝나면 자동으로 다시 평가한다',
  review_failed: '`@veriqo review` 로 다시 돌리라',
  rate_limited: '한도가 풀린 뒤 `@veriqo review` 로 다시 돌리라',
  head_not_reviewed: '새 커밋을 리뷰해야 한다 — 곧 자동으로 돌거나 `@veriqo review` 를 쓰라',
  unresolved_threads: '남은 스레드를 해결하거나 `@veriqo resolve` 를 쓰라',
  failed_checks: '체크를 고치거나 워크스루의 `Ignore failed checks` 를 체크하라',
  head_changed: '새 커밋이 리뷰되면 다시 평가한다',
}

export function holdMessage(hold: HoldReason): string {
  return `승인 보류: ${HOLD_LABEL[hold]} — ${HOLD_NEXT_STEP[hold]}`
}
