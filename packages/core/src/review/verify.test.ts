import { describe, expect, it } from 'vitest'
import { parseUnifiedDiff } from '../diff/parse.js'
import type { Finding } from '../finding.js'
import type { ContextPack } from '../prompt/assemble.js'
import { assemblePrompt, auditPrefix } from '../prompt/assemble.js'
import {
  applyVerdict,
  assembleVerifyPrompt,
  parseVerifyOutput,
  VERIFY_OUTPUT_SCHEMA,
  VERIFY_SYSTEM_PROMPT,
  VERIFY_VERDICTS,
  verifySuffix,
} from './verify.js'

const DIFF = parseUnifiedDiff(
  [
    'diff --git a/src/a.ts b/src/a.ts',
    'index 111..222 100644',
    '--- a/src/a.ts',
    '+++ b/src/a.ts',
    '@@ -10,3 +10,3 @@',
    ' const a = 1',
    '-const b = 2',
    '+const b = 3',
    '',
  ].join('\n'),
)

const pack: ContextPack = {
  files: DIFF,
  rules: [],
  referenceDocs: [],
  linterDiagnostics: [],
}

const finding = (over: Partial<Finding> = {}): Finding => ({
  id: 'f1',
  fingerprint: 'fp1',
  file: 'src/a.ts',
  lineStart: 10,
  lineEnd: 12,
  type: 'Potential issue',
  severity: 'major',
  category: 'functional correctness',
  effort: { effort: 'low', reward: 'high' },
  confidence: 0.8,
  verdict: 'PLAUSIBLE',
  shortSummary: '짧은 요약',
  summary: 'b 가 3 이면 하위 계산이 깨진다',
  failureScenario: 'b=3 일 때 나눗셈이 0 이 된다',
  agentPrompt: '되돌려라',
  provenance: { dimension: 'correctness' },
  ...over,
})

describe('검증 출력 스키마', () => {
  it('verdict 3값을 강제한다', () => {
    expect(VERIFY_OUTPUT_SCHEMA.properties.verdict.enum).toEqual([...VERIFY_VERDICTS])
    expect(VERIFY_VERDICTS).toContain('REJECTED')
  })

  it('rebuttal 이 필수다 (근거 없는 판정을 막는다)', () => {
    expect(VERIFY_OUTPUT_SCHEMA.required).toContain('rebuttal')
    expect(VERIFY_OUTPUT_SCHEMA.required).toContain('verdict')
  })

  it('정상 출력을 통과시킨다', () => {
    const r = parseVerifyOutput({ verdict: 'REJECTED', rebuttal: 'src/a.ts:5 에서 이미 막는다' })
    expect(r).toEqual({ verdict: 'REJECTED', rebuttal: 'src/a.ts:5 에서 이미 막는다' })
  })

  it('rebuttal 없는 출력을 거부한다', () => {
    const r = parseVerifyOutput({ verdict: 'CONFIRMED' })
    expect(r).toHaveProperty('error')
  })

  it('알 수 없는 verdict 를 거부한다', () => {
    expect(parseVerifyOutput({ verdict: 'MAYBE', rebuttal: 'x' })).toHaveProperty('error')
  })

  it('추가 필드를 거부한다', () => {
    expect(parseVerifyOutput({ verdict: 'CONFIRMED', rebuttal: 'x', 딴것: 1 })).toHaveProperty(
      'error',
    )
  })
})

