import { describe, expect, it, vi } from 'vitest'
import { type CommentLike, NONE_PROCESSED, type ProcessedIds } from './detect.js'
import type { CommandResult, HandlerMap } from './dispatch.js'
import { type PollDeps, pollCommands } from './poll.js'

const SELF = 'veriqo-bot'
const REPO = 'github.com/acme/app'

const c = (over: Partial<CommentLike> = {}): CommentLike => ({
  id: 1,
  body: '@veriqo review',
  kind: 'issue',
  author: 'dongjun',
  authorIsBot: false,
  createdAt: '2026-09-14T00:00:00Z',
  ...over,
})

type Recorded = { comment: CommentLike; command?: string; acted: boolean }
type Replied = { body: string; site: string; inReplyToId?: number }

function deps(over: Partial<PollDeps> = {}): PollDeps & {
  replies: Replied[]
  records: Recorded[]
} {
  const replies: Replied[] = []
  const records: Recorded[] = []
  return {
    selfLogin: SELF,
    processed: NONE_PROCESSED,
    handlers: {},
    reply: async (r) => {
      replies.push(r)
    },
    markProcessed: async (r) => {
      records.push(r)
    },
    replies,
    records,
    ...over,
  }
}

const ok = (): HandlerMap => ({
  review: async (): Promise<CommandResult> => ({ acted: true, reply: '리뷰했다' }),
})

describe('폴링 1회', () => {
  it('명령을 처리하고 응답하고 기록한다', async () => {
    const d = deps({ handlers: ok() })
    const out = await pollCommands({ repoId: REPO, prNumber: 7, comments: [c()] }, d)
    expect(out).toEqual({ handled: 1, acted: 1, replied: 1 })
    expect(d.replies[0]?.body).toBe('리뷰했다')
    expect(d.records[0]?.command).toBe('review')
    expect(d.records[0]?.acted).toBe(true)
  })

  it('응답을 보낸 뒤에 기록한다', async () => {
    // 먼저 기록하고 응답에서 죽으면 사용자는 명령이 삼켜진 것으로 본다.
    const order: string[] = []
    const d = deps({
      handlers: ok(),
      reply: async () => {
        order.push('reply')
      },
      markProcessed: async () => {
        order.push('mark')
      },
    })
    await pollCommands({ repoId: REPO, prNumber: 7, comments: [c()] }, d)
    expect(order).toEqual(['reply', 'mark'])
  })

  it('응답이 실패해도 기록한다 — 아니면 같은 명령이 다시 돈다', async () => {
    const d = deps({
      handlers: ok(),
      reply: async () => {
        throw new Error('GitHub 실패')
      },
    })
    const out = await pollCommands({ repoId: REPO, prNumber: 7, comments: [c()] }, d)
    expect(out.replied).toBe(0)
    expect(d.records).toHaveLength(1)
  })

  it('우리에게 온 것이 아니면 기록하지 않는다', async () => {
    // 나중에 편집되어 명령이 될 수 있다. 미리 기록하면 그때 처리 못 한다.
    const d = deps()
    const out = await pollCommands(
      { repoId: REPO, prNumber: 7, comments: [c({ body: 'LGTM' })] },
      d,
    )
    expect(out.handled).toBe(0)
    expect(d.records).toEqual([])
  })

  it('이미 처리한 코멘트를 건너뛴다', async () => {
    const processed: ProcessedIds = { issue: new Set([1]), review: new Set() }
    const d = deps({ handlers: ok(), processed })
    const out = await pollCommands({ repoId: REPO, prNumber: 7, comments: [c()] }, d)
    expect(out.handled).toBe(0)
  })

  it('우리 코멘트에 반응하지 않는다', async () => {
    const d = deps({ handlers: ok() })
    const out = await pollCommands(
      { repoId: REPO, prNumber: 7, comments: [c({ author: SELF })] },
      d,
    )
    expect(out.handled).toBe(0)
  })

  it('오래된 것부터 순서대로 처리한다', async () => {
    // 병렬로 돌리면 pause 와 resume 이 뒤집힌다.
    const seen: string[] = []
    const handlers: HandlerMap = {
      pause: async () => {
        seen.push('pause')
        return { acted: true }
      },
      resume: async () => {
        seen.push('resume')
        return { acted: true }
      },
    }
    const d = deps({ handlers })
    await pollCommands(
      {
        repoId: REPO,
        prNumber: 7,
        comments: [
          c({ id: 2, body: '@veriqo resume', createdAt: '2026-09-14T02:00:00Z' }),
          c({ id: 1, body: '@veriqo pause', createdAt: '2026-09-14T01:00:00Z' }),
        ],
      },
      d,
    )
    expect(seen).toEqual(['pause', 'resume'])
  })

  it('안내만 돌려준 것은 acted 가 아니다', async () => {
    const d = deps()
    const out = await pollCommands(
      { repoId: REPO, prNumber: 7, comments: [c({ body: '@veriqo help' })] },
      d,
    )
    expect(out.handled).toBe(1)
    expect(out.acted).toBe(0)
    expect(out.replied).toBe(1)
    expect(d.records[0]?.acted).toBe(false)
  })

  it('자리가 틀린 명령도 안내하고 기록한다', async () => {
    const d = deps({ handlers: ok() })
    const out = await pollCommands(
      { repoId: REPO, prNumber: 7, comments: [c({ body: '@veriqo ignore' })] },
      d,
    )
    expect(out.acted).toBe(0)
    expect(d.replies[0]?.body).toContain('PR 설명')
    expect(d.records).toHaveLength(1)
  })
})

