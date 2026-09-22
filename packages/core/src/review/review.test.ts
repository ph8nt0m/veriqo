import { describe, expect, it } from 'vitest'
import { CATEGORIES, FINDING_TYPES, type Finding, SEVERITIES } from '../finding.js'
import { languageInstruction } from './language.js'
import { renderJson, renderText, severityCounts, sortFindings } from './render.js'
import type { ReviewResult } from './run.js'
import { configHash, findingToRow, rowToFinding, systemPrompt } from './run.js'
import {
  type CandidateFinding,
  parseReviewOutput,
  REVIEW_OUTPUT_SCHEMA,
  toFinding,
} from './schema.js'

const candidate = (over: Partial<CandidateFinding> = {}): CandidateFinding => ({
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
  failureScenario: '공격자가 응답 시간 차이로 토큰을 한 바이트씩 알아낼 수 있다',
  agentPrompt: 'crypto.timingSafeEqual 로 되돌려라',
  ...over,
})

describe('구조화 출력 스키마', () => {
  it('enum 이 finding.ts 와 갈리지 않는다', () => {
    // 하드코딩하면 한쪽만 고쳐질 수 있다. 스키마가 배열을 그대로 참조하는지 본다.
    const props = REVIEW_OUTPUT_SCHEMA.properties.findings.items.properties
    expect(props.type.enum).toEqual([...FINDING_TYPES])
    expect(props.severity.enum).toEqual([...SEVERITIES])
    expect(props.category.enum).toEqual([...CATEGORIES])
  })

  it('failureScenario 가 필수다 (ADR-0004 의 소음 차단 장치)', () => {
    const required = REVIEW_OUTPUT_SCHEMA.properties.findings.items.required
    expect(required).toContain('failureScenario')
    expect(required).toContain('snippet')
  })

  /**
   * `agentPrompt` 는 **선택이다.**
   *
   * Autofix 가 읽는 지시문인데(ADR-0018 Part 1), Autofix 는 사람이 워크스루의
   * 체크박스를 눌러야 돈다. 실측으로 finding 989개가 쌓이는 동안 누른 적이 **0회**이고
   * (`accepted_ai_fix` 0건, 프로덕션 로그에 흔적 0건), 그 사이 finding 마다 지시문을
   * 쓰느라 출력이 늘었다 — 출력 토큰이 곧 리뷰 시간이다 (약 37 tok/s).
   *
   * 없으면 Autofix 가 그 finding 을 건너뛰고 그렇게 보고한다 (`noopReport`) — 조용히
   * 깨지지 않는다. 쓰는 사람이 생기면 그때 되돌리면 된다.
   */
  it('agentPrompt 는 필수가 아니다 — 쓰지 않는 기능의 값을 리뷰마다 내지 않는다', () => {
    const required = REVIEW_OUTPUT_SCHEMA.properties.findings.items.required
    expect(required).not.toContain('agentPrompt')
    const bad = candidate()
    delete (bad as { agentPrompt?: string }).agentPrompt
    const parsed = parseReviewOutput({ findings: [bad] })
    expect(parsed.candidates).toHaveLength(1)
    // 빈 문자열로 승격된다. 렌더는 빈 값이면 블록을 싣지 않는다.
    expect(
      toFinding(parsed.candidates[0] as CandidateFinding, { patchId: 'p', dimension: 'd' })
        .agentPrompt,
    ).toBe('')
  })

  it('추가 필드를 금지한다', () => {
    expect(REVIEW_OUTPUT_SCHEMA.additionalProperties).toBe(false)
    expect(REVIEW_OUTPUT_SCHEMA.properties.findings.items.additionalProperties).toBe(false)
  })
})

