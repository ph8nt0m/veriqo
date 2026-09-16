import { describe, expect, it } from 'vitest'
import type { Diagnostic } from './diagnostics.js'
import { applyProfile, PROFILE_RULES } from './profile.js'
import { toolById } from './registry.js'

const d = (rule: string, severity: Diagnostic['severity'] = 'warning'): Diagnostic => ({
  file: 'a',
  line: 1,
  severity,
  message: 'm',
  rule,
})

describe('프로파일 필터', () => {
  it('규칙이 없는 툴은 건드리지 않는다 — 추측해서 거르지 않는다', () => {
    const input = [d('eslint:no-unused-vars')]
    expect(applyProfile('eslint', 'chill', input).kept).toHaveLength(1)
    expect(applyProfile('eslint', 'chill', input).dropped).toBe(0)
  })

  it('걸러낸 수를 돌려준다 — 조용한 이유가 보여야 한다', () => {
    const r = applyProfile('flake8', 'chill', [d('flake8:E501'), d('flake8:F401', 'error')])
    expect(r.kept.map((x) => x.rule)).toEqual(['flake8:F401'])
    expect(r.dropped).toBe(1)
  })
})

describe('flake8', () => {
  it('chill 은 error 만 남긴다', () => {
    const r = applyProfile('flake8', 'chill', [
      d('flake8:F401', 'error'),
      d('flake8:E302'),
      d('flake8:W291'),
    ])
    expect(r.kept).toHaveLength(1)
  })

  it('assertive 는 전부 남긴다', () => {
    const r = applyProfile('flake8', 'assertive', [d('flake8:F401', 'error'), d('flake8:E302')])
    expect(r.kept).toHaveLength(2)
  })
})

describe('pylint', () => {
  it('chill 은 E0401 을 뺀다 — 의존성을 설치하지 않으므로 거의 오탐이다', () => {
    const r = applyProfile('pylint', 'chill', [
      d('pylint:import-error', 'error'),
      d('pylint:E0401', 'error'),
      d('pylint:undefined-variable', 'error'),
    ])
    expect(r.kept.map((x) => x.rule)).toEqual(['pylint:undefined-variable'])
  })

  it('chill 은 convention 을 뺀다', () => {
    const r = applyProfile('pylint', 'chill', [d('pylint:missing-module-docstring', 'info')])
    expect(r.kept).toHaveLength(0)
  })

  it('assertive 는 E0401 을 남긴다', () => {
    const r = applyProfile('pylint', 'assertive', [d('pylint:import-error', 'error')])
    expect(r.kept).toHaveLength(1)
  })
})

describe('rubocop', () => {
  it('Naming cop 은 **양쪽 프로파일에서** 뺀다 — 취향이라 논쟁만 생긴다', () => {
    for (const p of ['chill', 'assertive'] as const) {
      const r = applyProfile('rubocop', p, [d('rubocop:Naming/VariableName', 'error')])
      expect(r.kept, p).toHaveLength(0)
    }
  })

  it('Style/StringLiterals 와 Layout/IndentationStyle 도 양쪽에서 뺀다', () => {
    const r = applyProfile('rubocop', 'assertive', [
      d('rubocop:Style/StringLiterals', 'error'),
      d('rubocop:Layout/IndentationStyle', 'error'),
      d('rubocop:Lint/UselessAssignment', 'error'),
    ])
    expect(r.kept.map((x) => x.rule)).toEqual(['rubocop:Lint/UselessAssignment'])
  })

  it('Style 전체를 지우지 않는다 — 접두사가 아니라 완전 일치다', () => {
    const r = applyProfile('rubocop', 'assertive', [d('rubocop:Style/RedundantReturn', 'error')])
    expect(r.kept).toHaveLength(1)
  })

  it('chill 은 error 만, assertive 는 warning 까지', () => {
    const input = [d('rubocop:Lint/A', 'error'), d('rubocop:Lint/B', 'warning')]
    expect(applyProfile('rubocop', 'chill', input).kept).toHaveLength(1)
    expect(applyProfile('rubocop', 'assertive', input).kept).toHaveLength(2)
  })
})

