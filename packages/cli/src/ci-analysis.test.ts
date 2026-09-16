import type { FailingCheck, FileDiff, Finding } from '@veriqo/core'
import { describe, expect, it } from 'vitest'
import { ciFindings, mergeCiFindings } from './ci-analysis.js'

const file = (path: string): FileDiff => ({
  path,
  kind: 'modified',
  binary: false,
  hunks: [
    {
      oldStart: 1,
      oldCount: 20,
      newStart: 1,
      newCount: 20,
      heading: '',
      lines: [{ kind: 'add', text: 'x', newLine: 3 }],
    },
  ],
})

const check = (over: Partial<FailingCheck> = {}): FailingCheck => ({
  name: 'build',
  conclusion: 'failure',
  log: 'src/a.ts:3:1: error TS2304: Cannot find name x',
  own: false,
  ...over,
})

const run = (checks: FailingCheck[], paths = ['src/a.ts']) =>
  ciFindings({ checks, files: paths.map(file), patchId: 'p1' })

describe('CI finding 생성', () => {
  it('파일·라인을 짚는다 — 로그 덤프는 CI 탭을 보면 된다', () => {
    const f = run([check()])[0]
    expect(f).toMatchObject({ file: 'src/a.ts', lineStart: 3, lineEnd: 3 })
  })

  it('확신이 1이다 — 우리가 판단한 것이 아니라 CI 를 인용한 것이다', () => {
    expect(run([check()])[0]?.confidence).toBe(1)
    expect(run([check()])[0]?.verdict).toBe('CONFIRMED')
  })

  it('출처를 코멘트에 적는다', () => {
    const f = run([check()])[0]
    expect(f?.comment).toContain('CI 로그를 옮긴 것')
    expect(f?.provenance.dimension).toBe('ci')
  })

  it('warning 은 minor, error 는 major 다', () => {
    expect(run([check()])[0]?.severity).toBe('major')
    const w = run([check({ log: 'src/a.ts:3:1: warning 쓰지 않는 변수' })])[0]
    expect(w?.severity).toBe('minor')
  })

  it('우리 체크를 다시 지적하지 않는다 — 리뷰가 자기 자신을 지적하는 고리가 된다', () => {
    expect(run([check({ name: 'veriqo/review', own: true })])).toEqual([])
  })

  it('변경되지 않은 파일의 실패는 버린다 — 고칠 수 없는 곳에 코멘트가 생긴다', () => {
    expect(run([check({ log: 'vendor/x.ts:3:1: error x' })])).toEqual([])
  })

  it('체크 URL 을 코멘트에 넣는다', () => {
    const f = run([check({ url: 'https://example/run/1' })])[0]
    expect(f?.comment).toContain('https://example/run/1')
  })

  it('같은 오류는 같은 id 다 — 중복 코멘트가 억제된다', () => {
    const a = run([check()])[0]
    const b = run([check()])[0]
    expect(a?.id).toBe(b?.id)
  })

  it('다른 오류는 다른 id 다', () => {
    const a = run([check()])[0]
    const b = run([check({ log: 'src/a.ts:3:1: error TS9999: 다른 오류' })])[0]
    expect(a?.id).not.toBe(b?.id)
  })

  it('수정 지시문이 억제를 시키지 않는다', () => {
    expect(run([check()])[0]?.agentPrompt).toContain('Do not suppress')
  })

  it('여러 체크를 모은다', () => {
    const r = run([check(), check({ name: 'lint', log: 'src/a.ts:9:1: error 다른 것' })])
    expect(r).toHaveLength(2)
  })
})

describe('리뷰 finding 과 합치기', () => {
  const review = (over: Partial<Finding> = {}): Finding =>
    ({
      id: 'r1',
      fingerprint: 'rf1',
      file: 'src/a.ts',
      lineStart: 3,
      lineEnd: 3,
      type: 'Potential issue',
      severity: 'major',
      category: 'functional correctness',
      effort: { effort: 'low', reward: 'high' },
      confidence: 0.8,
      verdict: 'CONFIRMED',
      shortSummary: 's',
      summary: '타입이 맞지 않는다',
      failureScenario: 'f',
      agentPrompt: 'a',
      provenance: { dimension: 'correctness' },
      ...over,
    }) as Finding

  it('겹치지 않으면 둘 다 남긴다', () => {
    const r = mergeCiFindings([review({ lineStart: 20, lineEnd: 20 })], run([check()]))
    expect(r.merged).toHaveLength(2)
    expect(r.suppressed).toBe(0)
  })

  it('같은 줄이면 리뷰 쪽을 남긴다 — 왜 깨졌는지가 더 유용하다', () => {
    const r = mergeCiFindings([review()], run([check()]))
    expect(r.merged).toHaveLength(1)
    expect(r.merged[0]?.id).toBe('r1')
    expect(r.suppressed).toBe(1)
  })

  it('버리지 않고 CI 가 확인했다고 적는다', () => {
    const r = mergeCiFindings([review()], run([check()]))
    expect(r.merged[0]?.summary).toContain('CI')
    expect(r.merged[0]?.summary).toContain('build')
  })

  it('독립 확인이므로 확신을 올린다', () => {
    const r = mergeCiFindings([review({ confidence: 0.8 })], run([check()]))
    expect(r.merged[0]?.confidence).toBeGreaterThanOrEqual(0.95)
  })

  it('이미 높은 확신을 내리지 않는다', () => {
    const r = mergeCiFindings([review({ confidence: 0.99 })], run([check()]))
    expect(r.merged[0]?.confidence).toBe(0.99)
  })

  it('CI 가 없으면 리뷰를 그대로 둔다', () => {
    const r = mergeCiFindings([review()], [])
    expect(r.merged).toHaveLength(1)
    expect(r.merged[0]?.summary).toBe('타입이 맞지 않는다')
  })
})
