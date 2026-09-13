import { describe, expect, it } from 'vitest'
import {
  DEFAULTS_LAYER,
  type Json,
  type Layer,
  mergeLayers,
  resolveInheritanceChain,
} from './merge.js'

/** 병합 결과에서 점 표기 경로로 값을 꺼낸다. 테스트에서 any를 쓰지 않기 위한 헬퍼. */
function at(value: Json, path: string): unknown {
  let cur: unknown = value
  for (const seg of path.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined
    cur = (cur as Record<string, unknown>)[seg]
  }
  return cur
}

describe('타입별 머지 규칙 (ADR-0006)', () => {
  // ADR-0006에 인용한 CodeRabbit 문서의 예시를 그대로 검증한다.
  const repo: Layer = {
    name: 'Repository YAML',
    value: {
      inheritance: true,
      language: 'de-DE',
      reviews: {
        profile: 'assertive',
        auto_review: { drafts: false },
        path_instructions: [
          { path: 'src/**', instructions: 'Use strict TypeScript settings' },
          { path: 'api/**', instructions: 'Validate API contracts' },
        ],
      },
    },
  }
  const central: Layer = {
    name: 'Central YAML',
    value: {
      inheritance: true,
      language: 'en-US',
      reviews: {
        profile: 'chill',
        request_changes_workflow: true,
        high_level_summary: true,
        auto_review: { enabled: true, drafts: true },
        path_instructions: [
          { path: 'src/**', instructions: 'Follow our coding standards' },
          { path: 'docs/**', instructions: 'Check for grammar and clarity' },
          { path: 'tests/**', instructions: 'Ensure adequate test coverage' },
        ],
      },
      chat: { art: false },
    },
  }

  const { value, provenance } = mergeLayers([repo, central])
  const v = (path: string) => at(value, path)

  it('Scalars: child가 이긴다', () => {
    expect(v('language')).toBe('de-DE')
    expect(v('reviews.profile')).toBe('assertive')
    expect(v('reviews.auto_review.drafts')).toBe(false)
  })

  it('Objects: deep merge로 parent 키가 살아남는다', () => {
    expect(v('reviews.request_changes_workflow')).toBe(true)
    expect(v('reviews.high_level_summary')).toBe(true)
    expect(v('reviews.auto_review.enabled')).toBe(true)
    expect(v('chat.art')).toBe(false)
  })

  it('Arrays: child 먼저, 그 다음 unique parent 항목 append (path로 dedup)', () => {
    expect(v('reviews.path_instructions')).toEqual([
      { path: 'src/**', instructions: 'Use strict TypeScript settings' },
      { path: 'api/**', instructions: 'Validate API contracts' },
      { path: 'docs/**', instructions: 'Check for grammar and clarity' },
      { path: 'tests/**', instructions: 'Ensure adequate test coverage' },
    ])
  })

  it('출처를 추적한다', () => {
    expect(provenance.get('language')).toBe('Repository YAML')
    expect(provenance.get('reviews.request_changes_workflow')).toBe('Central YAML')
    expect(provenance.get('reviews.auto_review.enabled')).toBe('Central YAML')
    expect(provenance.get('reviews.path_instructions')).toBe('Repository YAML + Central YAML')
  })
})

describe('배열 dedup 키', () => {
  const merge = (child: unknown, parent: unknown) =>
    at(
      mergeLayers([
        { name: 'c', value: child },
        { name: 'p', value: parent },
      ]).value,
      'items',
    )

  it('path, label, name, id, key 순으로 식별한다', () => {
    for (const k of ['path', 'label', 'name', 'id', 'key']) {
      const out = merge(
        { items: [{ [k]: 'x', v: 'child' }] },
        { items: [{ [k]: 'x', v: 'parent' }] },
      )
      expect(out, k).toEqual([{ [k]: 'x', v: 'child' }])
    }
  })

  it('키가 없는 항목은 항상 unique로 취급한다', () => {
    const out = merge({ items: [{ a: 1 }] }, { items: [{ a: 1 }] })
    expect(out).toHaveLength(2)
  })

  it('프리미티브 배열은 값 자체로 중복 제거한다 (path_filters 등)', () => {
    const out = merge({ items: ['!dist/**', 'src/**'] }, { items: ['src/**', '!node_modules/**'] })
    expect(out).toEqual(['!dist/**', 'src/**', '!node_modules/**'])
  })

  it('여러 dedup 키가 있으면 앞선 것을 쓴다 (path > name)', () => {
    const out = merge(
      { items: [{ path: 'a', name: 'z', v: 'child' }] },
      { items: [{ path: 'a', name: 'other', v: 'parent' }] },
    )
    expect(out).toEqual([{ path: 'a', name: 'z', v: 'child' }])
  })
})

