import type { Finding } from '@veriqo/core'

/**
 * Finishing Touches 공통 파이프라인 (ADR-0018 Part 3).
 *
 * ```
 * 1. 스코프 판정   스레드 답글 → 그 스레드 하나 / PR 대화 → 전체 미해결
 * 2. 충돌 선검사   충돌이 있으면 변경 없이 중단
 * 3. 지시문 수집   유효 지시문이 없으면 스킵 (no-op 보고)
 * 4. 수정 적용     쓰기 세션
 * 5. 빌드 검증     **실패해도 변경은 전달한다**
 * 6. 전달          커밋 또는 스택 PR
 * ```
 *
 * 여기 있는 것은 **판단만**이다. 실행은 호출자가 하고, 각 단계가 왜 멈췄는지
 * 이유를 돌려준다 — "아무 일도 안 일어났다"를 사용자가 해석할 수 있어야 한다.
 */

export type TriggerSite = 'pr_comment' | 'review_thread_reply' | 'veriqo_comment_reply'

export type ScopeInput = {
  site: TriggerSite
  /** 스레드 답글이면 그 스레드의 finding id */
  threadFindingId?: string
  /** 미해결 finding 전부 */
  unresolved: readonly Finding[]
}

export type Scope =
  | { kind: 'single'; findings: Finding[] }
  | { kind: 'all'; findings: Finding[] }
  | { kind: 'empty'; reason: string }

/**
 * 1단계 — 스코프 판정.
 *
 * **스레드 답글이면 그 스레드 하나만이다.** 전체를 고치면 사용자가 하나만
 * 고치라고 한 의도를 무시하는 것이고, 되돌리기도 어렵다.
 */
export function resolveScope(input: ScopeInput): Scope {
  if (input.site === 'pr_comment') {
    if (input.unresolved.length === 0) {
      return { kind: 'empty', reason: '미해결 finding 이 없다' }
    }
    return { kind: 'all', findings: [...input.unresolved] }
  }

  // 스레드 안에서 왔다. 그 스레드의 finding 만 본다.
  const id = input.threadFindingId
  if (id === undefined) {
    return { kind: 'empty', reason: '이 스레드에 연결된 finding 을 찾지 못했다' }
  }
  const one = input.unresolved.find((f) => f.id === id)
  if (one === undefined) {
    return { kind: 'empty', reason: '이 스레드의 finding 은 이미 해결됐다' }
  }
  return { kind: 'single', findings: [one] }
}

export type ConflictCheck = { clean: true } | { clean: false; files: string[] }

/**
 * 2단계 — 충돌 선검사.
 *
 * **충돌이 있으면 변경 없이 중단한다.** 충돌 위에 수정을 얹으면 무엇이 우리
 * 것이고 무엇이 충돌인지 구분할 수 없게 되고, 사용자가 되돌릴 수 없다.
 */
export function conflictStop(check: ConflictCheck): string | undefined {
  if (check.clean) return undefined
  return [
    `머지 충돌이 있어 수정하지 않았다 (${check.files.slice(0, 5).join(', ')}${
      check.files.length > 5 ? ` 외 ${check.files.length - 5}개` : ''
    }).`,
    '`@veriqo resolve merge conflict` 로 먼저 충돌을 푸는 것이 좋다.',
  ].join(' ')
}

/**
 * 3단계 — 지시문 수집.
 *
 * `agentPrompt` 가 Autofix 가 읽는 기계 판독 지시문이다 (ADR-0018 Part 1).
 * **없으면 고치지 않는다** — 지시문 없이 모델에게 "알아서 고쳐라"를 시키면
 * 리뷰가 지적한 것과 다른 것을 고친다.
 */
export type Instruction = { findingId: string; file: string; prompt: string }

export function collectInstructions(findings: readonly Finding[]): {
  instructions: Instruction[]
  skipped: Array<{ findingId: string; reason: string }>
} {
  const instructions: Instruction[] = []
  const skipped: Array<{ findingId: string; reason: string }> = []
  for (const f of findings) {
    const prompt = f.agentPrompt.trim()
    if (prompt === '') {
      skipped.push({ findingId: f.id, reason: '수정 지시문이 비어 있다' })
      continue
    }
    instructions.push({ findingId: f.id, file: f.file, prompt })
  }
  return { instructions, skipped }
}

