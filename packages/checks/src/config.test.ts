import { readFileSync } from 'node:fs'
import type { CodeRabbitConfig } from '@veriqo/config'
import { describe, expect, it } from 'vitest'
import { validateCustomChecks } from './agent.js'
import {
  canBlockMerge,
  postMergeFrom,
  preMergeFrom,
  requestChangesEnabled,
  requestedReviewersOnly,
} from './config.js'
import { DEFAULT_MODE } from './types.js'

const cfg = (reviews: unknown): CodeRabbitConfig => ({ reviews }) as CodeRabbitConfig

describe('pre-merge 설정 읽기', () => {
  it('비어 있으면 빈 설정이다 — 기본값을 여기서 정하지 않는다', () => {
    expect(preMergeFrom(cfg({}))).toEqual({})
    expect(preMergeFrom({} as CodeRabbitConfig)).toEqual({})
  })

  it('docstrings 의 모드와 임계를 옮긴다', () => {
    const r = preMergeFrom(
      cfg({ pre_merge_checks: { docstrings: { mode: 'error', threshold: 60 } } }),
    )
    expect(r.docstrings).toEqual({ mode: 'error', threshold: 60 })
  })

  it('주지 않은 필드는 키를 만들지 않는다', () => {
    const r = preMergeFrom(cfg({ pre_merge_checks: { docstrings: { mode: 'warning' } } }))
    expect(r.docstrings).not.toHaveProperty('threshold')
  })

  it('title 의 requirements 를 옮긴다', () => {
    const r = preMergeFrom(
      cfg({ pre_merge_checks: { title: { mode: 'error', requirements: '50자 이내' } } }),
    )
    expect(r.title?.requirements).toBe('50자 이내')
  })

  it('네 체크를 모두 읽는다', () => {
    const r = preMergeFrom(
      cfg({
        pre_merge_checks: {
          docstrings: { mode: 'off' },
          title: { mode: 'warning' },
          description: { mode: 'error' },
          issue_assessment: { mode: 'warning' },
        },
      }),
    )
    expect(Object.keys(r).sort()).toEqual([
      'description',
      'docstrings',
      'issue_assessment',
      'title',
    ])
  })
})

describe('머지를 막을 수 있는 체크', () => {
  it('체크가 없으면 막지 않는다', () => {
    expect(canBlockMerge({})).toBe(false)
  })

  it('기본 모드(warning)는 막지 않는다', () => {
    expect(canBlockMerge({ title: {}, description: { mode: 'warning' } })).toBe(false)
    expect(canBlockMerge({ docstrings: { mode: 'off' } })).toBe(false)
  })

  it('error 모드가 하나라도 있으면 막는다', () => {
    expect(canBlockMerge({ title: { mode: 'error' } })).toBe(true)
    expect(canBlockMerge({ issue_assessment: { mode: 'error' } })).toBe(true)
  })

  it('커스텀 체크도 센다', () => {
    expect(
      canBlockMerge({ custom_checks: [{ name: 'x', instructions: 'y', mode: 'error' }] }),
    ).toBe(true)
    expect(canBlockMerge({ custom_checks: [{ name: 'x', instructions: 'y' }] })).toBe(false)
  })

  it('설정 파일에서 읽은 그대로 판정한다', () => {
    const r = preMergeFrom(cfg({ pre_merge_checks: { title: { mode: 'error' } } }))
    expect(canBlockMerge(r)).toBe(true)
  })
})

