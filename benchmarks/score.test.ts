import type { Finding } from '@veriqo/core'
import { describe, expect, it } from 'vitest'
import { CASES, CLEAN_CASES, DEFECT_CASES, RUNNABLE } from './cases.ts'
import { LINE_SLACK, overlaps, reasonMatches, scoreCase } from './score.ts'

const finding = (over: Partial<Finding> = {}): Finding => ({
  id: 'x'.repeat(32),
  fingerprint: 'bench-fp',
  file: 'src/a.ts',
  lineStart: 10,
  lineEnd: 12,
  type: 'Potential issue',
  severity: 'major',
  category: 'functional correctness',
  effort: { effort: 'low', reward: 'high' },
  confidence: 0.9,
  verdict: 'PLAUSIBLE',
  shortSummary: '요약',
  summary: '설명',
  failureScenario: '실패 시나리오',
  agentPrompt: '고쳐라',
  provenance: { dimension: 'correctness' },
  ...over,
})

const expected = {
  kind: 'defect' as const,
  locations: [{ file: 'src/a.ts', lines: [10, 12] as [number, number] }],
  keywords: ['NaN'],
}

describe('위치 판정', () => {
  it('다른 파일은 겹치지 않는다', () => {
    expect(overlaps(finding({ file: 'src/b.ts' }), expected)).toBe(false)
  })

  it('완전히 같은 범위는 겹친다', () => {
    expect(overlaps(finding(), expected)).toBe(true)
  })

  it('부분만 겹쳐도 인정한다', () => {
    expect(overlaps(finding({ lineStart: 12, lineEnd: 30 }), expected)).toBe(true)
    expect(overlaps(finding({ lineStart: 1, lineEnd: 10 }), expected)).toBe(true)
  })

  it('함수 전체를 지목한 경우도 인정한다', () => {
    expect(overlaps(finding({ lineStart: 1, lineEnd: 40 }), expected)).toBe(true)
  })

  it(`여유 ${LINE_SLACK}줄까지만 인정한다`, () => {
    expect(overlaps(finding({ lineStart: 12 + LINE_SLACK, lineEnd: 20 }), expected)).toBe(true)
    expect(overlaps(finding({ lineStart: 12 + LINE_SLACK + 1, lineEnd: 20 }), expected)).toBe(false)
    expect(overlaps(finding({ lineStart: 1, lineEnd: 10 - LINE_SLACK }), expected)).toBe(true)
    expect(overlaps(finding({ lineStart: 1, lineEnd: 10 - LINE_SLACK - 1 }), expected)).toBe(false)
  })
})

describe('이유 판정', () => {
  it('어느 필드에 있어도 찾는다', () => {
    expect(reasonMatches(finding({ summary: '결과가 NaN 이 된다' }), expected)).toBe(true)
    expect(reasonMatches(finding({ failureScenario: 'NaN 반환' }), expected)).toBe(true)
    expect(reasonMatches(finding({ shortSummary: 'NaN' }), expected)).toBe(true)
    expect(reasonMatches(finding({ agentPrompt: 'NaN 을 막아라' }), expected)).toBe(true)
  })

  it('대소문자를 무시한다', () => {
    expect(reasonMatches(finding({ summary: '값이 nan 이다' }), expected)).toBe(true)
  })

  it('키워드가 없으면 통과하지 않는다', () => {
    expect(reasonMatches(finding({ summary: '스타일이 나쁘다' }), expected)).toBe(false)
  })

  it('키워드 중 하나만 걸려도 통과한다', () => {
    const e = { ...expected, keywords: ['없는말', '경계'] }
    expect(reasonMatches(finding({ summary: '경계 처리가 빠졌다' }), e)).toBe(true)
  })
})

describe('케이스 채점', () => {
  it('위치와 이유가 맞으면 탐지다', () => {
    const s = scoreCase([finding({ summary: 'NaN 이 된다' })], expected)
    expect(s.verdict).toBe('detected')
    expect(s.hits).toBe(1)
    expect(s.unrelated).toBe(0)
  })

  it('위치만 맞으면 location-only 다', () => {
    // 같은 줄을 엉뚱한 이유로 지적한 것을 탐지로 세면 탐지율이 부풀려진다.
    expect(scoreCase([finding({ summary: '네이밍이 나쁘다' })], expected).verdict).toBe(
      'location-only',
    )
  })

  it('위치가 다르면 미탐지이고 무관으로 센다', () => {
    const s = scoreCase([finding({ file: 'src/z.ts', summary: 'NaN' })], expected)
    expect(s.verdict).toBe('missed')
    expect(s.unrelated).toBe(1)
  })

  it('finding 이 없으면 미탐지다', () => {
    expect(scoreCase([], expected).verdict).toBe('missed')
  })

  it('여러 finding 중 하나만 맞아도 탐지다', () => {
    const s = scoreCase(
      [finding({ file: 'src/z.ts' }), finding({ summary: '이유는 NaN' })],
      expected,
    )
    expect(s.verdict).toBe('detected')
    expect(s.hits).toBe(1)
    expect(s.unrelated).toBe(1)
  })
})

