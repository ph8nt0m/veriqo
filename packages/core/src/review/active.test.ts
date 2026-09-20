import { describe, expect, it } from 'vitest'
import { pendingWork, trackWork, waitForReviews } from './active.js'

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
