import { describe, expect, it } from 'vitest'
import {
  decideLabels,
  decideUpdate,
  isEnrichment,
  renderEnrichment,
  triggersPlanning,
} from './enrich.js'
import { buildPlanPrompt, isPlan, type Plan, parsePlan, renderPlan } from './plan.js'

const issue = (n: number, dup = false) => ({
  number: n,
  title: `이슈 ${n}`,
  url: `https://x/${n}`,
  ...(dup ? { duplicate: true } : {}),
})

describe('enrichment 마크다운', () => {
  it('형식을 그대로 쓴다 — 사용자가 파싱하고 있을 수 있다', () => {
    const m = renderEnrichment({
      similar: [issue(1, true), issue(2)],
      relatedPrs: [{ number: 9, title: 'PR 제목', state: 'merged' }],
      assignees: [{ login: 'dongjun', url: 'https://x/u' }],
    })
    expect(m).toContain('## 🔗 Similar Issues')
    expect(m).toContain('**Possible Duplicates**')
    expect(m).toContain('**Related Issues**')
    expect(m).toContain('## 🔗 Related PRs')
    expect(m).toContain('- #9 - PR 제목 [merged]')
    expect(m).toContain('## 👤 Suggested Assignees')
    expect(m).toContain('- [@dongjun](https://x/u)')
  })

  it('아무것도 없으면 빈 문자열이다 — 빈 코멘트를 달면 봇을 끄게 된다', () => {
    expect(renderEnrichment({ similar: [], relatedPrs: [], assignees: [] })).toBe('')
  })

  it('중복이 없으면 그 소제목을 만들지 않는다', () => {
    const m = renderEnrichment({ similar: [issue(1)], relatedPrs: [], assignees: [] })
    expect(m).not.toContain('Possible Duplicates')
    expect(m).toContain('Related Issues')
  })

  it('라벨을 붙였는지 제안인지 구분해 말한다', () => {
    const applied = renderEnrichment({
      similar: [],
      relatedPrs: [],
      assignees: [],
      labels: ['bug'],
      labelsApplied: true,
    })
    expect(applied).toContain('적용했다')

    const suggested = renderEnrichment({
      similar: [],
      relatedPrs: [],
      assignees: [],
      labels: ['bug'],
    })
    expect(suggested).toContain('붙이지 않았다')
  })

  it('마커를 남긴다 — 갱신할 때 찾는다', () => {
    const m = renderEnrichment({ similar: [issue(1)], relatedPrs: [], assignees: [] })
    expect(isEnrichment(m)).toBe(true)
    expect(isEnrichment('남의 코멘트')).toBe(false)
  })
})

describe('갱신 판정', () => {
  it('없으면 만든다', () => {
    expect(decideUpdate({ body: 'x', enabled: true })).toEqual({ action: 'create' })
  })

  it('내용이 같으면 건드리지 않는다 — 알림만 가면 안 된다', () => {
    const r = decideUpdate({ body: 'x', existing: { id: 1, body: 'x' }, enabled: true })
    expect(r.action).toBe('skip')
    expect(r.action === 'skip' && r.why).toContain('알림만')
  })

  it('내용이 다르면 갱신한다', () => {
    const r = decideUpdate({ body: 'y', existing: { id: 1, body: 'x' }, enabled: true })
    expect(r).toEqual({ action: 'update', commentId: 1 })
  })

  it('빈 본문으로 코멘트를 달지 않는다', () => {
    expect(decideUpdate({ body: '  ', enabled: true }).action).toBe('skip')
  })

  it('꺼져 있으면 아무것도 안 한다', () => {
    expect(decideUpdate({ body: 'x', enabled: false }).action).toBe('skip')
  })
})

describe('라벨', () => {
  it('auto_apply 가 꺼져 있으면 제안만 한다 — 남의 워크플로가 돌면 안 된다', () => {
    const r = decideLabels({ chosen: ['bug'], autoApply: false })
    expect(r.apply).toEqual([])
    expect(r.suggest).toEqual(['bug'])
  })

  it('켜져 있으면 붙인다', () => {
    expect(decideLabels({ chosen: ['bug'], autoApply: true }).apply).toEqual(['bug'])
  })

  it('이미 붙은 것을 다시 붙이지 않는다', () => {
    const r = decideLabels({ chosen: ['bug', 'p1'], autoApply: true, existing: ['bug'] })
    expect(r.apply).toEqual(['p1'])
  })
})

describe('auto-planning 트리거', () => {
  it('새로 붙은 라벨이 트리거면 돈다', () => {
    const r = triggersPlanning({ added: ['plan'], configured: ['plan'], enabled: true })
    expect(r.trigger).toBe(true)
    expect(r.why).toContain('plan')
  })

  it('이미 붙어 있던 라벨로는 돌지 않는다 — 편집마다 10분 작업이 시작된다', () => {
    expect(triggersPlanning({ added: [], configured: ['plan'], enabled: true }).trigger).toBe(false)
  })

  it('설정된 라벨이 없으면 돌지 않는다', () => {
    expect(triggersPlanning({ added: ['plan'], configured: [], enabled: true }).trigger).toBe(false)
  })

  it('꺼져 있으면 돌지 않는다', () => {
    expect(
      triggersPlanning({ added: ['plan'], configured: ['plan'], enabled: false }).trigger,
    ).toBe(false)
  })
})

