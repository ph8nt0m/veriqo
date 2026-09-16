import { describe, expect, it } from 'vitest'
import type { CodeRabbitConfig } from './generated/types.js'
import { configPreview, searchConfigKeys } from './preview.js'

const preview = (config: CodeRabbitConfig, files?: string[]) =>
  configPreview({ config, ...(files !== undefined ? { files } : {}) })

const row = (config: CodeRabbitConfig, label: string, files?: string[]) =>
  preview(config, files).rows.find((r) => r.label === label)

describe('결과를 보여준다', () => {
  it('profile 의 뜻이 아니라 결과를 적는다', () => {
    const r = row({}, 'profile')
    expect(r?.value).toBe('chill')
    expect(r?.effect).toContain('버리지 않는다')
  })

  it('assertive 는 다르게 말한다', () => {
    expect(row({ reviews: { profile: 'assertive' } }, 'profile')?.effect).toContain('인라인')
  })

  it('자동 리뷰를 끄면 경고한다 — 조용해지는 쪽은 눈에 띄어야 한다', () => {
    const r = row({ reviews: { auto_review: { enabled: false } } }, '자동 리뷰')
    expect(r?.value).toBe('꺼짐')
    expect(r?.warn).toBe(true)
  })

  it('켜져 있으면 경고하지 않는다', () => {
    expect(row({}, '자동 리뷰')?.warn).toBeUndefined()
  })

  it('opt_out 은 되돌릴 수 없다고 말한다', () => {
    const c = { knowledge_base: { opt_out: true } } as unknown as CodeRabbitConfig
    const r = row(c, 'knowledge_base.opt_out')
    expect(r?.warn).toBe(true)
    expect(r?.effect).toContain('되돌릴 수 없다')
  })

  it('opt_out 이 꺼져 있으면 줄을 만들지 않는다', () => {
    expect(row({}, 'knowledge_base.opt_out')).toBeUndefined()
  })

  it('승인 지연 0 은 즉시라고 말한다', () => {
    expect(row({}, 'learnings 승인 지연')?.effect).toContain('바로')
  })

  it('꺼진 Finishing Touches 를 나열한다', () => {
    const c = {
      reviews: { finishing_touches: { simplify: { enabled: false } } },
    } as unknown as CodeRabbitConfig
    expect(row(c, '꺼진 Finishing Touches')?.value).toBe('simplify')
  })
})

describe('경로 관련', () => {
  it('제외될 파일 이름을 보여준다 — 개수만으로는 실수를 못 잡는다', () => {
    const p = preview({ reviews: { path_filters: ['!src/gen/**'] } }, ['src/gen/a.ts', 'src/b.ts'])
    expect(p.excluded.map((e) => e.path)).toContain('src/gen/a.ts')
    expect(p.excluded.map((e) => e.path)).not.toContain('src/b.ts')
  })

  it('path instruction 이 몇 개 파일에 걸리는지 센다', () => {
    const c = {
      reviews: { path_instructions: [{ path: '**/*.ts', instructions: 'x' }] },
    } as CodeRabbitConfig
    const p = preview(c, ['a.ts', 'b.ts', 'c.md'])
    expect(p.instructions[0]).toEqual({ path: '**/*.ts', files: 2 })
  })

  it('변경 파일을 모르면 모른다고 말한다 — 아는 척하지 않는다', () => {
    const p = preview({})
    expect(p.unknown.join()).toContain('변경 파일을 몰라')
  })

  it('파일을 주면 그 항목은 모른다고 하지 않는다', () => {
    const p = preview({}, ['a.ts'])
    expect(p.unknown.join()).not.toContain('변경 파일을 몰라')
  })

  it('모델이 무엇을 지적할지는 항상 모른다고 말한다', () => {
    expect(preview({}, ['a.ts']).unknown.join()).toContain('리뷰를 돌려야')
  })
})

describe('설정 키 검색', () => {
  const c = {
    reviews: { profile: 'chill', path_instructions: [], auto_review: { enabled: true } },
    language: 'ko',
  } as CodeRabbitConfig

  it('점 표기로 찾는다', () => {
    expect(searchConfigKeys(c, 'auto_review')).toContain('reviews.auto_review')
  })

  it('중첩 키도 찾는다', () => {
    expect(searchConfigKeys(c, 'enabled')).toContain('reviews.auto_review.enabled')
  })

  it('빈 질의는 아무것도 안 준다', () => {
    expect(searchConfigKeys(c, '  ')).toEqual([])
  })

  it('대소문자를 무시한다', () => {
    expect(searchConfigKeys(c, 'PROFILE')).toContain('reviews.profile')
  })

  it('없으면 빈 배열이다', () => {
    expect(searchConfigKeys(c, 'nope')).toEqual([])
  })
})
