import type { PrSnapshot } from '@veriqo/core'
import { CLUSTER_WINDOW_MS } from '@veriqo/core'
import { describe, expect, it } from 'vitest'
import type { CommandIo } from './review-command.js'
import { type PrState, watchOnce } from './watch-command.js'

const pr = (over: Partial<PrSnapshot> = {}): PrSnapshot => ({
  number: 7,
  headSha: 'head1',
  baseRef: 'main',
  authorLogin: 'ph8nt0m',
  draft: false,
  labels: [],
  ...over,
})

function fakeIo(): { io: CommandIo; out: string[]; err: string[] } {
  const out: string[] = []
  const err: string[] = []
  return { io: { stdout: (s) => out.push(s), stderr: (s) => err.push(s) }, out, err }
}

describe('watch 1회차', () => {
  it('새 PR 을 리뷰한다', async () => {
    const { io, err } = fakeIo()
    const reviewed: number[] = []
    const done = await watchOnce([pr()], new Map(), {}, io, async (p) => {
      reviewed.push(p.number)
    })
    expect(done).toEqual([7])
    expect(reviewed).toEqual([7])
    expect(err.some((l) => l.includes('리뷰 시작'))).toBe(true)
  })

  it('같은 head 를 두 번 리뷰하지 않는다', async () => {
    const state = new Map<number, PrState>()
    const { io } = fakeIo()
    let count = 0
    const run = async () =>
      await watchOnce([pr()], state, {}, io, async () => {
        count += 1
      })
    await run()
    await run()
    await run()
    expect(count).toBe(1)
  })

  it('head 가 바뀌면 다시 리뷰한다', async () => {
    const state = new Map<number, PrState>()
    const { io } = fakeIo()
    const heads: string[] = []
    const push = async (p: PrSnapshot): Promise<void> => {
      heads.push(p.headSha)
    }
    await watchOnce([pr({ headSha: 'a' })], state, {}, io, push)
    await watchOnce([pr({ headSha: 'b' })], state, {}, io, push)
    expect(heads).toEqual(['a', 'b'])
  })

  it('게이팅에 걸린 PR 은 리뷰하지 않는다', async () => {
    const { io, err } = fakeIo()
    let count = 0
    await watchOnce([pr({ draft: true })], new Map(), {}, io, async () => {
      count += 1
    })
    expect(count).toBe(0)
    expect(err.some((l) => l.includes('건너뜀') && l.includes('draft'))).toBe(true)
  })

  it('건너뜀 이유를 매 회차마다 반복하지 않는다', async () => {
    const state = new Map<number, PrState>()
    const { io, err } = fakeIo()
    const noop = async () => {}
    await watchOnce([pr({ draft: true })], state, {}, io, noop)
    await watchOnce([pr({ draft: true })], state, {}, io, noop)
    await watchOnce([pr({ draft: true })], state, {}, io, noop)
    expect(err.filter((l) => l.includes('건너뜀'))).toHaveLength(1)
  })
})

describe('푸시 클러스터', () => {
  it('연속 푸시 중에는 리뷰를 미룬다', async () => {
    // 매번 리뷰하면 쿼터를 태우고 코멘트가 쌓인다.
    const state = new Map<number, PrState>()
    const { io, err } = fakeIo()
    let count = 0
    const review = async () => {
      count += 1
    }
    const t = 1_000_000
    // 첫 관측 (푸시로 세지 않는다) → 리뷰
    await watchOnce([pr({ headSha: 'a' })], state, {}, io, review, t)
    // 세 번 연속 head 변경
    await watchOnce([pr({ headSha: 'b' })], state, {}, io, review, t + 1000)
    await watchOnce([pr({ headSha: 'c' })], state, {}, io, review, t + 2000)
    await watchOnce([pr({ headSha: 'd' })], state, {}, io, review, t + 3000)

    expect(err.some((l) => l.includes('푸시 3회'))).toBe(true)
    // a, b, c 는 리뷰되고 d 에서 클러스터로 미뤄진다
    expect(count).toBe(3)
  })

  it('창이 지나면 다시 리뷰한다', async () => {
    const state = new Map<number, PrState>()
    const { io } = fakeIo()
    let count = 0
    const review = async () => {
      count += 1
    }
    const t = 1_000_000
    await watchOnce([pr({ headSha: 'a' })], state, {}, io, review, t)
    await watchOnce([pr({ headSha: 'b' })], state, {}, io, review, t + 1000)
    await watchOnce([pr({ headSha: 'c' })], state, {}, io, review, t + 2000)
    await watchOnce([pr({ headSha: 'd' })], state, {}, io, review, t + 3000)
    const before = count
    // 5분 뒤에는 창 밖이라 클러스터가 아니다
    await watchOnce([pr({ headSha: 'd' })], state, {}, io, review, t + CLUSTER_WINDOW_MS + 5000)
    expect(count).toBe(before + 1)
  })

  it('첫 관측을 푸시로 세지 않는다', async () => {
    // watch 를 켠 시점에 이미 있던 PR 이 클러스터로 오인되면 안 된다.
    const state = new Map<number, PrState>()
    const { io, err } = fakeIo()
    await watchOnce([pr(), pr({ number: 8 }), pr({ number: 9 })], state, {}, io, async () => {})
    expect(err.some((l) => l.includes('푸시'))).toBe(false)
  })
})

describe('실패 격리', () => {
  it('한 PR 이 실패해도 나머지를 계속 본다', async () => {
    const { io, err } = fakeIo()
    const seen: number[] = []
    const done = await watchOnce(
      [pr({ number: 1 }), pr({ number: 2 })],
      new Map(),
      {},
      io,
      async (p) => {
        seen.push(p.number)
        if (p.number === 1) throw new Error('터졌다')
      },
    )
    expect(seen).toEqual([1, 2])
    // 실패한 것은 리뷰 완료로 세지 않는다
    expect(done).toEqual([2])
    expect(err.some((l) => l.includes('리뷰 실패'))).toBe(true)
  })

  it('실패한 head 는 다음 회차에 다시 시도한다', async () => {
    const state = new Map<number, PrState>()
    const { io } = fakeIo()
    let attempts = 0
    const review = async () => {
      attempts += 1
      if (attempts === 1) throw new Error('일시적 실패')
    }
    await watchOnce([pr()], state, {}, io, review)
    await watchOnce([pr()], state, {}, io, review)
    expect(attempts).toBe(2)
  })
})
