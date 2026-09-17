import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { git } from '../git/run.js'
import { carryForward, planIncremental } from './incremental.js'

/**
 * 증분 리뷰 계획.
 *
 * **판단이 서지 않으면 전체를 본다.** 덜 보는 쪽으로 틀리면 결함을 놓치고,
 * 더 보는 쪽으로 틀리면 돈만 더 든다.
 */

let repo: string

async function commit(name: string, content: string): Promise<string> {
  await writeFile(join(repo, name), content)
  await git(['add', '-A'], { cwd: repo })
  await git(['commit', '-m', `add ${name}`], { cwd: repo })
  return (await git(['rev-parse', 'HEAD'], { cwd: repo })).trim()
}

beforeEach(async () => {
  repo = await mkdtemp(join(tmpdir(), 'veriqo-incr-'))
  await git(['init', '-b', 'main'], { cwd: repo })
  await git(['config', 'user.email', 't@example.com'], { cwd: repo })
  await git(['config', 'user.name', 'T'], { cwd: repo })
})

describe('증분 계획', () => {
  it('첫 리뷰는 전체다', async () => {
    const head = await commit('a.ts', 'a')
    const p = await planIncremental(repo, { sinceSha: undefined, headSha: head })
    expect(p.kind).toBe('full')
  })

  it('직전 리뷰 이후 바뀐 파일만 고른다', async () => {
    const first = await commit('a.ts', 'a')
    await commit('b.ts', 'b')
    const head = await commit('c.ts', 'c')
    const p = await planIncremental(repo, { sinceSha: first, headSha: head })
    expect(p.kind).toBe('incremental')
    if (p.kind !== 'incremental') return
    // a.ts 는 그대로다 — 다시 볼 이유가 없다.
    expect(p.changedPaths.sort()).toEqual(['b.ts', 'c.ts'])
  })

  it('force-push 는 전체로 돌아간다 — 조상이 아니면 그 사이가 성립하지 않는다', async () => {
    const first = await commit('a.ts', 'a')
    // 리뷰했던 커밋. 리셋 **전에** 잡아 둔다 — 이것이 고아가 된다.
    const reviewed = await commit('b.ts', 'b')
    // 히스토리를 갈아엎는다 (force-push·rebase 와 같은 모양).
    await git(['reset', '--hard', first], { cwd: repo })
    const rewritten = await commit('c.ts', 'c')

    const p = await planIncremental(repo, { sinceSha: reviewed, headSha: rewritten })
    expect(p.kind).toBe('full')
    if (p.kind !== 'full') return
    expect(p.reason).toContain('조상이 아니다')
  })

  it('같은 head 면 전체다 — 증분으로 볼 것이 없다', async () => {
    const head = await commit('a.ts', 'a')
    const p = await planIncremental(repo, { sinceSha: head, headSha: head })
    expect(p.kind).toBe('full')
  })

  it('코드가 안 바뀌었으면 전체다', async () => {
    const first = await commit('a.ts', 'a')
    await git(['commit', '--allow-empty', '-m', 'empty'], { cwd: repo })
    const head = (await git(['rev-parse', 'HEAD'], { cwd: repo })).trim()
    const p = await planIncremental(repo, { sinceSha: first, headSha: head })
    expect(p.kind).toBe('full')
  })

  it('없는 커밋이면 전체다 — fetch 가 걷어갔을 수 있다', async () => {
    const head = await commit('a.ts', 'a')
    const p = await planIncremental(repo, {
      sinceSha: '0000000000000000000000000000000000000000',
      headSha: head,
    })
    expect(p.kind).toBe('full')
  })
})

describe('이전 finding 이어받기', () => {
  /**
   * 게이트가 켜진 상태에서 이것을 빠뜨리면 **1번 커밋의 critical 이 2번
   * 푸시로 사라져 PR 이 잘못 열린다.**
   */
  it('다시 보지 않은 파일의 finding 을 가져온다', () => {
    const prior = [{ file: 'a.ts' }, { file: 'b.ts' }]
    expect(carryForward(prior, ['b.ts'])).toEqual([{ file: 'a.ts' }])
  })

  it('다시 본 파일의 옛 finding 은 버린다 — 새 결과가 정본이다', () => {
    // 고쳤는데 옛 지적이 남아 있으면 게이트가 멀쩡한 PR 을 막는다.
    expect(carryForward([{ file: 'b.ts' }], ['b.ts'])).toEqual([])
  })

  it('경로 표기가 달라도 같은 파일로 본다', () => {
    expect(carryForward([{ file: './b.ts' }], ['b.ts'])).toEqual([])
    expect(carryForward([{ file: 'b.ts' }], ['./b.ts'])).toEqual([])
  })

  it('아무것도 다시 안 봤으면 전부 이어받는다', () => {
    const prior = [{ file: 'a.ts' }, { file: 'b.ts' }]
    expect(carryForward(prior, [])).toEqual(prior)
  })
})
