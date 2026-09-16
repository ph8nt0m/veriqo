import { describe, expect, it } from 'vitest'
import {
  autoApplyLabels,
  autoAssignReviewers,
  constrainLabels,
  exclusiveGroupsFrom,
  labelRulesFrom,
} from './labels.js'

describe('허용 목록', () => {
  const allowed = [
    { label: 'frontend', instructions: 'React 변경' },
    { label: 'backend', instructions: 'API 변경' },
  ]

  it('목록에 있는 것만 남긴다', () => {
    const r = constrainLabels({ suggested: ['frontend', 'infra'], allowed })
    expect(r.labels).toEqual(['frontend'])
  })

  it('왜 뺐는지 말한다 — 조용히 버리지 않는다', () => {
    const r = constrainLabels({ suggested: ['infra'], allowed })
    expect(r.dropped).toEqual([
      { label: 'infra', reason: '`labeling_instructions` 의 허용 목록에 없다' },
    ])
  })

  it('**설정에 적힌 표기를 쓴다** — 대소문자가 다르면 GitHub 이 새 라벨을 만든다', () => {
    const r = constrainLabels({ suggested: ['FrontEnd'], allowed })
    expect(r.labels).toEqual(['frontend'])
  })

  it('허용 목록이 비면 제안을 그대로 쓴다', () => {
    const r = constrainLabels({ suggested: ['anything'], allowed: [] })
    expect(r.labels).toEqual(['anything'])
  })

  it('중복 제안을 한 번만 센다', () => {
    const r = constrainLabels({ suggested: ['frontend', 'frontend'], allowed })
    expect(r.labels).toEqual(['frontend'])
  })

  it('빈 문자열·공백을 버린다', () => {
    expect(constrainLabels({ suggested: ['', '  '] }).labels).toEqual([])
  })
})

describe('상호배타 그룹', () => {
  const groups = { risk: ['critical', 'high', 'medium', 'low'] }

  it('**선언 순서가 앞선 것을 남긴다** — 위험을 낮춰 잡지 않는다', () => {
    // 뒤엣것을 남기면 `critical` 과 `low` 가 같이 제안됐을 때 `low` 가 붙는다.
    const r = constrainLabels({ suggested: ['low', 'critical'], groups })
    expect(r.labels).toEqual(['critical'])
    expect(r.dropped[0]).toEqual({
      label: 'low',
      reason: '`risk` 그룹에서 `critical` 와 함께 쓸 수 없다',
    })
  })

  it('그룹 밖 라벨은 건드리지 않는다', () => {
    const r = constrainLabels({ suggested: ['high', 'low', 'frontend'], groups })
    expect(r.labels).toEqual(['high', 'frontend'])
  })

  it('그룹에 하나만 있으면 그대로 둔다', () => {
    expect(constrainLabels({ suggested: ['medium'], groups }).labels).toEqual(['medium'])
  })

  it('여러 그룹을 각각 적용한다', () => {
    const r = constrainLabels({
      suggested: ['low', 'critical', 'small', 'large'],
      groups: { risk: ['critical', 'low'], size: ['large', 'small'] },
    })
    expect(r.labels).toEqual(['critical', 'large'])
  })

  it('허용 목록과 그룹이 같이 걸린다', () => {
    const r = constrainLabels({
      suggested: ['low', 'critical', 'infra'],
      allowed: [
        { label: 'critical', instructions: '' },
        { label: 'low', instructions: '' },
      ],
      groups,
    })
    expect(r.labels).toEqual(['critical'])
    expect(r.dropped.map((d) => d.label).sort()).toEqual(['infra', 'low'])
  })
})

describe('설정 읽기', () => {
  it('적용 토글은 기본 꺼짐 — 켜 놓고 잊으면 남의 PR 을 건드린다', () => {
    expect(autoApplyLabels({})).toBe(false)
    expect(autoAssignReviewers({})).toBe(false)
    expect(autoApplyLabels({ reviews: { auto_apply_labels: true } })).toBe(true)
    expect(autoAssignReviewers({ reviews: { auto_assign_reviewers: true } })).toBe(true)
  })

  it('라벨 규칙을 읽는다', () => {
    const r = labelRulesFrom({
      reviews: { labeling_instructions: [{ label: ' frontend ', instructions: 'x' }] },
    })
    expect(r).toEqual([{ label: 'frontend', instructions: 'x' }])
  })

  it('항목이 2개 미만인 그룹은 무시한다 — 배타가 성립하지 않는다', () => {
    // 스키마는 `minItems: 2` 를 요구하지만 설정은 런타임에 JSON 으로 들어온다.
    // 타입이 막는다고 값이 안 오는 것은 아니므로 캐스트해서 실제 동작을 본다.
    const g = exclusiveGroupsFrom({
      reviews: { mutually_exclusive_groups: { risk: ['critical'], size: ['a', 'b'] } },
    } as never)
    expect(Object.keys(g)).toEqual(['size'])
  })

  it('설정이 없으면 빈 값이다', () => {
    expect(labelRulesFrom({})).toEqual([])
    expect(exclusiveGroupsFrom({})).toEqual({})
  })
})
