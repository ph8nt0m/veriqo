import { describe, expect, it } from 'vitest'
import { lockedRepos, repoLockKey, withRepoLock } from './workspace.js'

/**
 * 리포 단위 락.
 *
 * 리포마다 관리 클론이 하나이고 `preparePr` 가 거기에 `checkout --force` 와
 * `clean -fdx` 를 건다. 같은 리포의 두 리뷰가 겹치면 **한쪽이 다른 쪽이 읽는
 * 파일을 갈아치운다** — 조용히 엉뚱한 PR 을 리뷰한다.
 */

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

describe('리포 락', () => {
  it('같은 리포는 겹치지 않는다', async () => {
    const key = repoLockKey('acme', 'app')
    let active = 0
    let maxActive = 0
    const task = async (): Promise<void> => {
      active += 1
      maxActive = Math.max(maxActive, active)
      await sleep(20)
      active -= 1
    }
    await Promise.all([withRepoLock(key, task), withRepoLock(key, task), withRepoLock(key, task)])
    expect(maxActive, '동시에 둘이 돌면 클론이 깨진다').toBe(1)
  })

  it('다른 리포는 겹친다 — 클론이 다르므로 막을 이유가 없다', async () => {
    let active = 0
    let maxActive = 0
    const task = async (): Promise<void> => {
      active += 1
      maxActive = Math.max(maxActive, active)
      await sleep(20)
      active -= 1
    }
    await Promise.all([
      withRepoLock(repoLockKey('acme', 'a'), task),
      withRepoLock(repoLockKey('acme', 'b'), task),
      withRepoLock(repoLockKey('acme', 'c'), task),
    ])
    expect(maxActive, '리포가 다르면 병렬로 돌아야 한다').toBe(3)
  })

  it('순서를 지킨다', async () => {
    const key = repoLockKey('acme', 'order')
    const order: number[] = []
    await Promise.all(
      [1, 2, 3].map((n) =>
        withRepoLock(key, async () => {
          await sleep(5)
          order.push(n)
        }),
      ),
    )
    expect(order).toEqual([1, 2, 3])
  })

  it('앞이 실패해도 줄이 계속 나아간다 — 한 번의 실패가 리포를 잠그면 안 된다', async () => {
    const key = repoLockKey('acme', 'fail')
    const failed = withRepoLock(key, async () => {
      throw new Error('리뷰 실패')
    })
    await expect(failed).rejects.toThrow('리뷰 실패')
    await expect(withRepoLock(key, async () => 'ok')).resolves.toBe('ok')
  })

  it('실패를 삼키지 않는다 — 호출자가 그 사실을 알아야 한다', async () => {
    const key = repoLockKey('acme', 'throw')
    await expect(
      withRepoLock(key, async () => {
        throw new Error('원래 오류')
      }),
    ).rejects.toThrow('원래 오류')
  })

  it('값을 그대로 돌려준다', async () => {
    expect(await withRepoLock(repoLockKey('acme', 'v'), async () => 42)).toBe(42)
  })

  it('끝나면 맵을 비운다 — 리포가 늘어날수록 새는 자리다', async () => {
    const before = lockedRepos()
    await withRepoLock(repoLockKey('acme', 'leak'), async () => {
      await sleep(5)
    })
    expect(lockedRepos()).toBe(before)
  })

  it('실패해도 맵을 비운다', async () => {
    const before = lockedRepos()
    await withRepoLock(repoLockKey('acme', 'leak2'), async () => {
      throw new Error('x')
    }).catch(() => undefined)
    expect(lockedRepos()).toBe(before)
  })

  it('대소문자가 달라도 같은 클론이다', () => {
    expect(repoLockKey('Acme', 'App')).toBe(repoLockKey('acme', 'app'))
  })
})
