import { describe, expect, it } from 'vitest'
import type { Finding } from '../finding.js'
import {
  applyGate,
  DEFAULT_MIN_CONFIDENCE,
  DEFAULT_STRICTNESS,
  formatHeld,
  isBotAuthor,
  skipReason,
  thresholdsFor,
} from './gate.js'

const finding = (over: Partial<Finding> = {}): Finding => ({
  id: 'f1',
  file: 'src/a.ts',
  lineStart: 10,
  lineEnd: 10,
  type: 'Potential issue',
  severity: 'major',
  category: 'functional correctness',
  effort: { effort: 'low', reward: 'high' },
  confidence: 0.9,
  verdict: 'CONFIRMED',
  shortSummary: '요약',
  summary: 'summary',
  failureScenario: 'fs',
  agentPrompt: 'ap',
  provenance: { dimension: 'correctness' },
  ...over,
})

describe('기본값은 조용한 쪽이다', () => {
  it('strictness 기본은 2, 확신 임계 기본은 0.7', () => {
    expect(DEFAULT_STRICTNESS).toBe(2)
    expect(DEFAULT_MIN_CONFIDENCE).toBe(0.7)
  })

  it('기본에서 trivial·info 를 보류한다', () => {
    const r = applyGate([
      finding({ id: 'a', severity: 'major' }),
      finding({ id: 'b', severity: 'trivial' }),
      finding({ id: 'c', severity: 'info' }),
    ])
    expect(r.post.map((f) => f.id)).toEqual(['a'])
    expect(r.held).toHaveLength(2)
  })

  it('기본에서 PLAUSIBLE 을 보류한다', () => {
    const r = applyGate([finding({ verdict: 'PLAUSIBLE' })])
    expect(r.post).toHaveLength(0)
    expect(r.held[0]?.reason).toContain('PLAUSIBLE')
  })

  it('확신이 낮으면 보류한다', () => {
    const r = applyGate([finding({ confidence: 0.5 })])
    expect(r.post).toHaveLength(0)
    expect(r.held[0]?.reason).toContain('50%')
  })
})

describe('strictness 3단계', () => {
  it('1 은 관대하다 (info 까지 게시, PLAUSIBLE 허용)', () => {
    const t = thresholdsFor(1)
    expect(t.minSeverity).toBe('info')
    expect(t.holdPlausible).toBe(false)
    const r = applyGate([finding({ severity: 'info', verdict: 'PLAUSIBLE' })], { strictness: 1 })
    expect(r.post).toHaveLength(1)
  })

  it('3 은 엄격하다 (major 이상 + CONFIRMED 만)', () => {
    const t = thresholdsFor(3)
    expect(t.minSeverity).toBe('major')
    expect(t.holdPlausible).toBe(true)
    const r = applyGate([finding({ severity: 'minor' })], { strictness: 3 })
    expect(r.post).toHaveLength(0)
  })

  it('명시 설정이 strictness 파생값을 덮는다', () => {
    const r = applyGate([finding({ severity: 'trivial' })], {
      strictness: 3,
      minSeverity: 'trivial',
    })
    expect(r.post).toHaveLength(1)
  })
})

describe('검증이 돌지 않았을 때', () => {
  it('PLAUSIBLE 보류를 강제로 끈다', () => {
    // 검증 없이는 전부 PLAUSIBLE 이다. 보류하면 아무것도 게시되지 않는다 —
    // 조용한 게 아니라 고장이다.
    const r = applyGate([finding({ verdict: 'PLAUSIBLE' })], { verificationRan: false })
    expect(r.post).toHaveLength(1)
  })

  it('명시로 켜도 검증이 없으면 무시한다', () => {
    const r = applyGate([finding({ verdict: 'PLAUSIBLE' })], {
      verificationRan: false,
      holdPlausible: true,
    })
    expect(r.post).toHaveLength(1)
  })

  it('검증이 돌았으면 보류한다', () => {
    const r = applyGate([finding({ verdict: 'PLAUSIBLE' })], { verificationRan: true })
    expect(r.post).toHaveLength(0)
  })
})

describe('무시 목록', () => {
  it('사용자가 무시한 finding 을 보류한다', () => {
    const r = applyGate([finding({ id: 'ignored' })], { dismissed: new Set(['ignored']) })
    expect(r.post).toHaveLength(0)
    expect(r.held[0]?.reason).toContain('무시')
  })

  it('무시 목록이 가장 먼저 적용된다 (다른 사유보다 구체적이다)', () => {
    const r = applyGate([finding({ id: 'x', severity: 'trivial', confidence: 0.1 })], {
      dismissed: new Set(['x']),
    })
    expect(r.held[0]?.reason).toContain('무시')
  })
})

describe('보류 이유를 남긴다', () => {
  it('왜 조용한지 설명할 수 있다', () => {
    const r = applyGate([finding({ severity: 'trivial' })])
    const lines = formatHeld(r.held)
    expect(lines[0]).toContain('src/a.ts:10')
    expect(lines[0]).toContain('임계')
  })

  it('같은 입력이 같은 이유를 낸다', () => {
    const fs = [finding({ severity: 'info', confidence: 0.2 })]
    expect(formatHeld(applyGate(fs).held)).toEqual(formatHeld(applyGate(fs).held))
  })
})

describe('리뷰 건너뛰기 규칙', () => {
  it('변경이 없으면 건너뛴다', () => {
    expect(skipReason([])).toContain('변경된 파일이 없다')
  })

  it('문서만 바뀌면 건너뛴다', () => {
    expect(skipReason(['README.md', 'docs/a.mdx'])).toContain('문서만')
  })

  it('락파일만 바뀌면 건너뛴다', () => {
    expect(skipReason(['pnpm-lock.yaml', 'Cargo.lock'])).toContain('락파일만')
  })

  it('문서 + 락파일 조합도 건너뛴다', () => {
    expect(skipReason(['README.md', 'go.sum'])).toContain('문서와 락파일만')
  })

  it('소스가 하나라도 있으면 리뷰한다', () => {
    expect(skipReason(['README.md', 'src/a.ts'])).toBeUndefined()
  })

  it('중첩 경로의 락파일도 알아본다', () => {
    expect(skipReason(['packages/app/pnpm-lock.yaml'])).toContain('락파일만')
  })

  it('락파일과 이름이 비슷한 소스는 건너뛰지 않는다', () => {
    expect(skipReason(['src/lock.ts'])).toBeUndefined()
  })
})

describe('봇 작성자 판정', () => {
  it('[bot] 접미사를 알아본다', () => {
    expect(isBotAuthor('dependabot[bot]')).toBe(true)
    expect(isBotAuthor('renovate[bot]')).toBe(true)
  })

  it('알려진 봇 이름을 알아본다', () => {
    expect(isBotAuthor('dependabot')).toBe(true)
    expect(isBotAuthor('github-actions')).toBe(true)
  })

  it('대소문자를 무시한다', () => {
    expect(isBotAuthor('Dependabot[Bot]')).toBe(true)
  })

  it('사람을 봇으로 보지 않는다', () => {
    expect(isBotAuthor('ph8nt0m')).toBe(false)
    expect(isBotAuthor('robotnik')).toBe(false)
  })
})
