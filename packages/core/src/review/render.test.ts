import { describe, expect, it } from 'vitest'
import type { Finding } from '../finding.js'
import { renderJson, renderText } from './render.js'

describe('JSON 출력의 보류 목록', () => {
  /**
   * 게이트는 **확신이 낮다는 이유로 접는 것**이지 틀렸다고 판정한 것이 아니다.
   * 실제로 보류가 전부 진짜 결함이었던 적이 있고(plan.md P11), 그래서
   * "보류를 버리지 않는다"가 설계다.
   *
   * 그런데 `--json` 이 `held` 를 안 실어서 **기계로 읽는 쪽에서는 보류가
   * 존재하지 않는 것과 구별되지 않았다.** stderr 에 개수만 찍혔다.
   * CodeRabbit 실측 비교 중에 발견했다 — 보류에 무엇이 있는지 볼 수 없어서
   * 비교 자체를 완결하지 못할 뻔했다.
   */
  const f = (over: Partial<Finding> = {}): Finding => ({
    id: 'a'.repeat(32),
    fingerprint: 'fp',
    file: 'src/a.ts',
    lineStart: 1,
    lineEnd: 1,
    type: 'Potential issue',
    severity: 'minor',
    category: 'functional correctness',
    effort: { effort: 'low', reward: 'high' },
    confidence: 0.6,
    verdict: 'PLAUSIBLE',
    shortSummary: '요약',
    summary: '설명',
    failureScenario: '시나리오',
    agentPrompt: '고쳐라',
    provenance: { dimension: 'correctness' },
    ...over,
  })

  const parse = (r: Parameters<typeof renderJson>[0]) => JSON.parse(renderJson(r))

  const result = (over: Record<string, unknown> = {}) => ({
    reviewId: 1,
    patchId: 'p',
    reviewKey: 'k',
    fromCache: false,
    files: ['src/a.ts'],
    excluded: [],
    findings: [],
    held: [],
    rejectedCount: 0,
    verifyRejectedCount: 0,
    confirmedCount: 0,
    usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0 },
    ...over,
  })

  it('보류를 이유와 함께 싣는다', () => {
    const out = parse(
      result({ held: [{ finding: f(), reason: '확신 60% 가 임계 70% 미만' }] }) as never,
    )
    expect(out.held).toHaveLength(1)
    expect(out.held[0].finding.shortSummary).toBe('요약')
    expect(out.held[0].reason).toContain('임계')
  })

  it('보류가 없으면 빈 배열이다 — 필드 자체는 늘 있다', () => {
    // 필드를 빼면 "보류 0" 과 "이 버전은 보류를 모른다" 가 구별되지 않는다.
    expect(parse(result() as never).held).toEqual([])
  })

  it('게시와 보류를 섞지 않는다', () => {
    const posted = f({ id: 'b'.repeat(32), shortSummary: '게시된 것' })
    const out = parse(
      result({
        findings: [posted],
        held: [{ finding: f(), reason: '보류 이유' }],
      }) as never,
    )
    expect(out.findings).toHaveLength(1)
    expect(out.findings[0].shortSummary).toBe('게시된 것')
    expect(out.held).toHaveLength(1)
  })

  it('여러 보류에 각자의 이유가 붙는다', () => {
    const out = parse(
      result({
        held: [
          { finding: f({ id: 'c'.repeat(32) }), reason: '이유 A' },
          { finding: f({ id: 'd'.repeat(32), severity: 'major' }), reason: '이유 B' },
        ],
      }) as never,
    )
    const byReason = Object.fromEntries(
      out.held.map((h: { finding: { id: string }; reason: string }) => [h.finding.id, h.reason]),
    )
    expect(byReason['c'.repeat(32)]).toBe('이유 A')
    expect(byReason['d'.repeat(32)]).toBe('이유 B')
  })
})

describe('사용량 줄', () => {
  /**
   * Devin CLI 는 토큰·비용을 알려 주지 않는다. 그것을 `입력 0 · $0.0000` 으로
   * 찍으면 "공짜였다"로 읽힌다 — 모름이 0 이 되면 안 된다.
   */
  const base = {
    reviewId: 1,
    patchId: 'p',
    reviewKey: 'k',
    fromCache: false,
    files: ['src/a.ts'],
    excluded: [],
    findings: [],
    held: [],
    rejectedCount: 0,
    verifyRejectedCount: 0,
    confirmedCount: 0,
  }
  const usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0 }

  it('모르면 0 을 찍지 않는다', () => {
    const out = renderText({ ...base, usage: { ...usage, unknown: true } } as never)
    expect(out).toContain('사용량 모름')
    expect(out).not.toContain('$0.0000')
  })

  it('일부만 알면 아는 만큼 찍고 모자라다고 적는다', () => {
    const out = renderText({
      ...base,
      usage: { ...usage, inputTokens: 5, outputTokens: 50, costUsd: 0.01, unknown: true },
    } as never)
    expect(out).toContain('입력 5')
    expect(out).toContain('사용량을 알려 주지 않았다')
  })

  it('알면 그대로 찍는다', () => {
    const out = renderText({ ...base, usage: { ...usage, inputTokens: 5 } } as never)
    expect(out).toContain('입력 5')
    expect(out).not.toContain('모름')
  })
})
