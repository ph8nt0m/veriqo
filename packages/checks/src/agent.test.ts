import { parseUnifiedDiff } from '@veriqo/core'
import { describe, expect, it } from 'vitest'
import {
  AGENT_CONSTRAINTS,
  type AgentVerdict,
  BUILTIN_PROMPTS,
  buildCheckPrompt,
  CHECK_SCHEMA,
  enabledChecks,
  type PrContext,
  statusFromVerdict,
  toCheckResult,
  validateCustomChecks,
} from './agent.js'
import type { CustomCheck } from './types.js'

const pr = (over: Partial<PrContext> = {}): PrContext => ({
  title: '대시보드 티어 A 추가',
  description: '설명',
  linkedIssues: [],
  files: parseUnifiedDiff(
    [
      'diff --git a/src/a.ts b/src/a.ts',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -1 +1 @@',
      '+x',
    ].join('\n'),
  ),
  ...over,
})

describe('판정 → 상태', () => {
  const v = (status: AgentVerdict['status']): AgentVerdict => ({ status, explanation: 'e' })

  it('위반은 모드가 강도를 정한다', () => {
    expect(statusFromVerdict(v('violated'), 'error')).toBe('error')
    expect(statusFromVerdict(v('violated'), 'warning')).toBe('warning')
  })

  it('통과는 모드와 무관하다', () => {
    expect(statusFromVerdict(v('passed'), 'error')).toBe('passed')
  })

  it('inconclusive 를 모드로 승격하지 않는다', () => {
    // 모드는 위반의 강도를 정하는 것이지, 판정하지 못한 것을 위반으로
    // 만드는 장치가 아니다.
    expect(statusFromVerdict(v('inconclusive'), 'error')).toBe('inconclusive')
  })
})

describe('스키마', () => {
  it('3값을 받는다 — 억지로 고르게 하지 않는다', () => {
    expect(CHECK_SCHEMA.properties.status.enum).toEqual(['passed', 'violated', 'inconclusive'])
  })

  it('추가 필드를 막는다', () => {
    expect(CHECK_SCHEMA.additionalProperties).toBe(false)
  })

  it('설명은 필수다 — 근거 없는 판정을 스키마로 막는다', () => {
    expect(CHECK_SCHEMA.required).toContain('explanation')
    expect(CHECK_SCHEMA.required).not.toContain('resolution')
  })
})

describe('제약 복제', () => {
  it('여섯 가지를 모두 프롬프트에 싣는다', () => {
    // 못 하는 일을 시도하다 inconclusive 를 내는 것보다 미리 아는 편이 낫다.
    expect(AGENT_CONSTRAINTS).toHaveLength(6)
    const p = buildCheckPrompt({ objective: 'o', instructions: 'i', pr: pr() })
    for (const c of AGENT_CONSTRAINTS) expect(p, c).toContain(c)
  })

  it('allow_build 를 켜면 테스트 금지만 빠진다', () => {
    const p = buildCheckPrompt({ objective: 'o', instructions: 'i', pr: pr(), allowBuild: true })
    expect(p).not.toContain('테스트 스위트를 실행할 수 없다')
    // 나머지는 그대로다 — 옵트인은 테스트 실행 하나만 연다.
    expect(p).toContain('리포의 임의 코드를 실행할 수 없다')
  })

  it('기본은 금지다', () => {
    const p = buildCheckPrompt({ objective: 'o', instructions: 'i', pr: pr() })
    expect(p).toContain('테스트 스위트를 실행할 수 없다')
  })
})

describe('프롬프트', () => {
  it('변하지 않는 것을 앞에 둔다 — 캐시 프리픽스', () => {
    const p = buildCheckPrompt({ objective: '기준', instructions: 'i', pr: pr() })
    expect(p.indexOf('할 수 없는 것')).toBeLessThan(p.indexOf('## PR'))
    expect(p.indexOf('## 기준')).toBeLessThan(p.indexOf('## PR'))
  })

  it('추측 대신 inconclusive 를 쓰라고 말한다', () => {
    const p = buildCheckPrompt({ objective: 'o', instructions: 'i', pr: pr() })
    expect(p).toContain('추측하지 말고')
    expect(p).toContain('근거 없는 통과는')
  })

  it('리뷰가 아니라고 못 박는다', () => {
    // 안 쓰면 모델이 리뷰를 다시 하고 결과가 체크 테이블에 섞인다.
    expect(buildCheckPrompt({ objective: 'o', instructions: 'i', pr: pr() })).toContain(
      '코드 리뷰가 아니다',
    )
  })

  it('빈 설명을 그렇게 표시한다', () => {
    const p = buildCheckPrompt({ objective: 'o', instructions: 'i', pr: pr({ description: '  ' }) })
    expect(p).toContain('(비어 있음)')
  })

  it('템플릿이 있으면 싣는다', () => {
    const p = buildCheckPrompt({
      objective: 'o',
      instructions: 'i',
      pr: pr({ template: '## 무엇을\n## 왜' }),
    })
    expect(p).toContain('PR 템플릿')
    expect(p).toContain('## 왜')
  })

  it('템플릿이 없으면 섹션을 만들지 않는다', () => {
    expect(buildCheckPrompt({ objective: 'o', instructions: 'i', pr: pr() })).not.toContain(
      'PR 템플릿',
    )
  })

  it('링크된 이슈를 본문까지 싣는다', () => {
    const p = buildCheckPrompt({
      objective: 'o',
      instructions: 'i',
      pr: pr({ linkedIssues: [{ ref: '#12', title: '버그', body: '재현 절차' }] }),
    })
    expect(p).toContain('#12 버그')
    expect(p).toContain('재현 절차')
  })

  it('diff 내용을 싣는다 — 경로만으로는 판정할 수 없다', () => {
    // 실측: `issue_assessment` 가 "diff 를 확인할 수 없어 판정하지 못했다" 를
    // 돌려줬다. 툴이 읽기 전용이라 모델이 `git diff` 를 돌릴 수도 없다.
    const p = buildCheckPrompt({ objective: 'o', instructions: 'i', pr: pr() })
    expect(p).toContain('src/a.ts')
    // 실제 추가된 줄이 들어 있다
    expect(p).toContain('+x')
    expect(p).toContain('```diff')
  })

  it('변경이 없으면 그렇게 쓴다', () => {
    const p = buildCheckPrompt({ objective: 'o', instructions: 'i', pr: pr({ files: [] }) })
    expect(p).toContain('(변경 파일 없음)')
  })

  it('예산을 넘기면 자르고 **자른 사실을 쓴다**', () => {
    // 모델이 전부 봤다고 가정하면 범위 판정이 틀리고, 그 틀림을 알 수 없다.
    const p = buildCheckPrompt({
      objective: 'o',
      instructions: 'i',
      pr: pr(),
      diffBudget: 10,
    })
    expect(p).toContain('싣지 못했다')
    expect(p).toContain('나머지만 본 것이다')
  })

  it('예산이 넉넉하면 자르지 않는다', () => {
    const p = buildCheckPrompt({ objective: 'o', instructions: 'i', pr: pr() })
    expect(p).not.toContain('싣지 못했다')
  })
})

