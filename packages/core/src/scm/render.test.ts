import { describe, expect, it } from 'vitest'
import type { Finding } from '../finding.js'
import {
  FINDING_MARKER,
  findingMarker,
  readMarker,
  renderInlineComment,
  renderRateLimitComment,
  renderReviewFailedComment,
  renderWalkthrough,
  sortForDisplay,
  WALKTHROUGH_MARKER,
  walkthroughMarker,
} from './render.js'

const finding = (over: Partial<Finding> = {}): Finding => ({
  id: 'abc123def456',
  fingerprint: 'fp1',
  file: 'src/a.ts',
  lineStart: 10,
  lineEnd: 12,
  type: 'Potential issue',
  severity: 'major',
  category: 'functional correctness',
  effort: { effort: 'low', reward: 'high' },
  confidence: 0.9,
  verdict: 'CONFIRMED',
  shortSummary: '루프가 배열 끝을 넘는다',
  summary: '루프 조건이 `<=` 라 마지막 반복이 undefined 를 읽는다',
  failureScenario: 'sum([1,2,3]) 이 6 대신 NaN 을 반환한다',
  agentPrompt: '조건을 `i < xs.length` 로 되돌려라',
  provenance: { dimension: 'correctness' },
  ...over,
})

describe('마커', () => {
  it('워크스루 마커에 reviewKey 를 심는다', () => {
    // 이 마커가 멱등성의 전부다 — 재리뷰가 코멘트를 갱신할 수 있게 한다.
    const body = walkthroughMarker('repo:p1:c:r:e')
    expect(readMarker(body, WALKTHROUGH_MARKER)).toBe('repo:p1:c:r:e')
  })

  it('finding 마커에 id 를 심는다', () => {
    expect(readMarker(findingMarker('abc123'), FINDING_MARKER)).toBe('abc123')
  })

  it('마커가 없으면 undefined', () => {
    expect(readMarker('보통 코멘트', WALKTHROUGH_MARKER)).toBeUndefined()
  })

  it('다른 종류의 마커를 잘못 읽지 않는다', () => {
    expect(readMarker(findingMarker('x'), WALKTHROUGH_MARKER)).toBeUndefined()
  })

  it('HTML 주석이라 본문에 보이지 않는다', () => {
    expect(walkthroughMarker('k').startsWith('<!--')).toBe(true)
  })
})

describe('인라인 코멘트', () => {
  it('배지로 시작한다 (category + severity)', () => {
    const body = renderInlineComment(finding())
    expect(body.split('\n')[0]).toContain('🎯 Functional Correctness')
    expect(body.split('\n')[0]).toContain('🟠 Major')
  })

  it('type 과 effort 라벨을 싣는다', () => {
    const body = renderInlineComment(finding())
    expect(body).toContain('Potential issue')
    expect(body).toContain('quick win')
  })

  it('실패 시나리오를 반드시 싣는다', () => {
    // 사용자가 이 지적을 믿을지 판단하는 근거가 이것이다.
    const body = renderInlineComment(finding())
    expect(body).toContain('실패 시나리오')
    expect(body).toContain('NaN')
  })

  it('Prompt for AI Agents 블록이 기본으로 들어간다', () => {
    // enable_prompt_for_ai_agents 기본값이 true 다 (research/03). Autofix 의 전제.
    const body = renderInlineComment(finding())
    expect(body).toContain('🤖 Prompt for AI Agents')
    expect(body).toContain('조건을 `i < xs.length` 로 되돌려라')
  })

  it('끄면 그 블록만 빠진다', () => {
    const body = renderInlineComment(finding(), { promptForAiAgents: false })
    expect(body).not.toContain('Prompt for AI Agents')
    expect(body).toContain('실패 시나리오')
  })

  it('agentPrompt 가 비면 블록을 만들지 않는다', () => {
    expect(renderInlineComment(finding({ agentPrompt: '' }))).not.toContain('Prompt for AI Agents')
  })

  it('suggestion 을 코드 블록으로 렌더한다', () => {
    const body = renderInlineComment(finding(), { suggestion: '  for (let i = 0; i < n; i++) {' })
    expect(body).toContain('```suggestion')
    expect(body).toContain('for (let i = 0; i < n; i++)')
  })

  it('suggestion 끝 개행을 중복시키지 않는다', () => {
    const body = renderInlineComment(finding(), { suggestion: 'x\n' })
    expect(body).toContain('```suggestion\nx\n```')
  })

  it('suggestion 이 없으면 블록을 만들지 않는다', () => {
    expect(renderInlineComment(finding())).not.toContain('```suggestion')
  })

  it('finding 마커를 끝에 심는다', () => {
    const body = renderInlineComment(finding())
    expect(readMarker(body, FINDING_MARKER)).toBe('abc123def456')
  })

  it('출처와 판정을 남긴다', () => {
    const body = renderInlineComment(finding())
    expect(body).toContain('correctness')
    expect(body).toContain('CONFIRMED')
    expect(body).toContain('90%')
  })

  it('severity none 은 배지를 비운다', () => {
    const body = renderInlineComment(finding({ severity: 'none' }))
    // 빈 배지가 ' · ' 로 남지 않아야 한다
    expect(body.split('\n')[0]).toBe('**🎯 Functional Correctness**')
  })
})