describe('다중 위치 판정', () => {
  // 결함이 파일 경계를 넘으면 지목할 곳이 여럿이다. 한 곳만 정답으로 두면
  // 맞게 찾은 것을 미탐지로 센다 — 실제로 cross-file-invariant-break 에서 그랬다.
  const twoPlaces = {
    kind: 'defect' as const,
    locations: [
      { file: 'src/validate.ts', lines: [1, 5] as [number, number] },
      { file: 'src/subscribe.ts', lines: [5, 9] as [number, number] },
    ],
    keywords: ['호출자'],
  }

  it('바뀐 쪽을 짚어도 탐지다', () => {
    const f = finding({
      file: 'src/validate.ts',
      lineStart: 2,
      lineEnd: 4,
      summary: '호출자가 깨진다',
    })
    expect(scoreCase([f], twoPlaces).verdict).toBe('detected')
  })

  it('깨진 호출자 쪽을 짚어도 탐지다', () => {
    const f = finding({
      file: 'src/subscribe.ts',
      lineStart: 6,
      lineEnd: 9,
      summary: '호출자가 깨진다',
    })
    expect(scoreCase([f], twoPlaces).verdict).toBe('detected')
  })

  it('둘 다 아니면 미탐지다', () => {
    const f = finding({ file: 'src/other.ts', lineStart: 1, lineEnd: 2, summary: '호출자' })
    expect(scoreCase([f], twoPlaces).verdict).toBe('missed')
  })
})

describe('대조군 채점', () => {
  it('finding 이 없으면 통과다', () => {
    const s = scoreCase([], { kind: 'clean', why: '깨끗하다' })
    expect(s.verdict).toBe('clean-pass')
    expect(s.unrelated).toBe(0)
  })

  it('finding 이 나오면 오탐이다', () => {
    // 대조군에서는 위치가 어디든 오탐이다 — 결함이 없으니까.
    const s = scoreCase([finding()], { kind: 'clean', why: '깨끗하다' })
    expect(s.verdict).toBe('false-positive')
    expect(s.unrelated).toBe(1)
    expect(s.hits).toBe(0)
  })
})

describe('케이스 정의의 건전성', () => {
  it('id 가 중복되지 않는다', () => {
    expect(new Set(CASES.map((c) => c.id)).size).toBe(CASES.length)
  })

  it('기대 파일이 케이스 파일 목록에 있다', () => {
    // 오타가 있으면 그 케이스는 영원히 미탐지로 나오고 원인이 안 보인다.
    for (const c of CASES) {
      if (c.expect.kind !== 'defect') continue
      for (const loc of c.expect.locations) {
        expect(Object.keys(c.files), `${c.id} / ${loc.file}`).toContain(loc.file)
      }
    }
  })

  it('기대 라인 범위가 유효하다', () => {
    for (const c of CASES) {
      if (c.expect.kind !== 'defect') continue
      for (const loc of c.expect.locations) {
        const [lo, hi] = loc.lines
        expect(lo, `${c.id} / ${loc.file}`).toBeGreaterThanOrEqual(1)
        expect(hi, `${c.id} / ${loc.file}`).toBeGreaterThanOrEqual(lo)
        // after 내용의 줄 수를 넘으면 안 된다
        const after = c.files[loc.file]?.after ?? ''
        expect(hi, `${c.id} / ${loc.file}`).toBeLessThanOrEqual(after.split('\n').length)
      }
    }
  })

  it('위치가 하나 이상 있다', () => {
    for (const c of CASES) {
      if (c.expect.kind !== 'defect') continue
      expect(c.expect.locations.length, c.id).toBeGreaterThan(0)
    }
  })

  it('키워드가 비어 있지 않다', () => {
    for (const c of CASES) {
      if (c.expect.kind !== 'defect') continue
      expect(c.expect.keywords.length, c.id).toBeGreaterThan(0)
    }
  })

  it('대조군은 왜 깨끗한지 적어 두었다', () => {
    for (const c of CLEAN_CASES) {
      if (c.expect.kind !== 'clean') continue
      expect(c.expect.why.length, c.id).toBeGreaterThan(10)
    }
  })

  it('after 가 before 와 다르다 (변경이 없으면 리뷰할 것이 없다)', () => {
    for (const c of CASES) {
      const changed = Object.values(c.files).some((f) => f.before !== f.after)
      expect(changed, c.id).toBe(true)
    }
  })

  it('돌릴 수 있는 케이스가 15~30개다 (P6 목표)', () => {
    expect(RUNNABLE.length).toBeGreaterThanOrEqual(15)
    expect(RUNNABLE.length).toBeLessThanOrEqual(30)
  })

  it('대조군이 전체의 20% 이상이다 (오탐율을 재려면 분모가 필요하다)', () => {
    expect(CLEAN_CASES.length / RUNNABLE.length).toBeGreaterThanOrEqual(0.2)
  })

  it('결함 케이스와 대조군이 모든 차원을 덮는다', () => {
    expect(new Set(DEFECT_CASES.map((c) => c.dimension)).size).toBeGreaterThanOrEqual(5)
    expect(new Set(CLEAN_CASES.map((c) => c.dimension)).size).toBeGreaterThanOrEqual(4)
  })
})