describe('내장 체크 기준', () => {
  it('세 가지가 모두 있다', () => {
    expect(Object.keys(BUILTIN_PROMPTS)).toEqual(['title', 'description', 'issue_assessment'])
  })

  it('각각 무엇을 보지 말아야 하는지 쓴다', () => {
    // 안 쓰면 모델이 리뷰를 다시 한다.
    for (const [k, v] of Object.entries(BUILTIN_PROMPTS)) {
      expect(v.instructions, k).toContain('보지 말 것')
    }
  })

  it('템플릿이 없으면 description 은 inconclusive 다', () => {
    // 템플릿 없이 "설명이 부실하다"를 판정하면 취향을 강요하게 된다.
    expect(BUILTIN_PROMPTS.description.instructions).toContain('inconclusive')
  })

  it('이슈가 없으면 issue_assessment 는 inconclusive 다', () => {
    expect(BUILTIN_PROMPTS.issue_assessment.instructions).toContain('inconclusive')
  })

  it('부수적 변경을 범위 밖으로 보지 않는다', () => {
    expect(BUILTIN_PROMPTS.issue_assessment.instructions).toContain('범위 밖으로 보지 않는다')
  })
})

describe('커스텀 체크 검증', () => {
  const c = (over: Partial<CustomCheck> = {}): CustomCheck => ({
    name: '티켓 번호',
    instructions: '제목에 티켓 번호가 있어야 한다',
    ...over,
  })

  it('올바르면 문제가 없다', () => {
    expect(validateCustomChecks([c()])).toEqual([])
  })

  it('빈 이름을 막는다', () => {
    expect(validateCustomChecks([c({ name: '  ' })])[0]?.problem).toContain('비어 있다')
  })

  it('긴 이름을 막는다', () => {
    expect(validateCustomChecks([c({ name: 'x'.repeat(51) })])[0]?.problem).toContain('50자')
  })

  it('겹치는 이름을 막는다 — 테이블에서 구분되지 않는다', () => {
    const issues = validateCustomChecks([c(), c()])
    expect(issues.some((i) => i.problem === '이름이 겹친다')).toBe(true)
  })

  it('대소문자만 다른 이름도 겹치는 것으로 본다', () => {
    const issues = validateCustomChecks([c({ name: 'Ticket' }), c({ name: 'ticket' })])
    expect(issues.some((i) => i.problem === '이름이 겹친다')).toBe(true)
  })

  it('빈 지시문을 막는다', () => {
    expect(validateCustomChecks([c({ instructions: '' })])[0]?.problem).toContain('비어 있다')
  })

  it('긴 지시문을 막는다', () => {
    expect(validateCustomChecks([c({ instructions: 'x'.repeat(1001) })])[0]?.problem).toContain(
      '1000자',
    )
  })

  it('여러 문제를 모두 보고한다', () => {
    expect(validateCustomChecks([c({ name: '', instructions: '' })])).toHaveLength(2)
  })
})

describe('결과 변환', () => {
  it('위반에 resolution 을 싣는다', () => {
    const r = toCheckResult(
      'title',
      '목표',
      { status: 'violated', explanation: '왜', resolution: '고치라' },
      'error',
    )
    expect(r.status).toBe('error')
    expect(r.resolution).toBe('고치라')
  })

  it('빈 resolution 은 키를 만들지 않는다', () => {
    const r = toCheckResult(
      'title',
      '목표',
      { status: 'passed', explanation: 'e', resolution: '' },
      'warning',
    )
    expect(r).not.toHaveProperty('resolution')
  })
})

describe('off 인 체크', () => {
  it('돌리지 않는다 — 만들고 숨기는 것과 다르다', () => {
    // 결과를 만들고 숨기면 돈을 쓴다.
    const entries: Array<[string, { mode?: 'off' | 'warning' | 'error' } | undefined]> = [
      ['a', { mode: 'off' }],
      ['b', { mode: 'error' }],
      ['c', undefined],
    ]
    expect(enabledChecks(entries).map(([n]) => n)).toEqual(['b', 'c'])
  })
})