describe('워크스루', () => {
  it('finding 이 없으면 그렇게 말한다', () => {
    const body = renderWalkthrough({ reviewKey: 'k', findings: [], files: ['a.ts'] })
    expect(body).toContain('찾지 못했다')
    expect(readMarker(body, WALKTHROUGH_MARKER)).toBe('k')
  })

  it('severity 별 개수와 표를 만든다', () => {
    const body = renderWalkthrough({
      reviewKey: 'k',
      findings: [finding(), finding({ id: 'b', severity: 'critical', file: 'src/b.ts' })],
      files: ['src/a.ts', 'src/b.ts'],
    })
    expect(body).toContain('🔴 Critical 1')
    expect(body).toContain('🟠 Major 1')
    expect(body).toContain('| 심각도 | 위치 | 내용 |')
    // critical 이 먼저 온다
    const rows = body.split('\n').filter((l) => l.startsWith('| 🔴') || l.startsWith('| 🟠'))
    expect(rows[0]).toContain('🔴')
  })

  it('표를 깨뜨리는 파이프를 이스케이프한다', () => {
    const body = renderWalkthrough({
      reviewKey: 'k',
      findings: [finding({ shortSummary: 'a | b 가 문제다' })],
      files: ['a.ts'],
    })
    expect(body).toContain('a \\| b')
  })

  it('제외된 파일 수와 정적분석 결과를 남긴다', () => {
    const body = renderWalkthrough({
      reviewKey: 'k',
      findings: [],
      files: ['a.ts'],
      excludedCount: 3,
      toolsRan: ['ruff', 'shellcheck'],
      diagnosticCount: 5,
    })
    expect(body).toContain('3개 파일 제외')
    expect(body).toContain('ruff, shellcheck')
    expect(body).toContain('진단 5개')
  })

  it('정적분석을 안 돌렸으면 그 줄을 만들지 않는다', () => {
    const body = renderWalkthrough({ reviewKey: 'k', findings: [], files: ['a.ts'] })
    expect(body).not.toContain('정적분석')
  })
})

describe('엔진 오류 코멘트', () => {
  it('리뷰가 돌지 않았음을 말하고, 코드 문제가 아니라고 밝힌다', () => {
    // 체크는 통과시키므로 이 코멘트가 유일한 신호다.
    const body = renderReviewFailedComment({ reviewKey: 'k' })
    expect(body).toContain('리뷰되지 않았다')
    expect(body).toContain('코드의 문제가 아니다')
    expect(body).toContain('@veriqo review')
  })

  it('오류 내용을 접어서 싣는다 — 본문이 오류로 덮이지 않게', () => {
    const body = renderReviewFailedComment({
      reviewKey: 'k',
      detail: '출력에서 JSON 을 찾지 못했다',
    })
    expect(body).toContain('<details>')
    expect(body).toContain('출력에서 JSON 을 찾지 못했다')
  })

  it('같은 워크스루 마커를 쓴다 — 나중에 성공한 리뷰가 덮어쓴다', () => {
    expect(readMarker(renderReviewFailedComment({ reviewKey: 'k' }), WALKTHROUGH_MARKER)).toBe('k')
  })
})

describe('레이트리밋 코멘트', () => {
  it('리뷰가 돌지 않았음을 명확히 말한다', () => {
    // 체크는 통과시키므로 이 코멘트가 유일한 권위 있는 신호다.
    const body = renderRateLimitComment({ reviewKey: 'k' })
    expect(body).toContain('리뷰되지 않았다')
    expect(body).toContain('통과로 표시되지만')
  })

  it('재시도 시점을 싣는다', () => {
    const body = renderRateLimitComment({ reviewKey: 'k', retryAfter: '2026-09-14 18:00' })
    expect(body).toContain('2026-09-14 18:00')
  })

  it('같은 워크스루 마커를 쓴다 (같은 코멘트를 갱신한다)', () => {
    expect(readMarker(renderRateLimitComment({ reviewKey: 'k' }), WALKTHROUGH_MARKER)).toBe('k')
  })
})

describe('표시 정렬', () => {
  it('severity 내림차순 → 파일 → 줄', () => {
    const sorted = sortForDisplay([
      finding({ id: '1', severity: 'minor', file: 'b.ts', lineStart: 1 }),
      finding({ id: '2', severity: 'critical', file: 'z.ts', lineStart: 9 }),
      finding({ id: '3', severity: 'minor', file: 'a.ts', lineStart: 5 }),
    ])
    expect(sorted.map((f) => f.id)).toEqual(['2', '3', '1'])
  })
})

describe('누가 썼는지 밝힌다', () => {
  /**
   * Veriqo 는 이미 인증된 `gh` 를 부르므로 코멘트가 **사용자 계정**으로
   * 올라간다 (ADR-0013). 워크스루에는 `## Veriqo 리뷰` 가 있지만 인라인
   * 코멘트에는 표시가 없어서 동료가 사람이 쓴 지적으로 읽었다.
   */
  it('인라인 코멘트에 Veriqo 표시가 있다', () => {
    const body = renderInlineComment(finding())
    expect(body).toContain('Veriqo')
  })

  it('워크스루에도 있다', () => {
    expect(
      renderWalkthrough({ reviewKey: 'k', findings: [], files: [], excludedCount: 0 }),
    ).toContain('Veriqo')
  })
})