describe('sqlfluff', () => {
  it('layout·capitalization 은 양쪽에서 뺀다', () => {
    for (const p of ['chill', 'assertive'] as const) {
      const r = applyProfile('sqlfluff', p, [
        d('sqlfluff:LT09', 'error'),
        d('sqlfluff:CP01', 'error'),
      ])
      expect(r.kept, p).toHaveLength(0)
    }
  })

  it('chill 은 잘못된 결과를 내는 다섯 룰만 본다', () => {
    const r = applyProfile('sqlfluff', 'chill', [
      d('sqlfluff:AM02', 'error'), // bare UNION
      d('sqlfluff:AM08', 'error'), // 암묵적 cross join
      d('sqlfluff:CV05', 'error'), // `=` 로 NULL 비교
      d('sqlfluff:ST05', 'error'), // 서브쿼리 — chill 에는 없다
      d('sqlfluff:CV06', 'error'), // 세미콜론 — chill 에는 없다
    ])
    expect(r.kept.map((x) => x.rule)).toEqual(['sqlfluff:AM02', 'sqlfluff:AM08', 'sqlfluff:CV05'])
  })

  it('assertive 는 구조·의미 룰을 남긴다', () => {
    const r = applyProfile('sqlfluff', 'assertive', [
      d('sqlfluff:ST05', 'error'),
      d('sqlfluff:AM02', 'error'),
    ])
    expect(r.kept).toHaveLength(2)
  })

  it('assertive 에서도 취향 룰은 뺀다', () => {
    const r = applyProfile('sqlfluff', 'assertive', [
      d('sqlfluff:CV01', 'error'),
      d('sqlfluff:ST07', 'error'),
      d('sqlfluff:RF01', 'error'),
    ])
    expect(r.kept).toHaveLength(0)
  })
})

describe('인자와 필터는 서로 다른 때에 걸린다', () => {
  /**
   * 둘 다 있는 툴이 있다 (flake8·pylint). 중복이 아니라 **덮는 구간이 다르다**:
   *
   * - `profileArgs` 는 **프로젝트 설정이 없을 때만** 붙는다 (`skip.ts`).
   *   툴이 애초에 그 룰을 계산하지 않으므로 더 빠르다
   * - `PROFILE_RULES` 는 **항상** 걸린다. 리포에 `setup.cfg` 가 있어서 설정을
   *   그대로 쓰는 경우에도 프로파일은 사용자가 고른 노이즈 손잡이다
   *
   * 그래서 둘은 **같은 결과를 내야 한다.** 어긋나면 설정 유무에 따라 지적이
   * 달라지고, 사용자는 그 이유를 알 수 없다.
   */
  it('ruff 는 인자만 쓴다 — --select 로 표현되므로 필터가 필요 없다', () => {
    expect(PROFILE_RULES.ruff).toBeUndefined()
    expect(toolById('ruff')?.profileArgs?.chill.join(' ')).toContain('--select')
  })

  it('trivy·yamllint·shellcheck 도 인자만 쓴다', () => {
    for (const id of ['trivy', 'yamllint', 'shellcheck', 'biome']) {
      expect(PROFILE_RULES[id], id).toBeUndefined()
      expect(toolById(id)?.profileArgs, id).toBeDefined()
    }
  })

  it('flake8: 인자와 필터가 같은 집합을 남긴다', () => {
    // `--select=E9,F` 가 남기는 것 = `parseFlake8` 이 error 로 매기는 것.
    expect(toolById('flake8')?.profileArgs?.chill).toEqual(['--select=E9,F'])
    expect(PROFILE_RULES.flake8?.chill?.minSeverity).toBe('error')
  })

  it('pylint: 인자와 필터가 같은 것을 뺀다', () => {
    const args = toolById('pylint')?.profileArgs?.chill.join(' ') ?? ''
    expect(args).toContain('--disable=W,C')
    expect(args).toContain('E0401')
    expect(args).toContain('C0301')
    const drop = PROFILE_RULES.pylint?.chill?.drop ?? []
    expect(drop).toContain('E0401')
    expect(drop).toContain('C0301')
    expect(PROFILE_RULES.pylint?.chill?.minSeverity).toBe('error')
  })

  it('sqlfluff 의 인자는 룰 선택이 아니라 필수 인자다', () => {
    // `--dialect` 가 없으면 SQLFluff 는 실행 자체가 안 된다. 프로파일과 무관하다.
    const { chill, assertive } = toolById('sqlfluff')?.profileArgs ?? { chill: [], assertive: [] }
    expect(chill).toEqual(assertive)
    expect(chill.join(' ')).toContain('--dialect')
  })

  it('필터 규칙은 레지스트리에 있는 툴에만 단다', () => {
    for (const id of Object.keys(PROFILE_RULES)) expect(toolById(id), id).toBeDefined()
  })
})
