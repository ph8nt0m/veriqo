import { chmod, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb } from '@veriqo/store'
import { describe, expect, it } from 'vitest'
import { git } from '../git/run.js'
import {
  beginShutdown,
  interruptAllChildren,
  liveChildCount,
  waitForChildren,
} from '../provider/children.js'
import { runReview } from './run.js'

/**
 * 데몬 종료로 끊긴 리뷰.
 *
 * **종료 플래그가 모듈 전역이라 파일을 따로 둔다** — 같은 파일의 다른 테스트가
 * 종료 중인 것으로 보이면 안 된다.
 */
describe('데몬 종료로 끊긴 리뷰', () => {
  it('실패가 아니라 취소로 기록된다 — 다음 실행이 다시 리뷰한다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-repo-'))
    await git(['init', '-q', '.'], { cwd: dir })
    await git(['config', 'user.email', 't@t.t'], { cwd: dir })
    await git(['config', 'user.name', 't'], { cwd: dir })
    await writeFile(join(dir, 'a.ts'), 'export const n = 1\n')
    await git(['add', '-A'], { cwd: dir })
    await git(['commit', '-qm', 'base'], { cwd: dir })
    await writeFile(join(dir, 'a.ts'), 'export const n = 2\n')

    // 오래 걸리는 devin — 끊기 전까지 답하지 않는다.
    const bin = await mkdtemp(join(tmpdir(), 'veriqo-fake-devin-'))
    const exe = join(bin, 'devin')
    await writeFile(exe, ['#!/bin/sh', 'sleep 60', ''].join('\n'))
    await chmod(exe, 0o755)

    const db = openDb({ path: ':memory:' })
    const running = runReview(db, {
      cwd: dir,
      repoId: 'test/repo',
      scope: { uncommitted: true },
      config: {},
      dimensions: ['correctness'],
      verify: false,
      trigger: 'watch',
      provider: { kind: 'devin', model: 'swe-2-max', executable: exe },
    })
    const settled = running.then(
      () => 'resolved',
      () => 'rejected',
    )

    // 세션이 뜰 때까지 기다린다.
    for (let i = 0; i < 100 && liveChildCount() === 0; i++) {
      await new Promise((r) => setTimeout(r, 50))
    }
    expect(liveChildCount()).toBe(1)

    beginShutdown()
    expect(interruptAllChildren()).toBe(1)
    expect(await waitForChildren(5000)).toBe(true)
    expect(await settled).toBe('rejected')

    const row = db.$client.prepare('SELECT status, status_detail FROM reviews').get() as {
      status: string
      status_detail: string
    }
    expect(row.status).toBe('cancelled')
    expect(row.status_detail).toContain('데몬 종료')
    db.$client.close()
  })
})