/** 지시문이 하나도 없으면 no-op 이다. **조용히 끝내지 않고 그렇게 보고한다** */
export function noopReport(
  skipped: readonly { findingId: string; reason: string }[],
): string | undefined {
  if (skipped.length === 0) return undefined
  return `수정하지 않았다 — 유효한 지시문이 없다 (${skipped.length}개 건너뜀).`
}

export type BuildResult = {
  ok: boolean
  command?: string
  output?: string
  /**
   * 검증이 **실제로 돌았나.**
   *
   * `ok: false` 하나로는 "빌드가 깨졌다"와 "검증할 명령을 못 찾았다"가
   * 구분되지 않는다. 둘 다 통과가 아니지만 사용자가 할 일이 다르다 —
   * 전자는 코드를 고쳐야 하고, 후자는 아무것도 확인되지 않은 것이다.
   *
   * 우리 자신의 도구가 이 구분을 놓친 것을 채팅 리뷰에서 지적받았다.
   */
  ran: boolean
}

/**
 * 5단계 — 빌드 검증.
 *
 * **실패해도 변경은 전달한다** (ADR-0018 Part 3). 버리면 사용자가 이어서
 * 고칠 수 없고, 무엇이 실패했는지도 볼 수 없다. 대신 **실패했다는 사실을
 * 전달물에 쓴다** — 초록으로 착각하면 안 된다.
 */
export function buildNote(result: BuildResult | undefined): string | undefined {
  if (result === undefined) return '빌드 검증을 돌리지 않았다 — 변경을 직접 확인하라.'
  if (result.ok) return undefined

  // **안 돈 것과 실패한 것을 다르게 말한다.** "실패했다"고 하면 사용자는 우리
  // 수정이 코드를 깨뜨린 줄 알고 되돌리려 한다. 실제로는 확인이 안 됐을 뿐이다.
  if (!result.ran) {
    return [
      'ℹ️ 빌드 검증을 돌리지 못했다 — **깨졌다는 뜻이 아니라 확인되지 않았다는 뜻이다.**',
      ...(result.output === undefined ? [] : ['', result.output]),
      '',
      '변경은 그대로 전달했다. 직접 확인하라.',
    ].join('\n')
  }

  const head =
    result.command === undefined ? '빌드 검증이 실패했다' : `\`${result.command}\` 가 실패했다`
  return [
    `⚠️ ${head}. **변경은 그대로 전달했다** — 이어서 고칠 수 있게 하기 위해서다.`,
    ...(result.output === undefined ? [] : ['', '```', result.output.slice(0, 2000), '```']),
  ].join('\n')
}

/** 6단계 — 전달 방식 */
export type Delivery = 'commit' | 'stacked_pr'

export type DeliveryInput = {
  /** 사용자가 명시한 방식. 없으면 액션 기본값 */
  requested?: Delivery
  /** 이 액션의 기본 전달 방식 */
  actionDefault: Delivery
  /** 이 브랜치에 이미 커밋한 횟수 */
  commitsThisBranch: number
  /** 커밋 상한 */
  maxCommits: number
}

export type DeliveryDecision = { mode: Delivery; reason?: string }

/**
 * 전달 방식을 정한다.
 *
 * 커밋 상한에 닿으면 **거부하지 않고 스택 PR 로 돌린다.** 수정은 이미 끝났고,
 * 버리는 것보다 별도 PR 로 내보내는 편이 낫다 — 루프는 커밋이 만들지 PR 이
 * 만들지 않는다.
 */
export function decideDelivery(input: DeliveryInput): DeliveryDecision {
  const wanted = input.requested ?? input.actionDefault
  if (wanted === 'commit' && input.commitsThisBranch >= input.maxCommits) {
    return {
      mode: 'stacked_pr',
      reason: `이 브랜치에 이미 ${input.commitsThisBranch}번 커밋해 스택 PR 로 낸다 (무한 반복 방지)`,
    }
  }
  return { mode: wanted }
}
