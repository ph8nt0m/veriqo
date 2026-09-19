import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  enterSessionDir,
  type LeftoverDeps,
  type ProcessInfo,
  parseEtime,
  sweepLeftovers,
  sweepLeftoversUnder,
} from './leftovers.js'

/**
 * 끝난 Devin 세션이 남긴 프로세스 정리.
 *
 * 실측으로 리뷰 대상 API 서버가 `*:8082` 로 4시간 반 떠 있었다. 세션이 셸로 띄워
 * 놓고 끄지 않은 것이다.
 */

const NOW = 1_000_000_000

/** 가짜 프로세스 표. `started` 는 epoch ms */
function fakeDeps(
  procs: Array<{ pid: number; ppid: number; cwd: string; started: number; name?: string }>,
): LeftoverDeps & { killed: number[] } {
  const killed: number[] = []
  return {
    killed,
    listCwds: async () => procs.map((p) => ({ pid: p.pid, cwd: p.cwd })),
    listProcesses: async () =>
      procs.map(
        (p): ProcessInfo => ({
          pid: p.pid,
          ppid: p.ppid,
          elapsed: Math.floor((NOW - p.started) / 1000),
          name: p.name ?? `/usr/bin/p${p.pid}`,
        }),
      ),
    kill: (pid) => {
      killed.push(pid)
    },
    now: () => NOW,
    self: 100,
  }
}

describe('남은 프로세스 정리', () => {
  const dir = '/work/.worktrees/acme/app/pr-1'
  const since = NOW - 60_000

  it('세션 뒤에 그 디렉터리에서 시작해 버려진 프로세스를 끝낸다', async () => {
    const deps = fakeDeps([
      { pid: 500, ppid: 1, cwd: dir, started: NOW - 10_000, name: '/usr/local/bin/node' },
      { pid: 501, ppid: 1, cwd: `${dir}/apps/api`, started: NOW - 5_000 },
    ])
    const killed = await sweepLeftovers(dir, since, deps)
    expect(killed).toEqual([
      { pid: 500, name: 'node' },
      { pid: 501, name: 'p501' },
    ])
    expect(deps.killed).toEqual([500, 501])
  })

  it('디렉터리 밖이면 끄지 않는다 — 이름이 비슷한 형제 디렉터리도', async () => {
    const deps = fakeDeps([
      { pid: 500, ppid: 1, cwd: '/work/.worktrees/acme/app/pr-10', started: NOW - 1_000 },
      { pid: 501, ppid: 1, cwd: '/tmp', started: NOW - 1_000 },
    ])
    expect(await sweepLeftovers(dir, since, deps)).toEqual([])
  })

  it('세션보다 먼저 있던 것은 끄지 않는다 — 사람이 띄운 것일 수 있다', async () => {
    const deps = fakeDeps([{ pid: 500, ppid: 1, cwd: dir, started: NOW - 600_000 }])
    expect(await sweepLeftovers(dir, since, deps)).toEqual([])
  })

  it('우리 자손은 끄지 않는다 — 우리가 띄운 git·린터·다른 세션이다', async () => {
    const deps = fakeDeps([
      { pid: 200, ppid: 100, cwd: '/', started: NOW - 30_000 },
      { pid: 300, ppid: 200, cwd: dir, started: NOW - 20_000, name: 'git' },
      { pid: 400, ppid: 300, cwd: dir, started: NOW - 10_000, name: 'sh' },
      { pid: 500, ppid: 1, cwd: dir, started: NOW - 10_000, name: 'node' },
    ])
    expect((await sweepLeftovers(dir, since, deps)).map((k) => k.pid)).toEqual([500])
  })

  it('etime 을 읽는다', () => {
    expect(parseEtime('05:09')).toBe(309)
    expect(parseEtime('04:26:54')).toBe(4 * 3600 + 26 * 60 + 54)
    expect(parseEtime('2-01:00:00')).toBe(2 * 86_400 + 3600)
    expect(parseEtime('abc')).toBeUndefined()
  })
})

describe('디렉터리를 같이 쓰는 세션', () => {
  it('마지막 세션이 끝날 때만 정리한다 — 같은 PR 의 체크 세션이 끝나도 본 리뷰는 돈다', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'veriqo-leftover-root-')))
    const dir = join(root, 'pr-1')
    await mkdir(dir)
    await sweepLeftoversUnder(root)

    let sweeps = 0
    const deps: LeftoverDeps = {
      listCwds: async () => {
        sweeps += 1
        return []
      },
      listProcesses: async () => [],
      kill: () => {},
      now: () => Date.now(),
      self: process.pid,
    }
    const review = await enterSessionDir(dir, undefined, deps)
    const checks = await enterSessionDir(dir, undefined, deps)
    await checks()
    expect(sweeps, '본 리뷰가 아직 돈다').toBe(0)
    await review()
    expect(sweeps).toBe(1)
    // 두 번 불러도 한 번만 나간다.
    await review()
    expect(sweeps).toBe(1)
  })

  it('관리 루트 밖에서는 아무것도 하지 않는다 — 사용자의 작업 디렉터리다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-leftover-user-'))
    let touched = false
    const deps: LeftoverDeps = {
      listCwds: async () => {
        touched = true
        return []
      },
      listProcesses: async () => [],
      kill: () => {},
      now: () => Date.now(),
      self: process.pid,
    }
    const leave = await enterSessionDir(dir, undefined, deps)
    await leave()
    expect(touched).toBe(false)
  })

  it('실제로 버려진 백그라운드 프로세스를 끝낸다', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'veriqo-leftover-real-')))
    const dir = join(root, 'pr-2')
    await mkdir(dir)
    await sweepLeftoversUnder(root)

    const swept: number[] = []
    const leave = await enterSessionDir(dir, (_d, killed) => {
      for (const k of killed) swept.push(k.pid)
    })
    // 셸이 `&` 로 띄우고 먼저 끝난다 — 남은 sleep 은 launchd 밑으로 간다.
    // 우리 자손이 아니게 하려고 셸을 떼어 낸다(detached + unref).
    const sh = spawn('sh', ['-c', 'sleep 30 >/dev/null 2>&1 & echo $!'], {
      cwd: dir,
      detached: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    const orphan = Number(
      await new Promise<string>((resolve) => {
        let out = ''
        sh.stdout?.on('data', (d: Buffer) => {
          out += d.toString()
        })
        sh.on('close', () => resolve(out.trim()))
      }),
    )
    expect(Number.isInteger(orphan)).toBe(true)
    // `etime` 은 초 단위다. 세션 시작보다 앞으로 계산되지 않게 1초를 넘긴다.
    await new Promise((r) => setTimeout(r, 1_100))
    await leave()
    expect(swept).toContain(orphan)
    await new Promise((r) => setTimeout(r, 200))
    expect(() => process.kill(orphan, 0), '끝났어야 한다').toThrow()
  })
})
