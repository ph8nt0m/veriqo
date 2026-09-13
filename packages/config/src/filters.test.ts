import { describe, expect, it } from 'vitest'
import {
  compileFilters,
  DEFAULT_PATH_FILTERS,
  decidePath,
  filterPaths,
  instructionsFor,
} from './filters.js'

describe('기본 제외 목록', () => {
  it('문서의 137개 패턴을 전부 갖는다', () => {
    expect(DEFAULT_PATH_FILTERS).toHaveLength(137)
    expect(DEFAULT_PATH_FILTERS.every((p) => p.startsWith('!'))).toBe(true)
  })

  it('빌드 산출물·락파일·생성 코드·바이너리·미디어를 제외한다', () => {
    const cases = [
      'dist/index.js',
      'node_modules/foo/index.js',
      '.next/build-manifest.json',
      'package-lock.json',
      'pnpm-lock.yaml',
      'src/__generated__/schema.ts',
      'src/api.generated.ts',
      'bin/tool.wasm',
      'assets/logo.png',
      'docs/spec.pdf',
      'vendor.min.js',
    ]
    const rules = compileFilters()
    for (const p of cases) {
      expect(decidePath(p, rules).included, p).toBe(false)
    }
  })

  it('일반 소스 파일은 포함한다', () => {
    const rules = compileFilters()
    for (const p of ['src/index.ts', 'packages/core/src/diff.ts', 'README.md', 'Makefile']) {
      expect(decidePath(p, rules).included, p).toBe(true)
    }
  })
})

describe('사용자 패턴', () => {
  it('`!` 접두어는 제외한다', () => {
    const rules = compileFilters(['!src/legacy/**'])
    expect(decidePath('src/legacy/old.ts', rules).included).toBe(false)
    expect(decidePath('src/new.ts', rules).included).toBe(true)
  })

  it('`!` 없는 패턴은 기본 제외를 무력화한다', () => {
    const withDefaults = compileFilters()
    expect(decidePath('dist/shipped.js', withDefaults).included).toBe(false)

    const overridden = compileFilters(['dist/**'])
    const d = decidePath('dist/shipped.js', overridden)
    expect(d.included).toBe(true)
    expect(d.rule?.source).toBe('user')
  })

  it('마지막으로 매칭된 규칙이 이긴다', () => {
    // 넓게 포함한 뒤 좁게 제외
    const rules = compileFilters(['dist/**', '!dist/vendor/**'])
    expect(decidePath('dist/app.js', rules).included).toBe(true)
    expect(decidePath('dist/vendor/lib.js', rules).included).toBe(false)
  })

  it('어떤 규칙에도 매칭되지 않으면 포함이 기본이다', () => {
    const d = decidePath('src/index.ts', compileFilters(['!docs/**']))
    expect(d.included).toBe(true)
    expect(d.rule).toBeUndefined()
  })

  it('빈 문자열·공백 패턴을 무시한다', () => {
    const rules = compileFilters(['', '  ', '!src/**'])
    expect(rules.filter((r) => r.source === 'user')).toHaveLength(1)
  })

  it('선행 `./` 와 `/` 를 정규화한다', () => {
    const rules = compileFilters(['!src/**'])
    for (const p of ['src/a.ts', './src/a.ts', '/src/a.ts']) {
      expect(decidePath(p, rules).included, p).toBe(false)
    }
  })

  it('닷파일도 매칭한다 (dot:true)', () => {
    const rules = compileFilters(['!**/.env*'])
    expect(decidePath('config/.env.production', rules).included).toBe(false)
  })
})

describe('filterPaths', () => {
  it('포함·제외를 나누고 제외 이유를 보고한다', () => {
    const { included, excluded } = filterPaths(['src/index.ts', 'dist/index.js', 'pnpm-lock.yaml'])
    expect(included).toEqual(['src/index.ts'])
    expect(excluded.map((e) => e.path)).toEqual(['dist/index.js', 'pnpm-lock.yaml'])
    expect(excluded[0]?.rule.source).toBe('default')
    expect(excluded[0]?.rule.pattern).toBe('**/dist/**')
  })
})

describe('path_instructions 매칭', () => {
  const pis = [
    { path: 'src/**', instructions: 'A' },
    { path: '**/*.test.ts', instructions: 'B' },
    { path: 'src/db/**', instructions: 'C' },
  ]

  it('매칭되는 지시문을 선언 순서대로 전부 반환한다', () => {
    expect(instructionsFor('src/db/migrate.test.ts', pis).map((p) => p.instructions)).toEqual([
      'A',
      'B',
      'C',
    ])
  })

  it('매칭이 없으면 빈 배열이다', () => {
    expect(instructionsFor('README.md', pis)).toEqual([])
  })

  it('단일 매칭', () => {
    expect(instructionsFor('src/index.ts', pis).map((p) => p.instructions)).toEqual(['A'])
  })
})
