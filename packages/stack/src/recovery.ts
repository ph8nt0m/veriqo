import type { ChangeStack } from './model.js'

/**
 * 복구 액션 (ADR-0020).
 *
 * **가장 좁은 요청을 고른다.** 요약만 낡았는데 전체 재리뷰를 돌리면 새
 * 스냅샷이 만들어지고, 사용자가 저장한 링크·채팅 스레드·pending 코멘트 앵커가
 * 전부 기반을 잃는다 — summary-only 는 스냅샷을 유지하므로 그것들이 살아 있다.
 */

export const RECOVERY_ACTIONS = ['none', 'summary_only', 'stack_only', 'full_review'] as const
export type RecoveryAction = (typeof RECOVERY_ACTIONS)[number]

export const RECOVERY_LABEL: Record<RecoveryAction, string> = {
  none: '할 일 없다',
  summary_only: '요약만 다시 만든다 (스냅샷 유지)',
  stack_only: '레이어만 다시 만든다 (스냅샷 유지)',
  full_review: '전체 리뷰를 다시 돌린다 (새 스냅샷)',
}

export type RecoveryInput = {
  /** 런 결과 5상태 중 하나 */
  runStatus: 'success' | 'skipped' | 'error' | 'rate_limited' | 'cancelled' | 'running'
  /** 워크스루 요약이 있나 */
  hasSummary: boolean
  /** 레이어가 있나 */
  stack?: ChangeStack | undefined
  /** 이미 복구가 큐에 있나 */
  inFlight?: boolean
}

export type RecoveryDecision = {
  action: RecoveryAction
  why: string
  /** 큐에 넣을 수 있나. `false` 면 이유가 `why` 에 있다 */
  queueable: boolean
}

/**
 * 무엇을 다시 만들지 정한다.
 *
 * 순서가 곧 비용 순서다 — 싼 것부터 본다. **가장 좁은 것을 고르는 것이 규칙**
 * 이므로, 넓은 액션은 좁은 것으로 못 고치는 경우에만 나온다.
 */
export function decideRecovery(input: RecoveryInput): RecoveryDecision {
  if (input.inFlight === true) {
    // **두 번째를 큐에 넣지 않는다** (ADR-0020). 같은 것을 두 번 만들면
    // 나중 것이 먼저 끝나 앞의 결과를 덮을 수 있다.
    return { action: 'none', why: '이미 복구가 진행 중이다', queueable: false }
  }
  if (input.runStatus === 'running') {
    return { action: 'none', why: '리뷰가 아직 돌고 있다', queueable: false }
  }

  // 런 자체가 결과를 만들지 못했다. 좁은 복구로는 고칠 수 없다.
  if (input.runStatus !== 'success') {
    return {
      action: 'full_review',
      why: `리뷰가 \`${input.runStatus}\` 로 끝나 결과가 없다 — 좁은 복구로는 고칠 수 없다`,
      queueable: true,
    }
  }

  // 합성 스택은 생성이 누락된 것이다. 레이어만 다시 만들면 된다 —
  // **findings 는 정상이므로 전체 재리뷰는 과하다.**
  if (input.stack?.origin === 'synthetic') {
    return {
      action: 'stack_only',
      why: '레이어가 합성이라 불완전하다. findings 는 정상이므로 레이어만 다시 만든다',
      queueable: true,
    }
  }

  if (!input.hasSummary) {
    return {
      action: 'summary_only',
      why: '요약이 없다. **스냅샷을 유지한다** — 링크와 코멘트 앵커가 살아 있다',
      queueable: true,
    }
  }

  if (input.stack === undefined) {
    return {
      action: 'stack_only',
      why: '레이어가 없다. 스냅샷을 유지한 채 만들 수 있다',
      queueable: true,
    }
  }

  return { action: 'none', why: '자료가 모두 있다', queueable: false }
}

/**
 * 실패한 복구가 기존 자료를 지우면 안 된다 (ADR-0020).
 *
 * *"실패한 요청은 이전 자료를 유지(공백으로 만들지 않음)"* — 재생성에
 * 실패했는데 화면이 비면, 사용자는 원래 있던 것까지 잃는다.
 */
export function keepOnFailure<T>(previous: T | undefined, next: T | undefined): T | undefined {
  return next ?? previous
}
