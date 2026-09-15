import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { conflictFiles, simulateMerge } from './conflict.js'

const run = promisify(execFile)
let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'veriqo-conflict-'))
  await run('git', ['init', '-b', 'main'], { cwd: dir })
  await run('git', ['config', 'user.email', 't@t'], { cwd: dir })
  await run('git', ['config', 'user.name', 't'], { cwd: dir })
  await writeFile(join(dir, 'a.txt'), 'one\n')
  await run('git', ['add', '-A'], { cwd: dir })
  await run('git', ['commit', '-m', 'init'], { cwd: dir })
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

/** feature 와 main 이 같은 줄을 다르게 고친다 */
const diverge = async (conflicting: boolean) => {
  await run('git', ['checkout', '-b', 'feature'], { cwd: dir })
  await writeFile(join(dir, conflicting ? 'a.txt' : 'b.txt'), 'feature\n')
  await run('git', ['add', '-A'], { cwd: dir })
  await run('git', ['commit', '-m', 'f'], { cwd: dir })
  await run('git', ['checkout', 'main'], { cwd: dir })
  await writeFile(join(dir, conflicting ? 'a.txt' : 'c.txt'), 'main\n')
  await run('git', ['add', '-A'], { cwd: dir })
  await run('git', ['commit', '-m', 'm'], { cwd: dir })
  await run('git', ['checkout', 'feature'], { cwd: dir })
}

describe('머지 시뮬레이션', () => {
  it('충돌이 없으면 깨끗하다', async () => {
    await diverge(false)
    expect(await simulateMerge({ repoRoot: dir, base: 'main' })).toEqual({ ok: true, clean: true })
  })

  it('충돌하면 파일을 알려 준다', async () => {
    await diverge(true)
    const r = await simulateMerge({ repoRoot: dir, base: 'main' })
    expect(r.ok && r.clean).toBe(false)
    expect(r.ok === true && r.clean === false && r.files).toEqual(['a.txt'])
  })

  it('작업 트리를 건드리지 않는다 — 사용자가 보던 상태가 사라지면 안 된다', async () => {
    await diverge(true)
    const before = (await run('git', ['status', '--porcelain'], { cwd: dir })).stdout
    const head = (await run('git', ['rev-parse', 'HEAD'], { cwd: dir })).stdout
    await simulateMerge({ repoRoot: dir, base: 'main' })
    expect((await run('git', ['status', '--porcelain'], { cwd: dir })).stdout).toBe(before)
    expect((await run('git', ['rev-parse', 'HEAD'], { cwd: dir })).stdout).toBe(head)
  })

  it('판정하지 못하면 깨끗하다고 하지 않는다', async () => {
    // 없는 ref. 충돌 여부를 알 수 없는 것을 "충돌 없음"으로 접으면 충돌 위에
    // 수정을 얹게 된다.
    const r = await simulateMerge({ repoRoot: dir, base: 'no-such-branch' })
    expect(r.ok).toBe(false)
    expect(r.ok === false && r.reason).toContain('시뮬레이션하지 못했다')
  })
})

describe('충돌 파일 파싱', () => {
  it('첫 줄의 트리 해시를 파일로 세지 않는다', () => {
    const out = ['4539267621a0037431fc536205baf15870034d21', 'a.txt', 'b.txt', '', 'CONFLICT'].join(
      '\n',
    )
    expect(conflictFiles(out)).toEqual(['a.txt', 'b.txt'])
  })

  it('빈 줄 뒤의 메시지를 파일로 세지 않는다', () => {
    const out = ['oid', 'a.txt', '', 'Auto-merging a.txt', 'CONFLICT (content): ...'].join('\n')
    expect(conflictFiles(out)).toEqual(['a.txt'])
  })

  it('충돌이 없으면 비어 있다', () => {
    expect(conflictFiles('ff25af57de78029c747437fb6c72175fd4a0f722\n')).toEqual([])
  })
})
