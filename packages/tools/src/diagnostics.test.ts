import { describe, expect, it } from 'vitest'
import {
  type ChangedLines,
  type Diagnostic,
  dedupeDiagnostics,
  filterToChangedLines,
  qualifyRule,
  renderToolSection,
  sortDiagnostics,
} from './diagnostics.js'

const d = (over: Partial<Diagnostic> = {}): Diagnostic => ({
  file: 'src/a.ts',
  line: 10,
  severity: 'error',
  message: '문제가 있다',
  rule: 'eslint:no-unused-vars',
  ...over,
})

const changed: ChangedLines = new Map([['src/a.ts', new Set([10, 11, 20])]])

describe('변경된 줄 필터', () => {
  it('변경된 줄의 진단만 남긴다', () => {
    // 건드리지 않은 기존 위반을 들고 오면 변경 하나에 수백 개가 붙는다.
    const out = filterToChangedLines([d({ line: 10 }), d({ line: 15 })], changed)
    expect(out.map((x) => x.line)).toEqual([10])
  })

  it('변경되지 않은 파일은 전부 버린다', () => {
    expect(filterToChangedLines([d({ file: 'src/other.ts' })], changed)).toEqual([])
  })

  it('여러 줄 진단은 한 줄이라도 겹치면 남긴다', () => {
    const out = filterToChangedLines([d({ line: 8, endLine: 11 })], changed)
    expect(out).toHaveLength(1)
  })

  it('전혀 겹치지 않는 여러 줄 진단은 버린다', () => {
    expect(filterToChangedLines([d({ line: 1, endLine: 5 })], changed)).toEqual([])
  })

  it('빈 입력을 다룬다', () => {
    expect(filterToChangedLines([], changed)).toEqual([])
    expect(filterToChangedLines([d()], new Map())).toEqual([])
  })
})

describe('룰 id 정규화', () => {
  it('툴 접두사를 붙인다', () => {
    expect(qualifyRule('eslint', 'no-undef')).toBe('eslint:no-undef')
  })

  it('이미 붙어 있으면 그대로 둔다', () => {
    expect(qualifyRule('eslint', 'eslint:no-undef')).toBe('eslint:no-undef')
  })

  it('룰이 없으면 툴 이름을 쓴다', () => {
    expect(qualifyRule('trivy', '')).toBe('trivy')
  })
})

describe('정렬과 중복 제거', () => {
  it('파일·줄·룰 순으로 정렬한다 (캐시 프리픽스가 흔들리면 안 된다)', () => {
    const out = sortDiagnostics([
      d({ file: 'b.ts', line: 1 }),
      d({ file: 'a.ts', line: 9 }),
      d({ file: 'a.ts', line: 2 }),
    ])
    expect(out.map((x) => `${x.file}:${x.line}`)).toEqual(['a.ts:2', 'a.ts:9', 'b.ts:1'])
  })

  it('같은 파일·줄이면 룰로 정렬한다', () => {
    const out = sortDiagnostics([d({ rule: 'z' }), d({ rule: 'a' })])
    expect(out.map((x) => x.rule)).toEqual(['a', 'z'])
  })

  it('같은 진단을 두 번 담지 않는다', () => {
    expect(dedupeDiagnostics([d(), d()])).toHaveLength(1)
  })

  it('메시지가 다르면 다른 진단이다', () => {
    expect(dedupeDiagnostics([d(), d({ message: '다른 문제' })])).toHaveLength(2)
  })
})

describe('walkthrough 형식 렌더링', () => {
  it('툴명 · 파일 · 범위:메시지 · 권고 · (룰) 순으로 낸다', () => {
    const out = renderToolSection('ESLint', [
      d({
        file: 'src/Button.tsx',
        line: 12,
        message: "'React' must be in scope when using JSX",
        suggestion: 'Add React import statement',
        rule: 'eslint:react/react-in-jsx-scope',
      }),
    ])
    expect(out.split('\n')).toEqual([
      'ESLint',
      'src/Button.tsx',
      "12-12: 'React' must be in scope when using JSX",
      'Add React import statement',
      '(react/react-in-jsx-scope)',
    ])
  })

  it('같은 파일을 두 번 쓰지 않는다', () => {
    const out = renderToolSection('ESLint', [d({ line: 1 }), d({ line: 2 })])
    expect(out.split('\n').filter((l) => l === 'src/a.ts')).toHaveLength(1)
  })

  it('진단이 없으면 빈 문자열이다 (섹션을 만들지 않는다)', () => {
    expect(renderToolSection('ESLint', [])).toBe('')
  })

  it('권고가 없으면 그 줄을 넣지 않는다', () => {
    const out = renderToolSection('ESLint', [d()])
    expect(out.split('\n')).toHaveLength(4)
  })
})
