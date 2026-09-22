import { describe, expect, it } from 'vitest'
import { beginDrain, isDraining, supersedeReview, trackReview } from './active.js'

/**
 * 재시작 대기(드레인)의 계약.
 *
 * `beginDrain` 은 되돌릴 수 없다 — 데몬은 드레인 뒤에 죽는다. 그래서 이 파일을
 * 따로 둔다: 여기서 드레인을 켜면 같은 모듈을 쓰는 다른 테스트가 오염된다.
 *
 * 감시 루프는 **줄에 서기 전에** 이것을 본다. 자리를 잡은 뒤에도 `reviewOne` 이
 * 다시 확인해 그냥 돌아가므로, 드레인 중에 줄을 서는 것은 어차피 못 할 일을
 * 기다리는 것이다. 실측 (2026-09-22 22:21, acme-library-governance#28): 27.4분을
 * 기다려 자리를 받은 바로 그 줄에 `재시작 대기 중이라 시작하지 않는다` 가 찍혔다.
 */
describe('재시작 대기', () => {
  it('켜기 전에는 꺼져 있다', () => {
    expect(isDraining()).toBe(false)
  })

  it('켜면 켜진 채로 남는다 — 데몬은 드레인 뒤에 죽는다', () => {
    beginDrain()
    expect(isDraining()).toBe(true)
    beginDrain()
    expect(isDraining()).toBe(true)
  })

  /**
   * **드레인 중에는 도는 리뷰를 끊지 않는다.**
   *
   * 드레인은 도는 리뷰를 끝까지 돌리려는 것이다. 새 푸시가 그것을 끊어 놓고 대신
   * 돌 리뷰를 띄우지 않으면(드레인 중이라 못 띄운다) 그 리뷰는 통째로 버려진다.
   * 그래서 감시 루프는 드레인 검사를 `supersedeReview` **앞에** 둔다.
   *
   * `supersedeReview` 자체는 드레인을 모른다 — 그것을 아는 것은 부르는 쪽의 일이다.
   * 이 테스트는 그 순서가 뒤집히면 무엇을 잃는지 적어 둔다.
   */
  it('끊기는 드레인을 스스로 판단하지 않는다 — 부르는 쪽이 순서를 지켜야 한다', () => {
    const c = new AbortController()
    const stop = trackReview(
      { id: 1, repoId: 'github.com/acme/app', startedAt: 1, prNumber: 7, headSha: 'old' },
      c,
    )
    expect(isDraining()).toBe(true)
    // 드레인 중에도 부르면 끊는다. 그래서 부르기 전에 드레인을 봐야 한다.
    expect(supersedeReview('github.com/acme/app', 7, 'new')).toEqual([1])
    expect(c.signal.aborted).toBe(true)
    stop()
  })
})