describe('출력 파싱', () => {
  it('정상 출력을 통과시킨다', () => {
    const parsed = parseReviewOutput({ findings: [candidate()] })
    expect(parsed.candidates).toHaveLength(1)
    expect(parsed.rejected).toHaveLength(0)
  })

  it('빈 findings 는 정상이다 (결함이 없을 수 있다)', () => {
    const parsed = parseReviewOutput({ findings: [] })
    expect(parsed.candidates).toEqual([])
    expect(parsed.rejected).toEqual([])
  })

  /**
   * 실측 (2026-09-21, acme-infra#132): 모델이 결함 하나를 찾았는데 `shortSummary` 가
   * 60자를 넘겨 그 후보가 버려졌고, 후보가 그것뿐이라 리뷰 전체가 실패했다 — 14.4분을
   * 쓰고 결과를 통째로 버렸다.
   */
  it('글자 수만 넘긴 요약은 잘라서 살린다 — 판정이 아니라 다듬기다', () => {
    const long = '가'.repeat(120)
    const parsed = parseReviewOutput({ findings: [candidate({ shortSummary: long })] })
    expect(parsed.candidates).toHaveLength(1)
    expect(parsed.rejected).toHaveLength(0)
    expect(parsed.clamped).toBe(1)
    const cut = parsed.candidates[0]?.shortSummary ?? ''
    expect(cut.length).toBeLessThanOrEqual(60)
    // 잘렸다는 것이 보인다.
    expect(cut.endsWith('…')).toBe(true)
  })

  it('판정 필드가 빠진 것은 여전히 거부한다 — 지어낸 판정이 게이트를 움직인다', () => {
    const bad = candidate({ shortSummary: 'x'.repeat(100) })
    delete (bad as { severity?: string }).severity
    const parsed = parseReviewOutput({ findings: [bad] })
    expect(parsed.candidates).toHaveLength(0)
    expect(parsed.rejected).toHaveLength(1)
  })

  it('자를 것이 없으면 세지 않는다', () => {
    expect(parseReviewOutput({ findings: [candidate()] }).clamped).toBe(0)
  })

  it('failureScenario 가 없는 finding 을 거부한다', () => {
    const bad = candidate()
    delete (bad as { failureScenario?: string }).failureScenario
    const parsed = parseReviewOutput({ findings: [bad] })
    expect(parsed.candidates).toHaveLength(0)
    expect(parsed.rejected[0]?.reason).toContain('failureScenario')
  })

  it('하나가 깨져도 나머지는 살린다', () => {
    const bad = candidate({ file: 'src/b.ts' })
    delete (bad as { failureScenario?: string }).failureScenario
    const parsed = parseReviewOutput({
      findings: [candidate(), bad, candidate({ severity: 'minor' })],
    })
    expect(parsed.candidates).toHaveLength(2)
    expect(parsed.rejected).toHaveLength(1)
  })

  it('enum 밖의 severity 를 거부한다', () => {
    const parsed = parseReviewOutput({ findings: [candidate({ severity: 'blocker' as never })] })
    expect(parsed.candidates).toHaveLength(0)
  })

  it('판정 필드는 강제 변환하지 않는다 (문자열 "0.8" 은 확신이 아니다)', () => {
    // 라인 번호는 고친다(`repair.test.ts`) — diff 에 답이 있고 판정이 아니다.
    // 반면 확신·심각도는 모델이 내린 판정이라, 읽지 못했으면 읽지 못한 것이다.
    const parsed = parseReviewOutput({ findings: [candidate({ confidence: '0.8' as never })] })
    expect(parsed.candidates).toHaveLength(0)
  })

  it('최상위 구조가 깨지면 전부 거부한다', () => {
    expect(parseReviewOutput({ nope: 1 }).rejected).toHaveLength(1)
    expect(parseReviewOutput(undefined).rejected).toHaveLength(1)
    expect(parseReviewOutput('문자열').rejected).toHaveLength(1)
  })

  it('shortSummary 60자 초과는 잘라서 60자 안에 맞춘다 (대시보드 컴팩트 뷰가 깨지지 않게)', () => {
    // 예전에는 거부했다. 그러면 결함 하나를 60자 상한 때문에 잃는다 — 뷰를 지키려고
    // 리뷰를 버리는 셈이었다. 잘라도 컴팩트 뷰는 지켜진다.
    const parsed = parseReviewOutput({ findings: [candidate({ shortSummary: 'ㄱ'.repeat(61) })] })
    expect(parsed.candidates).toHaveLength(1)
    expect((parsed.candidates[0]?.shortSummary ?? '').length).toBeLessThanOrEqual(60)
  })
})

describe('후보 → Finding 승격', () => {
  it('id 를 patchId 로 계산한다 (모델이 정하지 않는다)', () => {
    const a = toFinding(candidate(), { patchId: 'p1', dimension: 'correctness' })
    const b = toFinding(candidate(), { patchId: 'p2', dimension: 'correctness' })
    expect(a.id).not.toBe(b.id)
    expect(a.id).toHaveLength(32)
  })

  it('같은 스니펫이면 라인이 밀려도 같은 id 다', () => {
    const a = toFinding(candidate({ lineStart: 10, lineEnd: 12 }), {
      patchId: 'p1',
      dimension: 'correctness',
    })
    const b = toFinding(candidate({ lineStart: 80, lineEnd: 82 }), {
      patchId: 'p1',
      dimension: 'correctness',
    })
    expect(a.id).toBe(b.id)
  })

  it('검증 전에는 PLAUSIBLE 이다 (ADR-0004 Stage 2 가 CONFIRMED 를 준다)', () => {
    expect(toFinding(candidate(), { patchId: 'p', dimension: 'correctness' }).verdict).toBe(
      'PLAUSIBLE',
    )
  })

  it('dimension 을 provenance 에 넣는다', () => {
    const f = toFinding(candidate(), { patchId: 'p', dimension: 'security' })
    expect(f.provenance.dimension).toBe('security')
  })

  it('보안 finding 은 도달 불가면 severity 를 내린다 (ADR-0021)', () => {
    const f = toFinding(
      candidate({
        category: 'security and privacy',
        severity: 'critical',
        reachability: 'unreachable',
      }),
      { patchId: 'p', dimension: 'security' },
    )
    expect(f.severity).toBe('minor')
  })

  it('보안이 아닌 finding 의 severity 는 조정하지 않는다', () => {
    const f = toFinding(candidate({ severity: 'critical', reachability: 'unreachable' }), {
      patchId: 'p',
      dimension: 'correctness',
    })
    expect(f.severity).toBe('critical')
  })
})

