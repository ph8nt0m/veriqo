import { describe, expect, it } from 'vitest'
import {
  ACCEPTED_RULES,
  type AcceptanceSignals,
  isLearnable,
  judgeAcceptance,
  NOT_ACCEPTED_RULES,
} from './acceptance.js'

const j = (s: AcceptanceSignals) => judgeAcceptance(s)

describe('수락 4가지', () => {
  it('제안 적용 + 다음 리뷰 확인', () => {
    const r = j({ suggestionApplied: true, verifiedInNextReview: true })
    expect(r.verdict).toBe('accepted')
    expect(r.verdict === 'accepted' && r.rule).toBe('suggestion_applied')
  })

  it('AI 수정 커밋 + 확인', () => {
    const r = j({ aiFixCommitted: true, verifiedInNextReview: true })
    expect(r.verdict === 'accepted' && r.rule).toBe('ai_fix_verified')
  })

  it('직접 수정 + 확인', () => {
    const r = j({ manuallyFixed: true, verifiedInNextReview: true })
    expect(r.verdict === 'accepted' && r.rule).toBe('manual_fix_verified')
  })

  it('스레드 답글 확인은 증분 리뷰를 기다리지 않는다 — 사람이 직접 확인했다', () => {
    const r = j({ replyConfirmed: true })
    expect(r.verdict).toBe('accepted')
    expect(r.verdict === 'accepted' && r.rule).toBe('reply_confirmed')
  })
})

describe('비수락 6가지', () => {
  it('`resolve` 명령은 수락이 아니다 — 학습 오염의 주범이다', () => {
    const r = j({ resolveCommand: true })
    expect(r.verdict).toBe('not_accepted')
    expect(r.verdict === 'not_accepted' && r.rule).toBe('resolve_command')
    expect(r.why).toContain('머지 블로커')
  })

  it('provider 수동 resolve 도 수락이 아니다', () => {
    const r = j({ providerResolved: true })
    expect(r.verdict === 'not_accepted' && r.rule).toBe('provider_resolved')
  })

  it('부분 해결은 수락이 아니다', () => {
    const r = j({ partialFix: true })
    expect(r.verdict === 'not_accepted' && r.rule).toBe('partial_fix')
  })

  it('부분 해결이 답글 확인을 이긴다 — 일부만 고치고 "고쳤다"고 하면 안 된다', () => {
    const r = j({ partialFix: true, replyConfirmed: true, verifiedInNextReview: true })
    expect(r.verdict).toBe('not_accepted')
  })

  it('스레드 일부만 처리한 것도 수락이 아니다', () => {
    expect(j({ partialThread: true }).verdict).toBe('not_accepted')
  })

  it('무시는 무시다 — 적극 거부와 미조치를 구분하지 않는다', () => {
    const r = j({})
    expect(r.verdict === 'not_accepted' && r.rule).toBe('ignored')
    expect(r.why).toContain('구분하지 않는다')
  })

  it('dismiss 용 learning 생성은 플래그를 뒤집지 않는다', () => {
    const r = j({ dismissLearning: true })
    expect(r.verdict === 'not_accepted' && r.rule).toBe('dismiss_learning')
  })
})

describe('보류', () => {
  it('증분 리뷰가 아직 안 돌았으면 수락도 비수락도 아니다', () => {
    const r = j({ suggestionApplied: true })
    expect(r.verdict).toBe('pending')
    expect(r.why).toContain('기다린다')
  })

  it('확인 실패는 보류가 아니라 비수락이다 — 고쳤다는데 코드에 없다', () => {
    const r = j({ manuallyFixed: true, verifiedInNextReview: false })
    expect(r.verdict).toBe('not_accepted')
    expect(r.why).toContain('확인하지 못했다')
  })

  it('보류는 학습에 쓰지 않는다', () => {
    expect(isLearnable(j({ aiFixCommitted: true }))).toBe(false)
    expect(isLearnable(j({ resolveCommand: true }))).toBe(true)
    expect(isLearnable(j({ replyConfirmed: true }))).toBe(true)
  })
})

describe('우선순위', () => {
  it('제안 적용이 resolve 명령을 이긴다 — 고치고 나서 닫는 것이 보통이다', () => {
    const r = j({ suggestionApplied: true, verifiedInNextReview: true, resolveCommand: true })
    expect(r.verdict).toBe('accepted')
  })

  it('dismiss learning 이 resolve 명령보다 구체적이다', () => {
    const r = j({ dismissLearning: true, resolveCommand: true, providerResolved: true })
    expect(r.verdict === 'not_accepted' && r.rule).toBe('dismiss_learning')
  })

  it('resolve 명령이 provider resolve 보다 구체적이다', () => {
    const r = j({ resolveCommand: true, providerResolved: true })
    expect(r.verdict === 'not_accepted' && r.rule).toBe('resolve_command')
  })
})

describe('어휘', () => {
  it('수락 4 · 비수락 6 — ADR-0008 의 수와 같다', () => {
    expect(ACCEPTED_RULES).toHaveLength(4)
    expect(NOT_ACCEPTED_RULES).toHaveLength(6)
  })

  it('모든 규칙이 실제로 도달 가능하다', () => {
    const cases: AcceptanceSignals[] = [
      { suggestionApplied: true, verifiedInNextReview: true },
      { aiFixCommitted: true, verifiedInNextReview: true },
      { manuallyFixed: true, verifiedInNextReview: true },
      { replyConfirmed: true },
      { providerResolved: true },
      { resolveCommand: true },
      { partialFix: true },
      {},
      { partialThread: true },
      { dismissLearning: true },
    ]
    const seen = new Set(
      cases.map((c) => {
        const r = judgeAcceptance(c)
        return r.verdict === 'pending' ? 'pending' : r.rule
      }),
    )
    for (const rule of [...ACCEPTED_RULES, ...NOT_ACCEPTED_RULES]) {
      expect(seen.has(rule), rule).toBe(true)
    }
  })
})
