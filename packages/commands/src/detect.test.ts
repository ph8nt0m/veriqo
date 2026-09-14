import { describe, expect, it } from 'vitest'
import { type CommentLike, detectCommands, ownCommentIds, siteOf } from './detect.js'
import { parseCommand } from './parse.js'

const SELF = 'veriqo-bot'

const c = (over: Partial<CommentLike> = {}): CommentLike => ({
  id: 1,
  body: '@veriqo review',
  kind: 'issue',
  author: 'dongjun',
  authorIsBot: false,
  createdAt: '2026-09-14T00:00:00Z',
  ...over,
})

/** `createdAt` 을 **없는 키로** 만든다. `undefined` 대입은 exactOptionalPropertyTypes 가 막는다 */
const noTime = (over: Partial<CommentLike> = {}): CommentLike => {
  const { createdAt: _drop, ...rest } = c(over)
  return rest
}

describe('자리 판정', () => {
  it('PR 대화 코멘트는 pr_comment 다', () => {
    expect(siteOf(c({ kind: 'issue' }), new Set()).site).toBe('pr_comment')
  })

  it('인라인 코멘트는 스레드 안이다', () => {
    expect(siteOf(c({ kind: 'review' }), new Set()).site).toBe('review_thread_reply')
  })

  it('우리 코멘트 답글은 가장 구체적인 자리로 본다', () => {
    const r = siteOf(c({ kind: 'review', inReplyToId: 99 }), new Set([99]))
    expect(r.site).toBe('veriqo_comment_reply')
    // 같은 자리가 스레드 답글도 겸한다 — 아니면 autofix 가 여기서 안 먹는다.
    expect(r.alsoAllow).toContain('review_thread_reply')
  })

  it('남의 코멘트 답글은 우리 코멘트 답글이 아니다', () => {
    expect(siteOf(c({ kind: 'review', inReplyToId: 7 }), new Set([99])).site).toBe(
      'review_thread_reply',
    )
  })
})

describe('겸하는 자리', () => {
  it('우리 코멘트 답글에서 local commit 과 autofix 가 둘 다 된다', () => {
    const site = 'veriqo_comment_reply' as const
    const also = ['review_thread_reply'] as const
    expect(parseCommand('@veriqo local commit', { site, alsoAllow: also }).kind).toBe('command')
    expect(parseCommand('@veriqo autofix', { site, alsoAllow: also }).kind).toBe('command')
  })

  it('겸하지 않는 자리는 여전히 거부한다', () => {
    const r = parseCommand('@veriqo ignore', {
      site: 'veriqo_comment_reply',
      alsoAllow: ['review_thread_reply'],
    })
    expect(r.kind).toBe('wrong_site')
  })
})

describe('명령 감지', () => {
  it('우리 코멘트에는 반응하지 않는다 — 무한 루프가 된다', () => {
    const got = detectCommands([c({ author: SELF })], { selfLogin: SELF })
    expect(got).toEqual([])
  })

  it('로그인 대소문자를 가리지 않는다', () => {
    expect(detectCommands([c({ author: 'Veriqo-Bot' })], { selfLogin: SELF })).toEqual([])
  })

  it('이미 처리한 코멘트를 다시 처리하지 않는다', () => {
    const got = detectCommands([c({ id: 5 })], {
      selfLogin: SELF,
      processed: { issue: new Set([5]), review: new Set() },
    })
    expect(got).toEqual([])
  })

  it('종류가 다르면 같은 id 라도 막지 않는다', () => {
    // issue 500 을 처리했다고 review 500 을 건너뛰면 명령이 삼켜진다.
    const got = detectCommands([c({ id: 500, kind: 'review' })], {
      selfLogin: SELF,
      processed: { issue: new Set([500]), review: new Set() },
    })
    expect(got).toHaveLength(1)
  })

  it('봇의 명령은 기본으로 무시한다', () => {
    const bot = c({ author: 'dependabot[bot]', authorIsBot: true })
    expect(detectCommands([bot], { selfLogin: SELF })).toEqual([])
    expect(detectCommands([bot], { selfLogin: SELF, includeBots: true })).toHaveLength(1)
  })

  it('빈 코멘트를 건너뛴다', () => {
    expect(detectCommands([c({ body: '   ' })], { selfLogin: SELF })).toEqual([])
  })

  it('오래된 것부터 처리한다', () => {
    // `pause` 뒤에 `resume` 이 왔으면 그 순서여야 한다.
    const got = detectCommands(
      [
        c({ id: 2, createdAt: '2026-09-14T02:00:00Z', body: '@veriqo resume' }),
        c({ id: 1, createdAt: '2026-09-14T01:00:00Z', body: '@veriqo pause' }),
      ],
      { selfLogin: SELF },
    )
    expect(got.map((g) => g.comment.id)).toEqual([1, 2])
  })

  it('시각이 없으면 id 순으로 본다', () => {
    const got = detectCommands([noTime({ id: 9 }), noTime({ id: 3 })], { selfLogin: SELF })
    expect(got.map((g) => g.comment.id)).toEqual([3, 9])
  })

  it('깨진 시각을 id 로 대신한다 — 정렬이 NaN 으로 무너지면 안 된다', () => {
    const got = detectCommands(
      [c({ id: 9, createdAt: 'not-a-date' }), c({ id: 3, createdAt: 'also-bad' })],
      { selfLogin: SELF },
    )
    expect(got.map((g) => g.comment.id)).toEqual([3, 9])
  })

  it('자리를 함께 돌려준다', () => {
    const got = detectCommands([c({ kind: 'review', inReplyToId: 42 })], {
      selfLogin: SELF,
      ownCommentIds: new Set([42]),
    })
    expect(got[0]?.site).toBe('veriqo_comment_reply')
  })
})

describe('우리 코멘트 식별', () => {
  it('로그인으로 가린다 — 본문 마커로 가리면 인용까지 잡힌다', () => {
    const ids = ownCommentIds(
      [c({ id: 1, author: SELF }), c({ id: 2, author: 'dongjun', body: '> 우리 코멘트 인용' })],
      SELF,
    )
    expect([...ids]).toEqual([1])
  })

  it('작성자가 없으면 우리 것으로 보지 않는다', () => {
    const { author: _drop, ...anon } = c({ id: 1 })
    expect(ownCommentIds([anon], SELF).size).toBe(0)
  })
})
