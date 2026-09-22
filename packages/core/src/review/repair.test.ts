import { describe, expect, it } from 'vitest'
import type { FileDiff } from '../diff/parse.js'
import { type CandidateFinding, parseReviewOutput, repairCandidate } from './schema.js'

/**
 * 모양만 어긋난 후보를 고쳐서 살린다.
 *
 * 여기 들어오는 어긋남은 **전부 실측**이다 — 2026-09-22 하루에 리뷰 7건이
 * 실패했고 그중 3건이 "후보가 전부 스키마를 어겼다"였다. Devin 의 `-p` 모드에는
 * 제약 디코딩이 없어서 스키마는 부탁일 뿐이고, 모델은 비슷한 모양으로 흘러내린다.
 */

const candidate = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  file: 'src/a.ts',
  lineStart: 10,
  lineEnd: 12,
  snippet: 'return given === expected',
  type: 'Potential issue',
  severity: 'major',
  category: 'functional correctness',
  effort: { effort: 'low', reward: 'high' },
  confidence: 0.8,
  shortSummary: '타이밍 안전 비교가 사라졌다',
  summary: 'timingSafeEqual 이 === 로 바뀌었다',
  failureScenario: '공격자가 응답 시간 차이로 토큰을 한 바이트씩 알아낸다',
  agentPrompt: 'crypto.timingSafeEqual 로 되돌려라',
  ...over,
})

/** 스키마를 통과한 후보 하나를 돌려준다. 통과하지 못하면 이유와 함께 실패한다 */
const pass = (raw: Record<string, unknown>, files?: readonly FileDiff[]): CandidateFinding => {
  const parsed = parseReviewOutput({ findings: [raw] }, files === undefined ? {} : { files })
  expect(parsed.rejected.map((r) => r.reason)).toEqual([])
  const c = parsed.candidates[0]
  if (c === undefined) throw new Error('후보가 없다')
  return c
}

const diff = (path: string, lines: Array<[number, string]>): FileDiff => ({
  path,
  kind: 'modified',
  binary: false,
  hunks: [
    {
      oldStart: 1,
      oldCount: 0,
      newStart: lines[0]?.[0] ?? 1,
      newCount: lines.length,
      heading: '',
      lines: lines.map(([newLine, text]) => ({ kind: 'add' as const, text, newLine })),
    },
  ],
})

describe('어긋난 모양을 고친다', () => {
  it('lineRange "781-799" 를 lineStart·lineEnd 로 읽는다', () => {
    const raw = candidate({ lineRange: '781-799' })
    delete raw.lineStart
    delete raw.lineEnd
    const c = pass(raw)
    expect(c.lineStart).toBe(781)
    expect(c.lineEnd).toBe(799)
  })

  it('한 줄짜리 lineRange "62-62" 도 읽는다', () => {
    const raw = candidate({ lineRange: '62-62' })
    delete raw.lineStart
    delete raw.lineEnd
    const c = pass(raw)
    expect([c.lineStart, c.lineEnd]).toEqual([62, 62])
  })

  it('라인 번호가 문자열로 와도 고친다 — 판정이 아니라 표기다', () => {
    const c = pass(candidate({ lineStart: '10', lineEnd: '12' }))
    expect([c.lineStart, c.lineEnd]).toEqual([10, 12])
  })

  /** 실측: `"effort": "low"` 3건, `"effort": "trivial"` 1건 */
  it('effort 가 낱말 하나로 오면 2×2 매트릭스로 되돌린다', () => {
    const c = pass(candidate({ effort: 'low', severity: 'major' }))
    // 이득은 severity 에서 옮긴다 — major 는 고칠 값이 크다.
    expect(c.effort).toEqual({ effort: 'low', reward: 'high' })
  })

  it('낮은 severity 면 이득도 낮게 옮긴다', () => {
    const c = pass(candidate({ effort: 'trivial', severity: 'trivial' }))
    expect(c.effort).toEqual({ effort: 'low', reward: 'low' })
  })

  /** 실측: `"maintainability"`, `"maintainability/code quality"` */
  it('표기만 다른 category 를 정해진 값으로 옮긴다', () => {
    expect(pass(candidate({ category: 'maintainability' })).category).toBe(
      'maintainability and code quality',
    )
    expect(pass(candidate({ category: 'maintainability/code quality' })).category).toBe(
      'maintainability and code quality',
    )
  })

  it('낱말이 하나도 겹치지 않으면 옮기지 않는다 — 억지로 붙이면 분류가 틀어진다', () => {
    const parsed = parseReviewOutput({ findings: [candidate({ category: 'ui polish' })] })
    expect(parsed.candidates).toHaveLength(0)
    expect(parsed.rejected).toHaveLength(1)
  })

  it('스키마에 없는 필드는 버린다 — 하나 때문에 후보 전체가 버려졌다', () => {
    const c = pass(candidate({ lineRange: '10-12', impact: '크다', notes: ['x'] }))
    expect(c).not.toHaveProperty('impact')
    expect(c).not.toHaveProperty('notes')
    expect(c.lineStart).toBe(10)
  })

  it('선택 enum 은 값이 틀리면 뺀다 — 빼면 unknown 이고 severity 를 깎지 않는다', () => {
    const c = pass(candidate({ reachability: 'medium', exploitability: 'maybe' }))
    expect(c.reachability).toBeUndefined()
    expect(c.exploitability).toBeUndefined()
  })

  it('선택 enum 이 맞으면 그대로 둔다', () => {
    const c = pass(candidate({ reachability: 'external', exploitability: 'trivial' }))
    expect(c.reachability).toBe('external')
    expect(c.exploitability).toBe('trivial')
  })

  it('문자열이 아닌 선택 필드를 뺀다', () => {
    const c = pass(candidate({ linterSource: 42, ruleSource: { at: 'x' } }))
    expect(c.linterSource).toBeUndefined()
    expect(c.ruleSource).toBeUndefined()
  })

  it('고친 필드 수를 센다 — 조용히 고치지 않는다', () => {
    const raw = candidate({ lineRange: '5-7', effort: 'low', extra: 1 })
    delete raw.lineStart
    delete raw.lineEnd
    const parsed = parseReviewOutput({ findings: [raw] })
    expect(parsed.candidates).toHaveLength(1)
    expect(parsed.repaired).toBeGreaterThan(0)
  })

  it('고칠 것이 없으면 세지 않는다', () => {
    expect(parseReviewOutput({ findings: [candidate()] }).repaired).toBe(0)
  })
})