describe('global overrides', () => {
  it('inheritance 체인이 해석된 뒤 마지막에 적용되어 모든 층을 이긴다', () => {
    const { value, provenance } = mergeLayers([
      { name: 'Organization UI', value: { reviews: { profile: 'quiet' } }, globalOverride: true },
      { name: 'Repository YAML', value: { reviews: { profile: 'assertive' } } },
      { name: 'Central YAML', value: { reviews: { profile: 'chill' } } },
    ])
    expect(at(value, 'reviews.profile')).toBe('quiet')
    expect(provenance.get('reviews.profile')).toBe('Organization UI')
  })

  it('workspace override가 organization override보다 우선한다', () => {
    const { value } = mergeLayers([
      { name: 'Workspace UI', value: { language: 'ko-KR' }, globalOverride: true },
      { name: 'Organization UI', value: { language: 'ja-JP' }, globalOverride: true },
      { name: 'Repository YAML', value: { language: 'en-US' } },
    ])
    expect(at(value, 'language')).toBe('ko-KR')
  })
})

describe('inheritance 체인', () => {
  const L = (name: string, inheritance?: boolean): Layer => ({
    name,
    value: inheritance === undefined ? { mark: name } : { mark: name, inheritance },
  })
  const defaults: Layer = { name: DEFAULTS_LAYER, value: { mark: DEFAULTS_LAYER } }

  it('inheritance가 false이거나 미설정인 첫 레벨에서 중단한다', () => {
    const kept = resolveInheritanceChain([
      L('repo', true),
      L('central', false),
      L('org', true),
      defaults,
    ])
    expect(kept.map((l) => l.name)).toEqual(['repo', 'central', DEFAULTS_LAYER])
  })

  it('최상위가 inheritance 미설정이면 자신만 남는다 (기본 false)', () => {
    const kept = resolveInheritanceChain([L('repo'), L('central', true), defaults])
    expect(kept.map((l) => l.name)).toEqual(['repo', DEFAULTS_LAYER])
  })

  it('전부 true면 체인 전체를 유지한다', () => {
    const kept = resolveInheritanceChain([
      L('repo', true),
      L('central', true),
      L('org', true),
      defaults,
    ])
    expect(kept.map((l) => l.name)).toEqual(['repo', 'central', 'org', DEFAULTS_LAYER])
  })

  it('forceInheritance는 각 레벨의 자기 플래그를 무시한다 (global override의 inheritance:true)', () => {
    const kept = resolveInheritanceChain([L('repo', false), L('central'), L('org'), defaults], {
      forceInheritance: true,
    })
    expect(kept.map((l) => l.name)).toEqual(['repo', 'central', 'org', DEFAULTS_LAYER])
  })

  it('스키마 기본값 레이어는 체인이 중단돼도 항상 최하위로 남는다', () => {
    const kept = resolveInheritanceChain([L('repo'), L('central'), defaults])
    expect(kept.at(-1)?.name).toBe(DEFAULTS_LAYER)
  })

  it('global override는 체인 중단과 무관하게 유지된다', () => {
    const ov: Layer = { name: 'Organization UI', value: {}, globalOverride: true }
    const kept = resolveInheritanceChain([ov, L('repo'), L('central', true), defaults])
    expect(kept.map((l) => l.name)).toEqual(['Organization UI', 'repo', DEFAULTS_LAYER])
  })
})