describe('DB 행 왕복', () => {
  it('Finding → 행 → Finding 이 값을 잃지 않는다', () => {
    const f = toFinding(
      candidate({
        suggestedPatch: '--- a\n+++ b\n',
        comment: '설명',
        estimatedReviewMinutes: 3,
        reachability: 'external',
        exploitability: 'trivial',
        category: 'security and privacy',
      }),
      { patchId: 'p', dimension: 'security' },
    )
    expect(rowToFinding(findingToRow(f, 1))).toEqual(f)
  })

  it('옵셔널이 없으면 행에서 null, 다시 읽으면 없음이다', () => {
    const f = toFinding(candidate(), { patchId: 'p', dimension: 'correctness' })
    const row = findingToRow(f, 1)
    expect(row.suggestedPatch).toBeNull()
    expect(rowToFinding(row)).not.toHaveProperty('suggestedPatch')
  })

  it('confidence 를 permille 정수로 저장한다 (SQLite 에 실수를 넣지 않는다)', () => {
    const f = toFinding(candidate({ confidence: 0.825 }), { patchId: 'p', dimension: 'c' })
    expect(findingToRow(f, 1).confidence).toBe(825)
    expect(rowToFinding(findingToRow(f, 1)).confidence).toBeCloseTo(0.825)
  })
})

describe('configHash', () => {
  it('리뷰 결과에 영향 없는 설정은 해시를 바꾸지 않는다', () => {
    // 캐시가 쓸데없이 깨지면 매번 Opus 를 다시 돌리게 된다.
    const a = configHash({ reviews: { path_filters: ['!dist/**'] } })
    const b = configHash({ reviews: { path_filters: ['!dist/**'] }, early_access: true })
    expect(a).toBe(b)
  })

  it('path_instructions 가 바뀌면 해시가 바뀐다', () => {
    const a = configHash({ reviews: { path_instructions: [{ path: 'a/**', instructions: 'x' }] } })
    const b = configHash({ reviews: { path_instructions: [{ path: 'a/**', instructions: 'y' }] } })
    expect(a).not.toBe(b)
  })
})

describe('설정을 프롬프트에 반영한다', () => {
  it('language 를 출력 언어 지시로 바꾼다', () => {
    // 설정에 있고 configHash 에도 들어가는데 프롬프트에 없으면 설정이 거짓말이 된다.
    expect(languageInstruction('ko-KR')).toContain('한국어')
    expect(languageInstruction('ko')).toContain('한국어')
    expect(languageInstruction('en-GB')).toContain('English')
    expect(languageInstruction('ja')).toContain('日本語')
  })

  it('이름을 모르는 코드는 그대로 넘긴다', () => {
    expect(languageInstruction('is-IS')).toContain('is-IS')
  })

  it('language 가 없으면 지시하지 않는다', () => {
    expect(languageInstruction(undefined)).toBeUndefined()
    expect(languageInstruction('')).toBeUndefined()
  })

  it('시스템 프롬프트에 언어와 어조가 들어간다', () => {
    const p = systemPrompt({ language: 'ko-KR', tone_instructions: '간결하게 말해라' })
    expect(p).toContain('한국어')
    expect(p).toContain('간결하게 말해라')
  })

  it('설정이 비면 기본 프롬프트만 쓴다', () => {
    const p = systemPrompt({})
    expect(p).not.toContain('어조 지시')
    expect(p).toContain('실패 시나리오')
  })

  it('언어가 프롬프트를 바꾸므로 configHash 도 바뀐다', () => {
    // 언어가 캐시 키에 없으면 한국어 결과가 영어 요청에 재사용된다.
    expect(configHash({ language: 'ko-KR' })).not.toBe(configHash({ language: 'en-US' }))
  })
})

