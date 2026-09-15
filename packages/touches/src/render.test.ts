import type { CodeRabbitConfig } from '@veriqo/config'
import { describe, expect, it } from 'vitest'
import {
  disabledMessage,
  findRecipe,
  type TouchConfig,
  touchesFrom,
  validateRecipes,
} from './actions.js'
import {
  conflictingTriggers,
  conflictMessage,
  decodeTrigger,
  encodeTrigger,
  findChecked,
  recipeNames,
  renderTouches,
} from './render.js'

const config = (over: Partial<TouchConfig> = {}): TouchConfig => ({
  enabled: {
    autofix: true,
    fix_ci: true,
    docstrings: true,
    resolve_merge_conflict: true,
    unit_tests: true,
    simplify: false,
    ...over.enabled,
  },
  custom: over.custom ?? [],
})

const base = { hasUnresolved: true, hasFailingChecks: false, hasConflicts: false }

describe('설정 읽기', () => {
  it('simplify 만 기본이 꺼져 있다', () => {
    // 취향 변경을 자동으로 밀어 넣는 액션이라 스키마가 그렇게 정했다.
    const t = touchesFrom({} as CodeRabbitConfig)
    expect(t.enabled.simplify).toBe(false)
    for (const a of [
      'autofix',
      'fix_ci',
      'docstrings',
      'unit_tests',
      'resolve_merge_conflict',
    ] as const) {
      expect(t.enabled[a], a).toBe(true)
    }
  })

  it('설정이 스키마 기본을 덮는다', () => {
    const t = touchesFrom({
      reviews: { finishing_touches: { autofix: { enabled: false }, simplify: { enabled: true } } },
    } as CodeRabbitConfig)
    expect(t.enabled.autofix).toBe(false)
    expect(t.enabled.simplify).toBe(true)
  })

  it('레시피의 빠진 필드를 조용히 버리지 않는다', () => {
    const t = touchesFrom({
      reviews: { finishing_touches: { custom: [{ enabled: true }] } },
    } as CodeRabbitConfig)
    expect(t.custom).toHaveLength(1)
    expect(validateRecipes(t.custom)).toHaveLength(2)
  })

  it('레시피 이름은 대소문자 무시로 유일해야 한다', () => {
    // `run <name>` 이 이름으로 고르고, 그 결과는 커밋으로 남는다.
    const issues = validateRecipes([
      { name: 'Cleanup', instructions: 'x', enabled: true },
      { name: 'cleanup', instructions: 'y', enabled: true },
    ])
    expect(issues.some((i) => i.problem.includes('겹친다'))).toBe(true)
  })

  it('레시피를 대소문자 무시로 찾는다', () => {
    const recipes = [{ name: 'Cleanup Imports', instructions: 'x', enabled: true }]
    expect(findRecipe(recipes, 'cleanup imports')?.name).toBe('Cleanup Imports')
  })

  it('꺼진 레시피는 찾지 않는다', () => {
    expect(findRecipe([{ name: 'a', instructions: 'x', enabled: false }], 'a')).toBeUndefined()
  })

  it('꺼진 액션은 어디를 고치면 되는지 가리킨다', () => {
    const m = disabledMessage('autofix')
    expect(m).toContain('finishing_touches.autofix.enabled')
    expect(m).toContain('true')
  })
})

describe('트리거 표식', () => {
  it('왕복한다', () => {
    const ids = [
      { kind: 'action' as const, action: 'autofix' as const, delivery: 'commit' as const },
      { kind: 'action' as const, action: 'fix_ci' as const, delivery: 'stacked_pr' as const },
      { kind: 'recipe' as const, name: 'Cleanup Imports' },
    ]
    for (const id of ids) expect(decodeTrigger(encodeTrigger(id))).toEqual(id)
  })

  it('이름의 특수문자를 견딘다', () => {
    const id = { kind: 'recipe' as const, name: 'a --> b & c' }
    expect(decodeTrigger(encodeTrigger(id))).toEqual(id)
  })

  it('표식이 없으면 undefined 다', () => {
    expect(decodeTrigger('- [x] 그냥 체크박스')).toBeUndefined()
  })

  it('모르는 액션·전달을 받지 않는다', () => {
    expect(decodeTrigger('<!-- veriqo:touch:nope:commit -->')).toBeUndefined()
    expect(decodeTrigger('<!-- veriqo:touch:autofix:nope -->')).toBeUndefined()
  })
})

