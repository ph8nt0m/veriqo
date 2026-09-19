import { execFile } from 'node:child_process'
import { access, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'
import {
  lockedRepos,
  preparePrWorktree,
  prLockKey,
  prunePrWorktrees,
  prWorktreeDir,
  repoDir,
  repoLockKey,
  withRepoLock,
} from './workspace.js'

const run = promisify(execFile)
const git = async (cwd: string, ...args: string[]): Promise<string> =>
  (await run('git', args, { cwd })).stdout.trim()
const exists = (p: string): Promise<boolean> =>
  access(p).then(
    () => true,
    () => false,
  )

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

/**
 * PR 마다 작업 트리를 따로 둔다.
 *
 * 관리 클론 하나에 PR 을 체크아웃하던 때는 같은 리포의 PR 이 리뷰 내내 락을 잡고
 * 하나씩만 돌았다. 작업 트리가 다르면 파일이 겹치지 않는다.
 */
describe('PR 작업 트리', () => {
  /** PR 두 개가 열린 원격과, 그것을 이미 받아 둔 관리 클론 */
  async function setup(): Promise<{ root: string; origin: string; work: string }> {
    const base = await mkdtemp(join(tmpdir(), 'veriqo-wt-'))
    const work = join(base, 'author')
    const origin = join(base, 'origin.git')
    await run('git', ['init', '--bare', '-b', 'main', origin])
    await run('git', ['clone', origin, work])
    await git(work, 'config', 'user.email', 't@example.com')
    await git(work, 'config', 'user.name', 'T')
    await writeFile(join(work, 'a.ts'), 'base\n')
    await git(work, 'add', '-A')
    await git(work, 'commit', '-m', 'base')
    await git(work, 'push', 'origin', 'HEAD:main')
    for (const n of [1, 2]) {
      await git(work, 'checkout', '-B', `pr${n}`, 'main')
      await writeFile(join(work, 'a.ts'), `pr${n}\n`)
      await git(work, 'commit', '-am', `pr${n}`)
      await git(work, 'push', '--force', 'origin', `HEAD:refs/pull/${n}/head`)
    }
    const root = join(base, 'repos')
    await run('git', ['clone', origin, repoDir(root, 'acme', 'app')])
    return { root, origin, work }
  }

  it('같은 리포의 PR 이 각자의 작업 트리에서 자기 head 를 본다', async () => {
    const { root } = await setup()
    const prep = (number: number) =>
      withRepoLock(repoLockKey('acme', 'app'), () =>
        preparePrWorktree({ root }, { owner: 'acme', repo: 'app', number, baseRef: 'main' }),
      )
    const [one, two] = await Promise.all([prep(1), prep(2)])
    expect(one.dir).toBe(prWorktreeDir(root, 'acme', 'app', 1))
    expect(two.dir).not.toBe(one.dir)
    expect(await git(one.dir, 'show', 'HEAD:a.ts')).toBe('pr1')
    expect(await git(two.dir, 'show', 'HEAD:a.ts')).toBe('pr2')
    // 돌려준 head 는 실제로 체크아웃한 커밋이다.
    expect(one.headSha).toBe(await git(one.dir, 'rev-parse', 'HEAD'))
    expect(one.repoDir).toBe(repoDir(root, 'acme', 'app'))
    // base 도 받아 왔다 — 스코프가 `origin/main...HEAD` 다.
    expect(await git(one.dir, 'rev-parse', '--verify', 'origin/main')).toMatch(/^[0-9a-f]{40}$/)
  })

  it('새 푸시가 오면 같은 작업 트리를 새 head 로 옮기고 잔여 파일을 지운다', async () => {
    const { root, work } = await setup()
    const opts = { root }
    const input = { owner: 'acme', repo: 'app', number: 1, baseRef: 'main' }
    const first = await preparePrWorktree(opts, input)
    await writeFile(join(first.dir, 'leftover.txt'), 'x')

    await git(work, 'checkout', 'pr1')
    await writeFile(join(work, 'a.ts'), 'pr1-v2\n')
    await git(work, 'commit', '-am', 'v2')
    await git(work, 'push', '--force', 'origin', 'HEAD:refs/pull/1/head')

    const second = await preparePrWorktree(opts, input)
    expect(second.dir).toBe(first.dir)
    expect(second.headSha).not.toBe(first.headSha)
    expect(await git(second.dir, 'show', 'HEAD:a.ts')).toBe('pr1-v2')
    expect(await exists(join(second.dir, 'leftover.txt'))).toBe(false)
  })

  it.skipIf(process.platform !== 'darwin')(
    '관리 클론의 node_modules 를 새 작업 트리에 복제해 둔다 — 세션이 라이브러리를 읽는다',
    async () => {
      const { root } = await setup()
      const main = repoDir(root, 'acme', 'app')
      await mkdir(join(main, 'node_modules', 'hono'), { recursive: true })
      await writeFile(join(main, 'node_modules', 'hono', 'index.d.ts'), 'export {}')
      const { dir } = await preparePrWorktree(
        { root },
        { owner: 'acme', repo: 'app', number: 1, baseRef: 'main' },
      )
      expect(await exists(join(dir, 'node_modules', 'hono', 'index.d.ts'))).toBe(true)
      // 링크가 아니다 — 한 PR 의 설치가 다른 PR 을 깨뜨리면 안 된다.
      await writeFile(join(dir, 'node_modules', 'hono', 'index.d.ts'), 'changed')
      expect(await readFile(join(main, 'node_modules', 'hono', 'index.d.ts'), 'utf8')).toBe(
        'export {}',
      )
    },
  )

  it('닫힌 PR 의 작업 트리를 지운다 — 도는 리뷰의 것은 건드리지 않는다', async () => {
    const { root } = await setup()
    for (const number of [1, 2]) {
      await preparePrWorktree({ root }, { owner: 'acme', repo: 'app', number, baseRef: 'main' })
    }
    // PR 2 는 리뷰가 돌고 있다.
    let release: () => void = () => {}
    const busy = withRepoLock(
      prLockKey('acme', 'app', 2),
      () =>
        new Promise<void>((r) => {
          release = r
        }),
    )
    const removed = await prunePrWorktrees({ root }, 'acme', 'app', new Set())
    expect(removed).toEqual([1])
    expect(await exists(prWorktreeDir(root, 'acme', 'app', 1))).toBe(false)
    expect(await exists(prWorktreeDir(root, 'acme', 'app', 2))).toBe(true)
    release()
    await busy

    // 지운 PR 이 다시 열려도 같은 경로에 다시 만든다.
    const again = await preparePrWorktree(
      { root },
      { owner: 'acme', repo: 'app', number: 1, baseRef: 'main' },
    )
    expect(await git(again.dir, 'show', 'HEAD:a.ts')).toBe('pr1')
  })
})
