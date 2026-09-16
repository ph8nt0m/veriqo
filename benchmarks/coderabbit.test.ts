import type { Finding } from '@veriqo/core'
import { describe, expect, it } from 'vitest'
import {
  type CrFinding,
  compare,
  parseAgentLine,
  parseAgentOutput,
  severityHistogram,
} from './coderabbit.ts'

/**
 * `cr --agent` 출력 파서·대조 로직 테스트.
 *
 * 픽스처는 docs/research/04 에 기록한 **문서상** 스키마다. 실제 출력으로
 * 확인하지 않았으므로, 파서는 스키마가 달라도 원본을 잃지 않아야 한다.
 */

const finding = (over: Partial<Finding> = {}): Finding => ({
  id: 'v1',
  // `fingerprint` 는 `Finding` 의 필수 필드다 (ADR-0008 수락 판정이 쓴다).
  // 벤치마크는 패치를 가로지르지 않으므로 값 자체는 중요하지 않다.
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
  shortSummary: 's',
  summary: 'summary',
  failureScenario: 'fs',
  agentPrompt: 'ap',
  provenance: { dimension: 'correctness' },
  ...over,
})

const cr = (over: Partial<CrFinding> = {}): CrFinding => ({
  severity: 'major',
  file: 'src/a.ts',
  raw: {},
  ...over,
})

describe('--agent 출력 파싱', () => {
  it('finding 이벤트를 뽑는다', () => {
    const f = parseAgentLine(
      JSON.stringify({
        type: 'finding',
        severity: 'critical',
        fileName: 'src/a.ts',
        codegenInstructions: '고쳐라',
        suggestions: ['diff'],
      }),
    )
    expect(f?.severity).toBe('critical')
    expect(f?.file).toBe('src/a.ts')
    expect(f?.codegenInstructions).toBe('고쳐라')
  })

  it('finding 이 아닌 이벤트는 건너뛴다', () => {
    for (const type of ['review_context', 'status', 'heartbeat', 'complete', 'error']) {
      expect(parseAgentLine(JSON.stringify({ type }))).toBeUndefined()
    }
  })

  it('깨진 JSON·빈 줄을 무시한다', () => {
    expect(parseAgentLine('{잘못')).toBeUndefined()
    expect(parseAgentLine('')).toBeUndefined()
    expect(parseAgentLine('   ')).toBeUndefined()
  })

  it('알 수 없는 severity 는 unknown 으로 떨어진다', () => {
    const f = parseAgentLine(
      JSON.stringify({ type: 'finding', severity: 'blocker', fileName: 'a' }),
    )
    expect(f?.severity).toBe('unknown')
  })

  it('원본을 보존한다 (스키마가 문서와 달라도 잃지 않게)', () => {
    const parsed = parseAgentLine(JSON.stringify({ type: 'finding', fileName: 'a', 새필드: 42 }))
    if (parsed === undefined) throw new Error('파싱되어야 한다')
    expect((parsed.raw as { 새필드?: number }).새필드).toBe(42)
  })

  it('라인 필드명이 무엇이든 찾는다 (문서에 없어서 확인되지 않았다)', () => {
    for (const key of ['lineStart', 'startLine', 'line']) {
      const f = parseAgentLine(JSON.stringify({ type: 'finding', fileName: 'a', [key]: 7 }))
      expect(f?.lineStart, key).toBe(7)
    }
  })

  it('라인이 없으면 비워 둔다', () => {
    const f = parseAgentLine(JSON.stringify({ type: 'finding', fileName: 'a' }))
    expect(f?.lineStart).toBeUndefined()
  })

  it('여러 줄에서 finding 만 모은다', () => {
    const out = parseAgentOutput(
      [
        JSON.stringify({ type: 'review_context' }),
        JSON.stringify({ type: 'finding', fileName: 'a.ts', severity: 'minor' }),
        JSON.stringify({ type: 'heartbeat' }),
        JSON.stringify({ type: 'finding', fileName: 'b.ts', severity: 'major' }),
        JSON.stringify({ type: 'complete' }),
        '',
      ].join('\n'),
    )
    expect(out).toHaveLength(2)
    expect(out.map((f) => f.file)).toEqual(['a.ts', 'b.ts'])
  })
})

describe('결과 대조', () => {
  it('같은 파일·근접 라인을 짝으로 맞춘다', () => {
    const c = compare([finding()], [cr({ lineStart: 11, lineEnd: 11 })])
    expect(c.matched).toHaveLength(1)
    expect(c.veriqoOnly).toHaveLength(0)
    expect(c.coderabbitOnly).toHaveLength(0)
    expect(c.fileLevelMatches).toBe(0)
  })

  it('라인이 멀면 짝이 아니다', () => {
    const c = compare([finding()], [cr({ lineStart: 500, lineEnd: 500 })])
    expect(c.matched).toHaveLength(0)
    expect(c.veriqoOnly).toHaveLength(1)
    expect(c.coderabbitOnly).toHaveLength(1)
  })

  it('파일이 다르면 짝이 아니다', () => {
    const c = compare([finding()], [cr({ file: 'src/z.ts', lineStart: 10, lineEnd: 10 })])
    expect(c.matched).toHaveLength(0)
  })

  it('라인이 없으면 파일 단위로 맞추고 그 건수를 따로 센다', () => {
    const c = compare([finding()], [cr()])
    expect(c.matched).toHaveLength(1)
    // 느슨한 매칭이라는 사실이 리포트에 드러나야 한다.
    expect(c.fileLevelMatches).toBe(1)
  })

  it('정확한 짝이 느슨한 짝에 가로채이지 않는다', () => {
    // 라인 없는 CodeRabbit finding 이 먼저 와도, 라인이 맞는 쪽이 짝이 되어야 한다.
    const c = compare(
      [finding({ id: 'v1', lineStart: 10, lineEnd: 10 })],
      [cr({ severity: 'minor' }), cr({ severity: 'critical', lineStart: 10, lineEnd: 10 })],
    )
    expect(c.matched).toHaveLength(1)
    expect(c.matched[0]?.coderabbit.severity).toBe('critical')
    expect(c.fileLevelMatches).toBe(0)
  })

  it('하나의 finding 이 두 번 짝지어지지 않는다', () => {
    const c = compare(
      [finding({ id: 'v1' }), finding({ id: 'v2' })],
      [cr({ lineStart: 10, lineEnd: 12 })],
    )
    expect(c.matched).toHaveLength(1)
    expect(c.veriqoOnly).toHaveLength(1)
  })

  it('양쪽이 비어도 안전하다', () => {
    const c = compare([], [])
    expect(c.matched).toEqual([])
  })

  it('severity 분포를 센다', () => {
    const h = severityHistogram([cr(), cr(), cr({ severity: 'minor' })])
    expect(h.major).toBe(2)
    expect(h.minor).toBe(1)
  })
})
