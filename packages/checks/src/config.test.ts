import type { CodeRabbitConfig } from '@veriqo/config'
import { describe, expect, it } from 'vitest'
import { validateCustomChecks } from './agent.js'
import {
  postMergeFrom,
  preMergeFrom,
  requestChangesEnabled,
  requestedReviewersOnly,
} from './config.js'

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