describe('지어내지는 않는다', () => {
  it('빠진 판정은 채우지 않는다 — 지어낸 판정이 머지 게이트를 움직인다', () => {
    for (const field of ['severity', 'confidence', 'failureScenario', 'category']) {
      const raw = candidate()
      delete raw[field]
      const parsed = parseReviewOutput({ findings: [raw] })
      expect(parsed.candidates, `${field} 가 없는데 통과했다`).toHaveLength(0)
    }
  })

  it('diff 가 없으면 빠진 스니펫을 만들어 내지 않는다', () => {
    const raw = candidate()
    delete raw.snippet
    expect(parseReviewOutput({ findings: [raw] }).candidates).toHaveLength(0)
  })
})

describe('diff 에 답이 있으면 읽어 온다', () => {
  const files = [
    diff('src/a.ts', [
      [10, 'const ok = given === expected'],
      [11, 'return ok'],
    ]),
    diff('src/b.ts', [[3, 'export const PORT = 8080']]),
  ]

  it('빠진 스니펫을 라인 번호로 읽어 온다', () => {
    const raw = candidate({ file: 'src/a.ts', lineStart: 10, lineEnd: 11 })
    delete raw.snippet
    const c = pass(raw, files)
    expect(c.snippet).toBe('const ok = given === expected\nreturn ok')
  })

  it('빠진 라인 번호를 스니펫으로 찾는다 — 모델이 적은 번호보다 정확하다', () => {
    const raw = candidate({ file: 'src/b.ts', snippet: 'export const PORT = 8080' })
    delete raw.lineStart
    delete raw.lineEnd
    const c = pass(raw, files)
    expect(c.lineStart).toBe(3)
  })

  it('스니펫을 담은 파일이 하나뿐이면 빠진 file 을 채운다', () => {
    const raw = candidate({ snippet: 'export const PORT = 8080' })
    delete raw.file
    delete raw.lineStart
    delete raw.lineEnd
    const c = pass(raw, files)
    expect(c.file).toBe('src/b.ts')
    expect(c.lineStart).toBe(3)
  })

  it('diff 에 없는 파일이면 만들어 내지 않는다', () => {
    const raw = candidate({ file: 'src/zzz.ts', lineStart: 1, lineEnd: 2 })
    delete raw.snippet
    expect(parseReviewOutput({ findings: [raw] }, { files }).candidates).toHaveLength(0)
  })
})

describe('감싸는 모양이 틀려도 받는다', () => {
  it('배열 하나만 내도 읽는다', () => {
    expect(parseReviewOutput([candidate()]).candidates).toHaveLength(1)
  })

  it('findings 에 객체 하나를 그대로 넣어도 읽는다', () => {
    expect(parseReviewOutput({ findings: candidate() }).candidates).toHaveLength(1)
  })

  it('그래도 아무것도 아닌 것은 거부한다', () => {
    expect(parseReviewOutput({ nope: 1 }).rejected).toHaveLength(1)
    expect(parseReviewOutput(null).rejected).toHaveLength(1)
  })
})

describe('repairCandidate 는 원본을 건드리지 않는다', () => {
  it('입력 객체를 그대로 둔다', () => {
    const raw = candidate({ lineRange: '5-7' })
    const before = JSON.stringify(raw)
    repairCandidate(raw)
    expect(JSON.stringify(raw)).toBe(before)
  })

  it('객체가 아니면 그대로 돌려준다', () => {
    expect(repairCandidate('x').value).toBe('x')
    expect(repairCandidate(null).value).toBe(null)
  })
})