const plan = (over: Partial<Plan> = {}): Plan => ({
  summary: '세션 토큰 비교를 상수 시간으로 바꾼다. 타이밍 공격을 막는다.',
  research: [{ topic: '현재 구현', finding: '`session.ts` 가 === 로 비교한다', files: ['a.ts'] }],
  designChoices: [
    {
      decision: 'timingSafeEqual 을 쓴다',
      rationale: '표준 라이브러리에 있고 의존성이 늘지 않는다',
      rejected: ['직접 XOR 루프를 쓴다 — 최적화로 단축될 수 있다'],
    },
  ],
  phases: [
    {
      name: '구현',
      goal: '비교를 바꾼다',
      agentPrompt: 'Replace === with timingSafeEqual in a.ts',
    },
  ],
  tasks: [{ phase: '구현', title: 'compareToken 을 고친다', files: ['a.ts'] }],
  agentPrompt: 'Fix the constant-time comparison in session.ts and add a test for length mismatch.',
  ...over,
})

describe('플랜 파싱', () => {
  it('6섹션이 다 있으면 통과한다', () => {
    const r = parsePlan(plan())
    expect('plan' in r).toBe(true)
  })

  it('섹션이 빠지면 부분 복구하지 않는다 — 반쪽 플랜을 플랜이라고 내놓으면 안 된다', () => {
    const { designChoices: _drop, ...rest } = plan()
    const r = parsePlan(rest)
    expect('error' in r).toBe(true)
    expect('error' in r && r.error).toContain('designChoices')
  })

  it('근거 없는 결정을 거부한다', () => {
    const r = parsePlan(plan({ designChoices: [{ decision: 'x' } as never] }))
    expect('error' in r).toBe(true)
  })

  it('phase 에 지시문이 없으면 거부한다 — 다른 에이전트가 실행할 수 없다', () => {
    const r = parsePlan(plan({ phases: [{ name: 'a', goal: '무언가를 한다' } as never] }))
    expect('error' in r).toBe(true)
  })

  it('스키마 밖 필드를 거부한다', () => {
    expect('error' in parsePlan({ ...plan(), extra: 1 })).toBe(true)
  })
})

describe('플랜 렌더', () => {
  it('6섹션 제목을 낸다', () => {
    const m = renderPlan(plan())
    for (const t of ['Summary', 'Research', 'Design Choices', 'Phases']) {
      expect(m).toContain(`## ${t}`)
    }
  })

  it('기각한 대안을 적는다 — "왜 저걸 안 했지"에 답할 수 있어야 한다', () => {
    expect(renderPlan(plan())).toContain('기각한 대안')
  })

  it('phase 지시문을 접이식으로 담는다', () => {
    expect(renderPlan(plan())).toContain('🤖 구현 지시문')
  })

  it('통합 지시문을 담는다', () => {
    expect(renderPlan(plan())).toContain('Agent Prompt (전체)')
  })

  it('버전을 적는다 — 리파인하면 새 버전이 생긴다', () => {
    expect(renderPlan(plan(), { version: 2 })).toContain('버전 2')
  })

  it('phase 에 안 붙은 task 를 버리지 않는다', () => {
    const m = renderPlan(plan({ tasks: [{ phase: '없는단계', title: '떠 있는 할 일' }] }))
    expect(m).toContain('phase 미지정')
    expect(m).toContain('떠 있는 할 일')
  })

  it('마커를 남긴다', () => {
    expect(isPlan(renderPlan(plan()))).toBe(true)
    expect(isPlan('남의 코멘트')).toBe(false)
  })
})

describe('플랜 프롬프트', () => {
  const base = { title: '토큰 비교', body: '상수 시간으로 바꿔 주세요' }

  it('지어내지 말라고 적는다', () => {
    const p = buildPlanPrompt(base)
    expect(p).toContain('지어내지 마라')
    expect(p).toContain('추측을 사실처럼')
  })

  it('결정과 근거를 쌍으로 요구한다', () => {
    expect(buildPlanPrompt(base)).toContain('근거를 쌍으로')
  })

  it('리파인이면 이전 계획을 통째로 버리지 말라고 적는다', () => {
    const p = buildPlanPrompt({
      ...base,
      previous: { version: 1, markdown: '# 예전 계획', request: '테스트를 더 넣어 주세요' },
    })
    expect(p).toContain('# 예전 계획')
    expect(p).toContain('통째로 버리지 마라')
    expect(p).toContain('테스트를 더 넣어')
  })

  it('리파인이 아니면 그 섹션을 만들지 않는다', () => {
    expect(buildPlanPrompt(base)).not.toContain('리파인 요청')
  })
})
