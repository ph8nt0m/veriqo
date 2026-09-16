import type { Exploitability, Reachability, Severity } from '@veriqo/core'

/**
 * Reachability 성립 조건 (ADR-0021).
 *
 * **`external` 은 아무나 주장할 수 없다.** 문서가 정한 조건이 엄격하다:
 * 명명된 public API·프레임워크 진입점에서 시작하고, sink 에서 끝나며,
 * **소스에서 확인된 완전한 호출자 체인**이어야 한다.
 *
 * 불완전·모호·과거·휴리스틱 증거는 **planning lead 로 남고 reachability 를
 * 성립시키지 못한다.** 이 구분이 없으면 "아마 외부에서 닿을 것 같다"가
 * critical 로 올라가고, 그 한 건이 진짜 critical 을 묻는다.
 */

/** 호출자 체인의 한 칸 */
export type ChainStep = {
  file: string
  /** 1-indexed */
  line: number
  symbol: string
  /**
   * 소스에서 실제로 확인했나.
   *
   * `false` 면 추론이다 — 프레임워크 규약·이름 규칙·과거 커밋 등.
   * **하나라도 추론이면 체인 전체가 불완전하다.**
   */
  confirmed: boolean
}

export type ReachabilityEvidence = {
  /** 진입점이 명명된 public API·프레임워크 진입점인가 */
  namedEntryPoint: boolean
  /** 체인이 sink 에서 끝나는가 */
  endsAtSink: boolean
  /** 진입점 → sink 호출자 체인 */
  chain: readonly ChainStep[]
  /**
   * 토폴로지가 **internal-only 임을 고확신으로** 식별했나.
   *
   * 예: 내부 네트워크에서만 호출되는 서비스, private 패키지의 비공개 함수.
   * 추측이면 `false` 로 둔다 — 여기에 `true` 를 넣으면 severity 가 low 로
   * 눌리고, 실제로 외부에 열려 있었다면 우리가 그것을 숨긴 것이 된다.
   */
  confirmedInternalOnly?: boolean
}

export type ReachabilityVerdict = {
  reachability: Reachability
  /**
   * reachability 를 성립시키지 못한 근거. **버리지 않는다** —
   * 조사할 가치는 있으므로 planning lead 로 남긴다 (ADR-0021).
   */
  planningLead?: string
  why: string
}

/**
 * 증거에서 reachability 를 판정한다.
 *
 * **`unknown` 으로 떨어지는 것이 정상이다.** 모르는 것을 `external` 로
 * 올리면 severity 가 부풀고, `unreachable` 로 내리면 진짜 결함이 묻힌다.
 */
export function judgeReachability(e: ReachabilityEvidence): ReachabilityVerdict {
  const gaps = chainGaps(e)

  if (e.confirmedInternalOnly === true) {
    return {
      reachability: 'internal',
      why: '토폴로지가 internal-only 임을 고확신으로 식별했다',
    }
  }

  if (gaps.length === 0) {
    return {
      reachability: 'external',
      why: `명명된 진입점에서 sink 까지 ${e.chain.length}칸의 완전한 호출자 체인을 소스에서 확인했다`,
    }
  }

  // **불완전한 증거는 reachability 를 성립시키지 못한다.** 그래도 조사
  // 가치가 있으므로 lead 로 남긴다.
  return {
    reachability: 'unknown',
    planningLead: gaps.join(' · '),
    why: 'external 성립 조건을 채우지 못해 unknown 으로 둔다 — 추측으로 올리지 않는다',
  }
}

/** external 이 성립하지 않는 이유들. 비어 있으면 성립한다 */
export function chainGaps(e: ReachabilityEvidence): string[] {
  const gaps: string[] = []
  if (!e.namedEntryPoint) gaps.push('진입점이 명명된 public API·프레임워크 진입점이 아니다')
  if (!e.endsAtSink) gaps.push('체인이 sink 에서 끝나지 않는다')
  if (e.chain.length === 0) gaps.push('호출자 체인이 비어 있다')
  const unconfirmed = e.chain.filter((s) => !s.confirmed)
  if (unconfirmed.length > 0) {
    gaps.push(
      `체인 ${unconfirmed.length}칸이 소스에서 확인되지 않았다 (${unconfirmed
        .slice(0, 3)
        .map((s) => `${s.file}:${s.line}`)
        .join(', ')})`,
    )
  }
  return gaps
}

/** 순위 있는 severity. `info`·`none` 은 순위 밖이지만 조정 계산에는 넣는다 */
const ORDER: readonly Severity[] = ['none', 'info', 'trivial', 'minor', 'major', 'critical']

const at = (s: Severity): number => ORDER.indexOf(s)
const capAtLow = (s: Severity): Severity => (at(s) > at('minor') ? 'minor' : s)
const downOne = (s: Severity): Severity => {
  const i = at(s)
  return i <= 0 ? s : (ORDER[i - 1] ?? s)
}

export type AdjustInput = {
  base: Severity
  reachability?: Reachability
  exploitability?: Exploitability
  /**
   * 토폴로지 고확신 internal-only.
   *
   * ADR-0021: *"Internal 1단계 하향(토폴로지가 internal-only로 고확신
   * 식별하면 **low 상한**)"* — 같은 `internal` 이라도 확신도에 따라 결과가
   * 다르다. core 의 `adjustSeverity` 는 이 구분이 없다.
   */
  confirmedInternalOnly?: boolean
}

export type AdjustResult = {
  severity: Severity
  /** 왜 조정됐나. 조정 사실을 숨기면 사용자가 원래 등급을 알 수 없다 */
  steps: string[]
}

/**
 * severity 조정 (ADR-0021 의 표 그대로).
 *
 * | 신호 | 효과 |
 * |---|---|
 * | External reachability | 변화 없음 |
 * | Internal | 1단계 하향 (**고확신 internal-only 면 low 상한**) |
 * | Unreachable | low 상한 |
 * | Difficult exploitability | 1단계 하향 |
 * | Theoretical | low 상한 |
 * | Unknown | 변화 없음 |
 *
 * **`unknown` 이 변화 없음인 것이 중요하다.** 모르는 것을 깎으면 조사하지
 * 않은 결함이 조용히 사라진다.
 */
export function adjustSecuritySeverity(input: AdjustInput): AdjustResult {
  const steps: string[] = []
  let out = input.base

  switch (input.reachability) {
    case 'internal': {
      const before = out
      out = input.confirmedInternalOnly === true ? capAtLow(out) : downOne(out)
      if (out !== before) {
        steps.push(
          input.confirmedInternalOnly === true
            ? `internal-only 고확신 → ${before} 을 ${out} 로 (low 상한)`
            : `internal → ${before} 을 ${out} 로 (1단계 하향)`,
        )
      }
      break
    }
    case 'unreachable': {
      const before = out
      out = capAtLow(out)
      if (out !== before) steps.push(`unreachable → ${before} 을 ${out} 로 (low 상한)`)
      break
    }
    default:
      // external·unknown·미지정은 변화 없음.
      break
  }

  switch (input.exploitability) {
    case 'difficult': {
      const before = out
      out = downOne(out)
      if (out !== before) steps.push(`difficult → ${before} 을 ${out} 로 (1단계 하향)`)
      break
    }
    case 'theoretical': {
      const before = out
      out = capAtLow(out)
      if (out !== before) steps.push(`theoretical → ${before} 을 ${out} 로 (low 상한)`)
      break
    }
    default:
      break
  }

  return { severity: out, steps }
}
