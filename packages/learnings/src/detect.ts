import type { AcceptanceSignals } from './acceptance.js'

/**
 * 다음 증분 리뷰가 지적을 확인했는가 (ADR-0008 수락 판정).
 *
 * 수락 4가지 중 셋이 이 판정을 요구한다. 그리고 **세 값이어야 한다** —
 * 고쳐졌다 / 안 고쳐졌다 / 알 수 없다. 증분 리뷰는 새 커밋이 건드린 것만
 * 보므로, 그 파일이 이번에 안 바뀌었으면 지적이 살아 있는지 알 방법이 없다.
 * 그것을 "고쳐졌다"로 접으면 손대지 않은 지적이 전부 수락으로 기록된다.
 */

export type PriorFinding = {
  findingId: string
  /** 패치를 가로지르는 신원 (`findingFingerprint`) */
  fingerprint: string
  file: string
}

export type DetectInput = {
  /** 이전 리뷰의 살아 있는 지적 */
  prior: readonly PriorFinding[]
  /** 이번 리뷰가 낸 지적의 지문 */
  current: readonly string[]
  /**
   * 이번 증분 리뷰가 **실제로 본** 파일.
   *
   * 여기 없는 파일의 지적은 판정하지 않는다 — 안 본 것을 고쳐졌다고 하면 안 된다.
   */
  reviewedFiles: readonly string[]
}

export type AddressedVerdict = {
  findingId: string
  /** `undefined` 는 **판정하지 못했다**는 뜻이다. `false` 와 다르다 */
  verified: boolean | undefined
  why: string
}

export function detectAddressed(input: DetectInput): AddressedVerdict[] {
  const seen = new Set(input.current)
  const touched = new Set(input.reviewedFiles)

  return input.prior.map((p) => {
    if (seen.has(p.fingerprint)) {
      return {
        findingId: p.findingId,
        verified: false,
        why: '다음 리뷰에서 같은 지적이 그대로 나왔다',
      }
    }
    if (!touched.has(p.file)) {
      return {
        findingId: p.findingId,
        verified: undefined,
        why: `\`${p.file}\` 이 이번 변경에 없어 판정하지 못했다`,
      }
    }
    return {
      findingId: p.findingId,
      verified: true,
      why: '파일이 바뀌었고 같은 지적이 다시 나오지 않았다',
    }
  })
}

/**
 * 기록된 신호와 코드 확인을 하나로 합친다.
 *
 * 저장된 피드백(`resolve` 명령·provider resolve·AI 수정 커밋)은 **사용자가 한
 * 행동**이고, `verified` 는 **코드가 어떻게 됐는지**다. 둘 다 있어야 수락을
 * 판정할 수 있다.
 */
export function signalsFrom(input: {
  verified: boolean | undefined
  kinds: readonly string[]
}): AcceptanceSignals {
  const has = (k: string): boolean => input.kinds.includes(k)
  return {
    ...(input.verified !== undefined ? { verifiedInNextReview: input.verified } : {}),
    ...(has('accepted_suggestion') ? { suggestionApplied: true } : {}),
    ...(has('accepted_ai_fix') ? { aiFixCommitted: true } : {}),
    ...(has('accepted_reply') ? { replyConfirmed: true } : {}),
    ...(has('resolved_command') ? { resolveCommand: true } : {}),
    ...(has('provider_resolved') ? { providerResolved: true } : {}),
    ...(has('dismissed') ? { dismissLearning: true } : {}),
    // 기록된 행동이 없는데 코드가 바뀌었으면 **직접 고친 것**이다. 이것이
    // 수락 ③ 이고, 없으면 IDE 에서 고친 사람의 신호를 전부 잃는다.
    ...(input.verified === true && !has('accepted_suggestion') && !has('accepted_ai_fix')
      ? { manuallyFixed: true }
      : {}),
  }
}
