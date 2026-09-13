import { describe, expect, it } from 'vitest'
import {
  adjustSeverity,
  CATEGORIES,
  CATEGORY_BADGE,
  effortLabel,
  FINDING_TYPES,
  findingId,
  SEVERITIES,
  SEVERITY_BADGE,
  type Severity,
  severityRank,
} from './finding.js'

describe('closed vocabulary (ADR-0007)', () => {
  it('type 은 3개뿐이다', () => {
    expect([...FINDING_TYPES]).toEqual(['Nitpick', 'Potential issue', 'Refactor suggestion'])
  })

  it('severity 는 순위 4개 + 순위 밖 2개다', () => {
    expect([...SEVERITIES]).toEqual(['critical', 'major', 'minor', 'trivial', 'info', 'none'])
    expect(severityRank('critical')).toBeGreaterThan(severityRank('major'))
    expect(severityRank('trivial')).toBeGreaterThan(severityRank('info'))
  })

  it('category 는 6개 고정이다', () => {
    expect(CATEGORIES).toHaveLength(6)
    expect([...CATEGORIES]).toContain('functional correctness')
    expect([...CATEGORIES]).toContain('maintainability and code quality')
  })

  it('모든 category·severity 에 배지가 있다', () => {
    for (const c of CATEGORIES) expect(CATEGORY_BADGE[c]).toMatch(/^\p{Emoji}/u)
    for (const s of SEVERITIES) {
      if (s === 'none') continue
      expect(SEVERITY_BADGE[s]).toMatch(/^\p{Emoji}/u)
    }
  })
})

describe('effort 2×2 매트릭스', () => {
  it('네 조합에 이름이 있다', () => {
    expect(effortLabel({ effort: 'low', reward: 'high' })).toBe('quick win')
    expect(effortLabel({ effort: 'high', reward: 'high' })).toBe('heavy lift')
    expect(effortLabel({ effort: 'low', reward: 'low' })).toBe('low-value fix')
    expect(effortLabel({ effort: 'high', reward: 'low' })).toBe('poor tradeoff')
  })
})

describe('findingId', () => {
  const base = {
    patchId: 'p1',
    file: 'src/a.ts',
    snippet: 'const x = 1',
    category: 'functional correctness' as const,
  }

  it('같은 입력이면 같다', () => {
    expect(findingId(base)).toBe(findingId(base))
  })

  it('공백 차이를 흡수한다', () => {
    expect(findingId({ ...base, snippet: '  const   x = 1  ' })).toBe(findingId(base))
  })

  it('patchId·파일·스니펫·category 가 바뀌면 달라진다', () => {
    expect(findingId({ ...base, patchId: 'p2' })).not.toBe(findingId(base))
    expect(findingId({ ...base, file: 'src/b.ts' })).not.toBe(findingId(base))
    expect(findingId({ ...base, snippet: 'const x = 2' })).not.toBe(findingId(base))
    expect(findingId({ ...base, category: 'security and privacy' })).not.toBe(findingId(base))
  })

  it('32자 hex 다', () => {
    expect(findingId(base)).toMatch(/^[0-9a-f]{32}$/)
  })
})

describe('severity 조정 (ADR-0021 security/index 의 표)', () => {
  const cases: Array<[Severity, Parameters<typeof adjustSeverity>[1], Severity, string]> = [
    ['critical', { reachability: 'external' }, 'critical', 'external 은 변화 없음'],
    ['critical', { reachability: 'internal' }, 'major', 'internal 은 1단계 하향'],
    ['critical', { reachability: 'unreachable' }, 'minor', 'unreachable 은 low 상한'],
    ['critical', { reachability: 'unknown' }, 'critical', 'unknown 은 변화 없음'],
    ['critical', { exploitability: 'trivial' }, 'critical', 'trivial 은 변화 없음'],
    ['critical', { exploitability: 'moderate' }, 'critical', 'moderate 는 변화 없음'],
    ['critical', { exploitability: 'difficult' }, 'major', 'difficult 는 1단계 하향'],
    ['critical', { exploitability: 'theoretical' }, 'minor', 'theoretical 은 low 상한'],
    ['critical', { exploitability: 'unknown' }, 'critical', 'unknown 은 변화 없음'],
  ]

  for (const [base, signals, expected, label] of cases) {
    it(label, () => {
      expect(adjustSeverity(base, signals)).toBe(expected)
    })
  }

  it('두 신호가 겹치면 순서대로 적용된다', () => {
    // internal(1단계 하향) → major, difficult(1단계 하향) → minor
    expect(
      adjustSeverity('critical', { reachability: 'internal', exploitability: 'difficult' }),
    ).toBe('minor')
  })

  it('이미 낮으면 더 내려가지 않는다', () => {
    expect(adjustSeverity('none', { reachability: 'internal' })).toBe('none')
    expect(adjustSeverity('trivial', { reachability: 'unreachable' })).toBe('trivial')
  })

  it('신호가 없으면 그대로다', () => {
    expect(adjustSeverity('major', {})).toBe('major')
  })
})