const finding = (over: Partial<Finding> = {}): Finding => ({
  ...toFinding(candidate(), { patchId: 'p', dimension: 'correctness' }),
  ...over,
})

const result = (over: Partial<ReviewResult> = {}): ReviewResult => ({
  reviewId: 1,
  patchId: 'p1',
  reviewKey: 'r:p1:c:r:e',
  fromCache: false,
  files: ['src/a.ts'],
  excluded: [],
  findings: [],
  held: [],
  rejectedCount: 0,
  verifyRejectedCount: 0,
  confirmedCount: 0,
  usage: { inputTokens: 10, outputTokens: 20, cacheReadTokens: 30, costUsd: 0.5 },
  ...over,
})

describe('렌더러', () => {
  it('severity 내림차순으로 정렬한다', () => {
    const sorted = sortFindings([
      finding({ id: '1', severity: 'minor' }),
      finding({ id: '2', severity: 'critical' }),
      finding({ id: '3', severity: 'major' }),
    ])
    expect(sorted.map((f) => f.severity)).toEqual(['critical', 'major', 'minor'])
  })

  it('같은 severity 면 파일·줄 순이다', () => {
    const sorted = sortFindings([
      finding({ id: '1', file: 'b.ts', lineStart: 5 }),
      finding({ id: '2', file: 'a.ts', lineStart: 9 }),
      finding({ id: '3', file: 'a.ts', lineStart: 2 }),
    ])
    expect(sorted.map((f) => `${f.file}:${f.lineStart}`)).toEqual(['a.ts:2', 'a.ts:9', 'b.ts:5'])
  })

  it('실패 시나리오를 항상 보여준다', () => {
    const text = renderText(result({ findings: [finding()] }))
    expect(text).toContain('실패 시나리오:')
    expect(text).toContain('한 바이트씩')
  })

  it('배지를 CodeRabbit 어휘로 낸다', () => {
    const text = renderText(result({ findings: [finding({ severity: 'major' })] }))
    expect(text).toContain('🎯 Functional Correctness')
    expect(text).toContain('🟠 Major')
    expect(text).toContain('quick win')
  })

  it('색을 끄면 ANSI 를 넣지 않는다', () => {
    const text = renderText(result({ findings: [finding()] }), { color: false })
    // biome-ignore lint/suspicious/noControlCharactersInRegex: ANSI 이스케이프 부재를 검사한다
    expect(/\x1b\[/.test(text)).toBe(false)
  })

  it('색을 켜면 ANSI 를 넣는다', () => {
    const text = renderText(result({ findings: [finding()] }), { color: true })
    // biome-ignore lint/suspicious/noControlCharactersInRegex: ANSI 이스케이프 존재를 검사한다
    expect(/\x1b\[/.test(text)).toBe(true)
  })

  it('finding 이 없으면 그렇다고 말한다', () => {
    expect(renderText(result())).toContain('결함을 찾지 못했다')
  })

  it('캐시 재사용을 표시한다', () => {
    expect(renderText(result({ fromCache: true }))).toContain('(캐시)')
  })

  it('한 줄짜리는 범위로 쓰지 않는다', () => {
    const text = renderText(result({ findings: [finding({ lineStart: 7, lineEnd: 7 })] }))
    expect(text).toContain('src/a.ts:7')
    expect(text).not.toContain('src/a.ts:7-7')
  })

  it('드라이런은 프롬프트를 그대로 낸다', () => {
    const text = renderText(
      result({
        prompts: [{ dimension: 'correctness', prefixHash: 'abc123', full: '프롬프트 전문' }],
      }),
    )
    expect(text).toContain('드라이런')
    expect(text).toContain('프롬프트 전문')
    expect(text).toContain('abc123')
  })

  it('JSON 출력이 파싱 가능하고 정렬된 findings 를 담는다', () => {
    const json = renderJson(
      result({
        findings: [
          finding({ id: '1', severity: 'minor' }),
          finding({ id: '2', severity: 'critical' }),
        ],
      }),
    )
    const parsed = JSON.parse(json) as { findings: Finding[]; usage: { costUsd: number } }
    expect(parsed.findings[0]?.severity).toBe('critical')
    expect(parsed.usage.costUsd).toBe(0.5)
  })

  it('severity 별 개수를 센다', () => {
    const counts = severityCounts([
      finding({ id: '1', severity: 'major' }),
      finding({ id: '2', severity: 'major' }),
      finding({ id: '3', severity: 'info' }),
    ])
    expect(counts.major).toBe(2)
    expect(counts.info).toBe(1)
    expect(counts.critical).toBe(0)
  })
})
