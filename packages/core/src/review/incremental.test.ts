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

  /**
   * rebase 뒤에도 **PR 이 그 파일에 한 일이 그대로인 파일**은 다시 보지 않는다.
   *
   * main 에 x.ts 를 바꾼 커밋이 들어왔고, PR 은 그 위로 rebase 됐다. PR 이 손댄
   * a.ts 는 그대로, b.ts 는 rebase 하며 고쳤다.
   */
  async function rebasedPr(): Promise<{
    base0: string
    reviewed: string
    base1: string
    rebased: string
  }> {
    await commit('x.ts', 'x0')
    await commit('shared.ts', 's0')
    const base0 = (await git(['rev-parse', 'HEAD'], { cwd: repo })).trim()
    await git(['checkout', '-b', 'pr'], { cwd: repo })
    await commit('a.ts', 'a')
    const reviewed = await commit('b.ts', 'b1')

    await git(['checkout', 'main'], { cwd: repo })
    const base1 = await commit('x.ts', 'x1')
    await git(['checkout', '-b', 'pr2'], { cwd: repo })
    await commit('a.ts', 'a')
    const rebased = await commit('b.ts', 'b2')
    return { base0, reviewed, base1, rebased }
  }

  it('rebase 뒤에는 PR 이 한 일이 달라진 파일만 다시 본다', async () => {
    const r = await rebasedPr()
    const p = await planIncremental(repo, {
      sinceSha: r.reviewed,
      headSha: r.rebased,
      sinceBase: r.base0,
      base: r.base1,
    })
    expect(p.kind).toBe('incremental')
    if (p.kind !== 'incremental') return
    expect(p.rebased).toBe(true)
    // a.ts 는 그대로라 이어받는다. x.ts 는 base 가 바뀐 파일이라 함께 잡힌다 —
    // PR diff 에 없으면 리뷰 쪽에서 걸러진다.
    expect(p.changedPaths.sort()).toEqual(['b.ts', 'x.ts'])
  })

  it('base 쪽 내용이 바뀐 파일도 다시 본다 — 같은 head 라도 diff 가 다르다', async () => {
    await commit('shared.ts', 's0')
    const base0 = (await git(['rev-parse', 'HEAD'], { cwd: repo })).trim()
    await git(['checkout', '-b', 'pr'], { cwd: repo })
    const reviewed = await commit('a.ts', 'a')
    await git(['checkout', 'main'], { cwd: repo })
    // main 이 PR 과 같은 파일을 먼저 만들었다 — rebase 뒤 PR 의 a.ts diff 가 달라진다.
    const base1 = await commit('a.ts', 'a-from-main')
    await git(['checkout', '-b', 'pr2'], { cwd: repo })
    const rebased = await commit('a.ts', 'a')

    const p = await planIncremental(repo, {
      sinceSha: reviewed,
      headSha: rebased,
      sinceBase: base0,
      base: base1,
    })
    expect(p.kind).toBe('incremental')
    if (p.kind !== 'incremental') return
    expect(p.changedPaths).toContain('a.ts')
  })

  it('직전 base 를 모르면 rebase 뒤에는 전체다 — 예전 동작 그대로', async () => {
    const r = await rebasedPr()
    const p = await planIncremental(repo, { sinceSha: r.reviewed, headSha: r.rebased })
    expect(p.kind).toBe('full')
  })

  it('직전 커밋이 클론에 없으면 전체다', async () => {
    const r = await rebasedPr()
    const p = await planIncremental(repo, {
      sinceSha: r.reviewed,
      headSha: r.rebased,
      sinceBase: 'deadbeef'.repeat(5),
      base: r.base1,
    })
    expect(p.kind).toBe('full')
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