describe('섹션 렌더', () => {
  it('미해결이 있으면 Autofix 두 칸을 낸다', () => {
    const out = renderTouches({ config: config(), ...base })
    expect(out).toContain('Push a commit to this branch')
    expect(out).toContain('Create a new PR with the fixes')
  })

  it('미해결이 없으면 Autofix 를 내지 않는다', () => {
    // 체크해도 "고칠 것이 없다"가 돌아오면 버그처럼 보인다.
    const out = renderTouches({ config: config(), ...base, hasUnresolved: false })
    expect(out).not.toContain('Push a commit')
  })

  it('꺼진 액션은 숨긴다', () => {
    const out = renderTouches({
      config: config({ enabled: { autofix: false } as never }),
      ...base,
    })
    expect(out).not.toContain('Push a commit')
  })

  it('Fix CI 는 실패 체크가 감지됐을 때만 낸다', () => {
    expect(renderTouches({ config: config(), ...base })).not.toContain('Commit on current branch')
    const out = renderTouches({ config: config(), ...base, hasFailingChecks: true })
    expect(out).toContain('Commit on current branch')
    expect(out).toContain('Create stacked PR')
  })

  it('충돌이 있을 때만 충돌 해결을 낸다', () => {
    expect(renderTouches({ config: config(), ...base })).not.toContain('Resolve merge conflicts')
    expect(renderTouches({ config: config(), ...base, hasConflicts: true })).toContain(
      'Resolve merge conflicts',
    )
  })

  it('기본 꺼진 simplify 는 안 나온다', () => {
    expect(renderTouches({ config: config(), ...base })).not.toContain('Simplify code')
  })

  it('레시피마다 체크박스를 낸다', () => {
    const out = renderTouches({
      config: config({ custom: [{ name: 'Cleanup', instructions: 'x', enabled: true }] }),
      ...base,
    })
    expect(out).toContain('Run `Cleanup`')
  })

  it('이름 없는 레시피를 내지 않는다', () => {
    const out = renderTouches({
      config: config({ custom: [{ name: '  ', instructions: 'x', enabled: true }] }),
      ...base,
    })
    expect(out).not.toContain('Run `')
  })

  it('낼 것이 없으면 섹션을 만들지 않는다', () => {
    const off = config({
      enabled: {
        autofix: false,
        fix_ci: false,
        docstrings: false,
        resolve_merge_conflict: false,
        unit_tests: false,
        simplify: false,
      },
    })
    expect(renderTouches({ config: off, ...base })).toBe('')
  })

  it('전부 미체크로 그린다', () => {
    const out = renderTouches({ config: config(), ...base })
    expect(out).not.toMatch(/- \[[xX]\]/)
  })
})

describe('체크 감지', () => {
  const rendered = renderTouches({ config: config(), ...base, hasFailingChecks: true })

  it('체크된 것만 찾는다', () => {
    const edited = rendered.replace(
      '- [ ] Push a commit to this branch',
      '- [x] Push a commit to this branch',
    )
    const found = findChecked(edited)
    expect(found).toHaveLength(1)
    expect(found[0]?.id).toEqual({ kind: 'action', action: 'autofix', delivery: 'commit' })
  })

  it('대문자 X 도 본다', () => {
    const edited = rendered.replace('- [ ] Create stacked PR', '- [X] Create stacked PR')
    expect(findChecked(edited)[0]?.id).toEqual({
      kind: 'action',
      action: 'fix_ci',
      delivery: 'stacked_pr',
    })
  })

  it('표식 없는 체크박스는 무시한다', () => {
    expect(findChecked('- [x] 사용자가 직접 만든 할 일')).toEqual([])
  })

  it('라벨에서 표식을 지운다', () => {
    const edited = rendered.replace('- [ ] Push a commit', '- [x] Push a commit')
    expect(findChecked(edited)[0]?.label).not.toContain('veriqo:touch')
  })

  it('아무것도 체크 안 했으면 빈 목록이다', () => {
    expect(findChecked(rendered)).toEqual([])
  })
})

describe('상호배타', () => {
  it('같은 액션의 두 전달을 다 체크하면 잡는다', () => {
    const checked = [
      {
        id: { kind: 'action' as const, action: 'autofix' as const, delivery: 'commit' as const },
        label: 'a',
      },
      {
        id: {
          kind: 'action' as const,
          action: 'autofix' as const,
          delivery: 'stacked_pr' as const,
        },
        label: 'b',
      },
    ]
    expect(conflictingTriggers(checked)).toEqual(['autofix'])
    // 추측하지 않는다고 말한다
    expect(conflictMessage(['autofix'])).toContain('추측하지 않는다')
  })

  it('다른 액션은 함께 체크해도 된다', () => {
    const checked = [
      {
        id: { kind: 'action' as const, action: 'autofix' as const, delivery: 'commit' as const },
        label: 'a',
      },
      {
        id: { kind: 'action' as const, action: 'fix_ci' as const, delivery: 'commit' as const },
        label: 'b',
      },
    ]
    expect(conflictingTriggers(checked)).toEqual([])
  })

  it('레시피는 여러 개를 함께 체크해도 된다', () => {
    const checked = [
      { id: { kind: 'recipe' as const, name: 'a' }, label: 'a' },
      { id: { kind: 'recipe' as const, name: 'b' }, label: 'b' },
    ]
    expect(conflictingTriggers(checked)).toEqual([])
  })
})

describe('레시피 목록', () => {
  it('켜진 것의 이름만 준다', () => {
    expect(
      recipeNames([
        { name: 'a', instructions: 'x', enabled: true },
        { name: 'b', instructions: 'x', enabled: false },
        { name: ' ', instructions: 'x', enabled: true },
      ]),
    ).toEqual(['a'])
  })
})
