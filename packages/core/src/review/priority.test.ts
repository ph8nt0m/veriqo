import { describe, expect, it } from 'vitest'
import { Semaphore } from './pool.js'
import { MAX_SIZE_PENALTY_MS, queuePriority, sizePenaltyMs, withQueuePriority } from './priority.js'

/** `hunks[].lines` 만 보므로 줄 수만 맞춘 가짜 diff */
const filesWith = (lines: number) => [
  { hunks: [{ lines: Array.from({ length: lines }, () => '+a') }] },
]

/**
 * 자리 줄 순서.
 *
 * 실측 (2026-09-22, 성공 72건): 푸시→게시 중앙값 18.2분인데 상위 10% 는 38.9분이었고
 * 그 꼬리는 대부분 **대기**였다 (최대 55.5분 = 대기 34.3 + 실행 21.2). 자리가 도착
 * 순서로만 나가면 1파일 PR 이 49파일 PR 뒤에서 기다린다.
 */
describe('크기 벌점', () => {
  it('작은 변경은 벌점이 거의 없다', () => {
    expect(sizePenaltyMs(filesWith(16))).toBeLessThan(15_000)
  })

  it('큰 변경일수록 늦게 받는다', () => {
    const small = sizePenaltyMs(filesWith(50))
    const big = sizePenaltyMs(filesWith(1500))
    expect(big).toBeGreaterThan(small)
    // 100줄을 1분으로 환산한다.
    expect(sizePenaltyMs(filesWith(600))).toBe(6 * 60_000)
  })

  it('상한이 있다 — 큰 PR 도 결국 돌아야 한다', () => {
    expect(sizePenaltyMs(filesWith(1_000_000))).toBe(MAX_SIZE_PENALTY_MS)
  })

  it('변경이 없으면 0 이다', () => {
    expect(sizePenaltyMs([])).toBe(0)
  })

  it('도착 순서를 버리지 않는다 — 먼저 온 큰 PR 은 상한만큼만 밀린다', () => {
    const earlyBig = 1_000_000 + sizePenaltyMs(filesWith(5000)) // 상한 20분
    const lateSmall = 1_000_000 + 25 * 60_000 + sizePenaltyMs(filesWith(10))
    // 25분 뒤에 온 작은 PR 보다는 먼저다.
    expect(earlyBig).toBeLessThan(lateSmall)
  })
})

describe('줄 순서가 자리 배분에 쓰인다', () => {
  it('같이 도착했으면 작은 쪽이 먼저 받는다', async () => {
    const sem = new Semaphore(1)
    let open: () => void = () => {}
    const holder = sem.run(
      () =>
        new Promise<void>((r) => {
          open = r
        }),
    )
    await new Promise((r) => setTimeout(r, 0))

    const order: string[] = []
    const arrived = 5_000_000
    // 큰 PR 이 **먼저** 부르고, 작은 PR 이 나중에 부른다.
    const big = withQueuePriority(arrived + sizePenaltyMs(filesWith(3000)), async () => {
      await sem.run(async () => void order.push('큰 PR'), queuePriority())
    })
    await new Promise((r) => setTimeout(r, 0))
    const small = withQueuePriority(arrived + sizePenaltyMs(filesWith(20)), async () => {
      await sem.run(async () => void order.push('작은 PR'), queuePriority())
    })
    await new Promise((r) => setTimeout(r, 0))

    open()
    await Promise.all([holder, big, small])
    expect(order).toEqual(['작은 PR', '큰 PR'])
  })
})