describe('응답 위치', () => {
  it('PR 대화 코멘트에는 PR 대화로 답한다', async () => {
    const d = deps({ handlers: ok() })
    await pollCommands({ repoId: REPO, prNumber: 7, comments: [c({ kind: 'issue' })] }, d)
    expect(d.replies[0]?.inReplyToId).toBeUndefined()
  })

  it('스레드 루트에는 그 스레드로 답한다', async () => {
    // PR 대화에 답하면 어느 지적에 대한 답인지 알 수 없다.
    const d = deps({
      handlers: { autofix: async () => ({ acted: true, reply: '고쳤다' }) },
    })
    await pollCommands(
      {
        repoId: REPO,
        prNumber: 7,
        comments: [c({ id: 42, kind: 'review', body: '@veriqo autofix' })],
      },
      d,
    )
    expect(d.replies[0]?.inReplyToId).toBe(42)
  })

  it('스레드 답글에는 루트로 답한다', async () => {
    const d = deps({
      handlers: { autofix: async () => ({ acted: true, reply: '고쳤다' }) },
    })
    await pollCommands(
      {
        repoId: REPO,
        prNumber: 7,
        comments: [c({ id: 43, kind: 'review', inReplyToId: 42, body: '@veriqo autofix' })],
      },
      d,
    )
    expect(d.replies[0]?.inReplyToId).toBe(42)
  })

  it('우리 코멘트 답글에서 local commit 이 동작한다', async () => {
    const handler = vi.fn(async () => ({ acted: true, reply: '커밋했다' }))
    const d = deps({
      handlers: { 'local commit': handler },
      // 우리가 쓴 루트 코멘트
    })
    await pollCommands(
      {
        repoId: REPO,
        prNumber: 7,
        comments: [
          c({ id: 42, kind: 'review', author: SELF, body: '지적' }),
          c({ id: 43, kind: 'review', inReplyToId: 42, body: 'local commit' }),
        ],
      },
      d,
    )
    expect(handler).toHaveBeenCalledOnce()
    expect(d.replies[0]?.site).toBe('veriqo_comment_reply')
  })
})

describe('자연어', () => {
  it('핸들러가 있으면 넘기고 기록한다', async () => {
    const onNatural = vi.fn(async () => ({ acted: false, reply: '답변' }))
    const d = deps({ onNatural })
    const out = await pollCommands(
      { repoId: REPO, prNumber: 7, comments: [c({ body: '@veriqo 이거 왜 이래?' })] },
      d,
    )
    expect(onNatural).toHaveBeenCalledOnce()
    expect(out.handled).toBe(1)
    expect(d.records[0]?.command).toBeUndefined()
  })

  it('핸들러가 없으면 지나간다', async () => {
    const d = deps()
    const out = await pollCommands(
      { repoId: REPO, prNumber: 7, comments: [c({ body: '@veriqo 이거 왜 이래?' })] },
      d,
    )
    expect(out.handled).toBe(0)
    expect(d.records).toEqual([])
  })
})