describe('커스텀 체크 읽기', () => {
  it('옮긴다', () => {
    const r = preMergeFrom(
      cfg({
        pre_merge_checks: {
          custom_checks: [{ name: '티켓', instructions: '제목에 티켓 번호', mode: 'error' }],
        },
      }),
    )
    expect(r.custom_checks).toEqual([
      { name: '티켓', instructions: '제목에 티켓 번호', mode: 'error' },
    ])
  })

  it('빠진 필드를 조용히 버리지 않는다 — 검증이 잡게 한다', () => {
    // 여기서 버리면 사용자는 자기 체크가 왜 안 도는지 알 수 없다.
    const r = preMergeFrom(cfg({ pre_merge_checks: { custom_checks: [{ mode: 'error' }] } }))
    expect(r.custom_checks).toHaveLength(1)
    expect(validateCustomChecks(r.custom_checks ?? [])).toHaveLength(2)
  })

  it('없으면 키를 만들지 않는다', () => {
    expect(preMergeFrom(cfg({ pre_merge_checks: {} }))).not.toHaveProperty('custom_checks')
  })
})

describe('post-merge 액션 읽기', () => {
  it('튜플을 배열로 편다', () => {
    const r = postMergeFrom(
      cfg({
        post_merge_actions: [
          { name: 'a', prompt: 'p' },
          { name: 'b', prompt: 'q' },
        ],
      }),
    )
    expect(r.map((x) => x.name)).toEqual(['a', 'b'])
  })

  it('enabled:false 를 뺀다 — 한도 검증이 꺼진 것까지 세면 안 된다', () => {
    const r = postMergeFrom(
      cfg({
        post_merge_actions: [
          { name: 'a', prompt: 'p', enabled: false },
          { name: 'b', prompt: 'q' },
        ],
      }),
    )
    expect(r.map((x) => x.name)).toEqual(['b'])
  })

  it('enabled 를 명시하지 않으면 켜진 것이다', () => {
    expect(postMergeFrom(cfg({ post_merge_actions: [{ name: 'a', prompt: 'p' }] }))).toHaveLength(1)
  })

  it('없으면 빈 배열이다', () => {
    expect(postMergeFrom(cfg({}))).toEqual([])
    expect(postMergeFrom({} as CodeRabbitConfig)).toEqual([])
  })
})

describe('오버라이드·워크플로 플래그', () => {
  it('둘 다 기본 false 다', () => {
    expect(requestedReviewersOnly(cfg({}))).toBe(false)
    expect(requestChangesEnabled(cfg({}))).toBe(false)
  })

  it('켜면 읽는다', () => {
    expect(
      requestedReviewersOnly(
        cfg({ pre_merge_checks: { override_requested_reviewers_only: true } }),
      ),
    ).toBe(true)
    expect(requestChangesEnabled(cfg({ request_changes_workflow: true }))).toBe(true)
  })
})

describe('공식 스키마 기본값', () => {
  it('내장 체크 4종이 전부 warning 이다', () => {
    // **스키마 값을 손으로 전사하지 않는다** (ADR-0006). 정본을 읽어 확인한다.
    // 이 기본값이 바뀌면 체크가 설정 없이 도는지 여부가 달라진다.
    const schema = JSON.parse(
      readFileSync(
        new URL('../../config/schema/coderabbit-schema.v2.json', import.meta.url),
        'utf8',
      ),
    ) as Record<string, unknown>

    const find = (o: unknown): Record<string, unknown> | undefined => {
      if (o === null || typeof o !== 'object') return undefined
      const rec = o as Record<string, unknown>
      const props = rec.properties as Record<string, unknown> | undefined
      if (props?.pre_merge_checks !== undefined) {
        return props.pre_merge_checks as Record<string, unknown>
      }
      for (const v of Object.values(rec)) {
        const r = find(v)
        if (r !== undefined) return r
      }
      return undefined
    }

    const pm = find(schema)
    expect(pm).toBeDefined()
    const props = pm?.properties as Record<string, Record<string, unknown>>
    for (const name of ['docstrings', 'title', 'description', 'issue_assessment']) {
      const mode = (props[name]?.properties as Record<string, { default?: string }>)?.mode
      expect(mode?.default, name).toBe(DEFAULT_MODE)
    }
  })

  it('override_requested_reviewers_only 기본은 false 다', () => {
    expect(requestedReviewersOnly(cfg({ pre_merge_checks: {} }))).toBe(false)
  })
})
