import { describe, expect, it } from 'vitest'
import {
  type ActiveReview,
  pendingWork,
  supersedeReview,
  trackReview,
  trackWork,
  waitForReviews,
} from './active.js'

/**
 * 재시작 대기는 **게시까지** 기다려야 한다.
 *
 * `runReview` 가 끝난 뒤에도 워크스루·인라인·상태 체크가 남아 있다. 그 사이에
 * 데몬이 내려가면 PR 에 `pending` 이 남고(필수 체크면 머지가 막힌다) 처리 기록이
 * 없어 다음 데몬이 같은 head 를 처음부터 다시 리뷰한다 — 실측으로 그렇게 됐다
 * (acme-infra#101, 2026-09-20 23:56: finding 3개를 찾은 직후 잘렸다).
 */
describe('게시까지 기다리는 재시작 대기', () => {
  it('게시가 남아 있으면 기다리고, 끝나면 돌아온다', async () => {
    const end = trackWork()
    expect(pendingWork()).toBe(1)
    let done = false
    const waiting = waitForReviews(10).then(() => {
      done = true
    })
    await new Promise((r) => setTimeout(r, 60))
    expect(done, '게시가 남았는데 내려갔다').toBe(false)
    end()
    await waiting
    expect(done).toBe(true)
    expect(pendingWork()).toBe(0)
  })

  it('두 번 끝내도 셈이 음수가 되지 않는다 — 음수가 되면 다음 재시작이 안 기다린다', () => {
    const end = trackWork()
    end()
    end()
    expect(pendingWork()).toBe(0)
  })

  it('여럿이 겹치면 마지막이 끝날 때까지 기다린다', async () => {
    const a = trackWork()
    const b = trackWork()
    expect(pendingWork()).toBe(2)
    let done = false
    const waiting = waitForReviews(10).then(() => {
      done = true
    })
    a()
    await new Promise((r) => setTimeout(r, 40))
    expect(done).toBe(false)
    b()
    await waiting
    expect(done).toBe(true)
  })
})

/**
 * 새 푸시가 오면 **낡은 head 를 보던 리뷰를 끊는다.**
 *
 * 같은 PR 의 리뷰는 한 번에 하나만 돈다(작업 트리가 하나다). 그래서 새 푸시는 앞
 * 리뷰가 끝나기를 기다렸는데, 그 앞 리뷰는 이미 폐기된 커밋을 보고 있다.
 *
 * 실측 (2026-09-22, acme-app#131): 18:20 푸시의 리뷰가 40분 상한까지 돌았고
 * 19:23 의 다음 푸시는 그것이 19:52 에 끝날 때까지 **30분을 기다렸다.** 그동안
 * Devin 자리는 3/8 로 비어 있었다.
 */
describe('새 푸시가 낡은 리뷰를 끊는다', () => {
  const start = (id: number, over: Partial<ActiveReview> = {}) => {
    const c = new AbortController()
    const stop = trackReview(
      { id, repoId: 'github.com/acme/app', startedAt: id, prNumber: 7, headSha: 'old', ...over },
      c,
    )
    return { c, stop }
  }

  it('같은 PR 의 낡은 head 를 끊고 그 id 를 알려 준다', () => {
    const a = start(1)
    expect(supersedeReview('github.com/acme/app', 7, 'new')).toEqual([1])
    expect(a.c.signal.aborted).toBe(true)
    a.stop()
  })

  it('같은 head 는 끊지 않는다 — 그 리뷰가 지금 볼 커밋이다', () => {
    const a = start(2, { headSha: 'same' })
    expect(supersedeReview('github.com/acme/app', 7, 'same')).toEqual([])
    expect(a.c.signal.aborted).toBe(false)
    a.stop()
  })

  it('다른 PR·다른 리포는 건드리지 않는다', () => {
    const other = start(3, { prNumber: 8 })
    const elsewhere = start(4, { repoId: 'github.com/acme/web' })
    expect(supersedeReview('github.com/acme/app', 7, 'new')).toEqual([])
    expect(other.c.signal.aborted).toBe(false)
    expect(elsewhere.c.signal.aborted).toBe(false)
    other.stop()
    elsewhere.stop()
  })

  it('head 를 모르는 리뷰는 끊지 않는다 — 무엇을 보는지 모르면 근거가 없다', () => {
    const c = new AbortController()
    const stop = trackReview({ id: 5, repoId: 'github.com/acme/app', startedAt: 5, prNumber: 7 }, c)
    expect(supersedeReview('github.com/acme/app', 7, 'new')).toEqual([])
    expect(c.signal.aborted).toBe(false)
    stop()
  })

  it('끊을 것이 없으면 빈 배열이다', () => {
    expect(supersedeReview('github.com/acme/app', 999, 'new')).toEqual([])
  })
})