describe('검증 프롬프트', () => {
  it('반증을 지시한다 (옹호가 아니다)', () => {
    expect(VERIFY_SYSTEM_PROMPT).toContain('틀렸음을 입증')
    expect(VERIFY_SYSTEM_PROMPT).toContain('옹호하지 마라')
  })

  it('반증 실패만으로 CONFIRMED 를 주지 말라고 못박는다', () => {
    // 이 구분이 Stage 2 의 존재 이유다. 없으면 전부 CONFIRMED 가 된다.
    expect(VERIFY_SYSTEM_PROMPT).toContain('반증에 실패했다는 이유만으로 CONFIRMED 를 주지 마라')
  })

  it('공개 함수는 그 자체가 진입점이라고 알려준다', () => {
    // 이 기준이 없으면 라이브러리 코드에서 CONFIRMED 가 나올 수 없고
    // 전부 PLAUSIBLE 이 되어 판정이 무의미해진다 (실측).
    expect(VERIFY_SYSTEM_PROMPT).toContain('공개(export) 함수는 그 자체가 진입점이다')
    expect(VERIFY_SYSTEM_PROMPT).toContain('main 이 없다')
  })

  it('타입·가드로 불가능하면 REJECTED 라고 못박는다', () => {
    // PLAUSIBLE 로 흘리면 기각률이 0 이 되어 검증이 일하지 않는다.
    expect(VERIFY_SYSTEM_PROMPT).toContain('REJECTED 다 (PLAUSIBLE 이 아니다)')
  })

  it('finding 이 프롬프트 마지막에 온다 (캐시 프리픽스 규율)', () => {
    const a = assembleVerifyPrompt(pack, finding())
    expect(a.full.endsWith(a.suffix)).toBe(true)
  })

  it('finding 이 달라도 프리픽스는 바이트 동일하다', () => {
    const a = assembleVerifyPrompt(pack, finding({ id: 'f1', summary: '주장 A' }))
    const b = assembleVerifyPrompt(pack, finding({ id: 'f2', summary: '주장 B' }))
    expect(a.prefixHash).toBe(b.prefixHash)
    expect(a.suffix).not.toBe(b.suffix)
  })

  it('리뷰어 프리픽스와는 다르다 (시스템 프롬프트가 다르다)', () => {
    const reviewer = assemblePrompt({
      systemPrompt: '너는 리뷰어다',
      pack,
      dimension: 'correctness',
    })
    const verifier = assembleVerifyPrompt(pack, finding())
    expect(verifier.prefixHash).not.toBe(reviewer.prefixHash)
  })

  it('주장과 실패 시나리오를 그대로 싣는다', () => {
    const s = verifySuffix(finding())
    expect(s).toContain('b 가 3 이면 하위 계산이 깨진다')
    expect(s).toContain('b=3 일 때 나눗셈이 0 이 된다')
    expect(s).toContain('src/a.ts:10-12')
  })

  it('룰 근거가 있으면 싣는다', () => {
    const s = verifySuffix(
      finding({ provenance: { dimension: 'project-rules', ruleSource: 'CLAUDE.md:12' } }),
    )
    expect(s).toContain('CLAUDE.md:12')
  })

  it('리뷰어의 추론을 싣지 않는다 (같은 오해를 반복하지 않게)', () => {
    // agentPrompt 는 리뷰어가 만든 수정 지시문이다. 검증자에게 주면 결론을 유도한다.
    const s = verifySuffix(finding({ agentPrompt: '이렇게 고쳐라 — 확실하다' }))
    expect(s).not.toContain('이렇게 고쳐라')
  })

  it('프리픽스 감사를 통과한다', () => {
    expect(auditPrefix(assembleVerifyPrompt(pack, finding()).auditable)).toEqual([])
  })
})

describe('검증자도 설정 언어를 따른다', () => {
  // rebuttal 은 CLI 에 찍히고 rejected_candidates 에 영구 저장되는 사용자 대면
  // 텍스트다. Stage 1 만 언어를 맞추면 한 리뷰 안에서 언어가 섞인다.
  it('language 를 검증 프롬프트에 반영한다', () => {
    const a = assembleVerifyPrompt(pack, finding(), { language: 'en-US' })
    expect(a.prefix).toContain('English')
  })

  it('language 가 없으면 지시를 넣지 않는다', () => {
    const a = assembleVerifyPrompt(pack, finding())
    expect(a.prefix).not.toContain('English')
  })

  it('언어가 다르면 프리픽스가 달라진다 (캐시가 섞이지 않는다)', () => {
    const ko = assembleVerifyPrompt(pack, finding(), { language: 'ko-KR' })
    const en = assembleVerifyPrompt(pack, finding(), { language: 'en-US' })
    expect(ko.prefixHash).not.toBe(en.prefixHash)
  })
})

describe('판정 반영', () => {
  it('REJECTED 는 게시 대상에서 빠진다', () => {
    expect(applyVerdict(finding(), { verdict: 'REJECTED', rebuttal: '이미 막힘' })).toBeUndefined()
  })

  it('CONFIRMED 를 finding 에 반영한다', () => {
    const out = applyVerdict(finding(), {
      verdict: 'CONFIRMED',
      rebuttal: '반증 실패',
      reachablePath: 'handler → sum',
    })
    expect(out?.verdict).toBe('CONFIRMED')
    expect(out?.provenance.verifiedBy).toBe('adversarial')
  })

  it('PLAUSIBLE 을 유지한다', () => {
    expect(
      applyVerdict(finding(), { verdict: 'PLAUSIBLE', rebuttal: '경로 미확정' })?.verdict,
    ).toBe('PLAUSIBLE')
  })

  it('원래 provenance 를 보존한다', () => {
    const out = applyVerdict(
      finding({ provenance: { dimension: 'security', ruleSource: 'r.md' } }),
      {
        verdict: 'CONFIRMED',
        rebuttal: 'x',
      },
    )
    expect(out?.provenance.dimension).toBe('security')
    expect(out?.provenance.ruleSource).toBe('r.md')
  })
})
