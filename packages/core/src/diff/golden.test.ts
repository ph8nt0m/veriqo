import { chmod, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { git, gitWithInput } from '../git/run.js'
import { patchId } from './normalize.js'
import { parseUnifiedDiff } from './parse.js'
import { collectDiff } from './scope.js'

/**
 * patchId 골든 테스트 (ADR-0003, plan.md P2).
 *
 * patchId 는 "같은 변경을 두 번 리뷰하지 않는다"를 보장하는 유일한 장치다.
 * 실제 git 리포를 만들어 7가지 케이스에서 의도한 대로 동작하는지 고정한다.
 */

type Repo = { dir: string; run: (...args: string[]) => Promise<string> }

async function newRepo(): Promise<Repo> {
  const dir = await mkdtemp(join(tmpdir(), 'veriqo-git-'))
  const run = (...args: string[]) => git(args, { cwd: dir })
  await run('init', '-q', '-b', 'main')
  await run('config', 'user.email', 'test@veriqo.local')
  await run('config', 'user.name', 'Veriqo Test')
  await run('config', 'commit.gpgsign', 'false')
  return { dir, run }
}

async function write(repo: Repo, path: string, body: string): Promise<void> {
  await writeFile(join(repo.dir, path), body)
}

async function commit(repo: Repo, message: string): Promise<string> {
  await repo.run('add', '-A')
  await repo.run('commit', '-q', '-m', message)
  return (await repo.run('rev-parse', 'HEAD')).trim()
}

/** 현재 브랜치의 base 대비 커밋된 변경의 patchId */
async function committedPatchId(repo: Repo, base: string): Promise<string> {
  const files = await collectDiff(repo.dir, { committed: true, baseCommit: base })
  return patchId(files)
}

const FILE_V1 = 'export function add(a: number, b: number) {\n  return a + b\n}\n'
const FILE_V2 = 'export function add(a: number, b: number) {\n  return a + b + 0\n}\n'

describe('patchId 골든 케이스', () => {
  it('① rebase: 커밋 SHA 가 바뀌어도 patchId 는 불변', async () => {
    const repo = await newRepo()
    await write(repo, 'a.ts', FILE_V1)
    const base = await commit(repo, 'base')

    // feature 브랜치에서 변경
    await repo.run('checkout', '-q', '-b', 'feature')
    await write(repo, 'a.ts', FILE_V2)
    const beforeSha = await commit(repo, 'tweak add')
    const before = await committedPatchId(repo, base)

    // main 이 앞으로 나아간 뒤 rebase
    await repo.run('checkout', '-q', 'main')
    await write(repo, 'unrelated.ts', 'export const x = 1\n')
    const newBase = await commit(repo, 'unrelated work')
    await repo.run('checkout', '-q', 'feature')
    await repo.run('rebase', '-q', 'main')
    const afterSha = (await repo.run('rev-parse', 'HEAD')).trim()
    const after = await committedPatchId(repo, newBase)

    expect(afterSha).not.toBe(beforeSha) // 커밋 SHA 는 실제로 바뀌었다
    expect(after).toBe(before) // patchId 는 불변
  })

  it('② amend: 메시지만 바꾸면 patchId 불변', async () => {
    const repo = await newRepo()
    await write(repo, 'a.ts', FILE_V1)
    const base = await commit(repo, 'base')
    await write(repo, 'a.ts', FILE_V2)
    const beforeSha = await commit(repo, 'original message')
    const before = await committedPatchId(repo, base)

    await repo.run('commit', '-q', '--amend', '-m', 'rewritten message')
    const afterSha = (await repo.run('rev-parse', 'HEAD')).trim()

    expect(afterSha).not.toBe(beforeSha)
    expect(await committedPatchId(repo, base)).toBe(before)
  })

  it('③ force-push 상황: 같은 내용을 다시 커밋하면 patchId 불변', async () => {
    const repo = await newRepo()
    await write(repo, 'a.ts', FILE_V1)
    const base = await commit(repo, 'base')
    await write(repo, 'a.ts', FILE_V2)
    await commit(repo, 'first attempt')
    const before = await committedPatchId(repo, base)

    // 커밋을 버리고 같은 내용으로 다시 커밋 (force-push 로 덮어쓰는 흐름)
    await repo.run('reset', '-q', '--hard', base)
    await write(repo, 'a.ts', FILE_V2)
    await commit(repo, 'second attempt')

    expect(await committedPatchId(repo, base)).toBe(before)
  })

  it('④ 공백만 변경: 기본은 다른 patchId, ignoreWhitespace 면 같다', async () => {
    const repo = await newRepo()
    await write(repo, 'a.ts', FILE_V1)
    const base = await commit(repo, 'base')

    await write(repo, 'a.ts', FILE_V2)
    await commit(repo, 'logic change')
    const files1 = await collectDiff(repo.dir, { committed: true, baseCommit: base })

    // 같은 로직 변경 + 들여쓰기만 다르게
    await repo.run('reset', '-q', '--hard', base)
    await write(repo, 'a.ts', FILE_V2.replace('  return', '    return'))
    await commit(repo, 'logic change with different indent')
    const files2 = await collectDiff(repo.dir, { committed: true, baseCommit: base })

    expect(patchId(files2)).not.toBe(patchId(files1))
    expect(patchId(files2, { ignoreWhitespace: true })).toBe(
      patchId(files1, { ignoreWhitespace: true }),
    )
  })

  it('⑤ 파일 이동: 경로가 바뀌면 patchId 가 바뀐다', async () => {
    const repo = await newRepo()
    await write(repo, 'a.ts', FILE_V1)
    await write(repo, 'keep.ts', 'export const k = 1\n')
    const base = await commit(repo, 'base')

    await write(repo, 'a.ts', FILE_V2)
    await commit(repo, 'change in place')
    const inPlace = await committedPatchId(repo, base)

    // 같은 내용 변경을 다른 디렉터리로 옮겨서
    await repo.run('reset', '-q', '--hard', base)
    await repo.run('mv', 'a.ts', 'moved.ts')
    await write(repo, 'moved.ts', FILE_V2)
    await commit(repo, 'move and change')

    expect(await committedPatchId(repo, base)).not.toBe(inPlace)
  })

  it('⑥ 이름 변경만: 내용이 같아도 patchId 가 바뀐다', async () => {
    const repo = await newRepo()
    await write(repo, 'old.ts', FILE_V1)
    const base = await commit(repo, 'base')

    await repo.run('mv', 'old.ts', 'new.ts')
    await commit(repo, 'rename only')
    const renamed = await collectDiff(repo.dir, { committed: true, baseCommit: base })

    expect(renamed).toHaveLength(1)
    expect(renamed[0]?.kind).toBe('renamed')
    expect(renamed[0]?.oldPath).toBe('old.ts')
    expect(renamed[0]?.path).toBe('new.ts')

    // 이름을 다르게 바꾸면 다른 patchId
    await repo.run('reset', '-q', '--hard', base)
    await repo.run('mv', 'old.ts', 'other.ts')
    await commit(repo, 'rename differently')
    const other = await collectDiff(repo.dir, { committed: true, baseCommit: base })

    expect(patchId(other)).not.toBe(patchId(renamed))
  })

  it('⑦ 모드 변경만: 내용이 같아도 patchId 가 바뀐다', async () => {
    const repo = await newRepo()
    await write(repo, 'script.sh', '#!/bin/sh\necho hi\n')
    const base = await commit(repo, 'base')

    await chmod(join(repo.dir, 'script.sh'), 0o755)
    await commit(repo, 'make executable')
    const files = await collectDiff(repo.dir, { committed: true, baseCommit: base })

    expect(files).toHaveLength(1)
    expect(files[0]?.kind).toBe('mode')
    expect(files[0]?.oldMode).toBe('100644')
    expect(files[0]?.newMode).toBe('100755')

    // 모드 변경이 patchId 에 반영된다: 변경 없는 상태와 달라야 한다
    const empty = patchId([])
    expect(patchId(files)).not.toBe(empty)
  })
})

describe('git patch-id 교차 검증', () => {
  it('rebase 전후로 git patch-id 도 불변이다 (자체 정규화와 같은 결론)', async () => {
    const repo = await newRepo()
    await write(repo, 'a.ts', FILE_V1)
    await commit(repo, 'base')
    await repo.run('checkout', '-q', '-b', 'feature')
    await write(repo, 'a.ts', FILE_V2)
    await commit(repo, 'tweak')

    const idOf = async (): Promise<string> => {
      const diff = await git(['format-patch', '-1', '--stdout'], { cwd: repo.dir })
      const out = await gitWithInput(['patch-id', '--stable'], diff, { cwd: repo.dir })
      return out.trim().split(' ')[0] ?? ''
    }
    const before = await idOf()

    await repo.run('checkout', '-q', 'main')
    await write(repo, 'b.ts', 'export const y = 2\n')
    await commit(repo, 'unrelated')
    await repo.run('checkout', '-q', 'feature')
    await repo.run('rebase', '-q', 'main')

    expect(await idOf()).toBe(before)
  })
})

describe('스코프', () => {
  it('uncommitted 는 워킹 트리 변경만 본다', async () => {
    const repo = await newRepo()
    await write(repo, 'a.ts', FILE_V1)
    await commit(repo, 'base')
    await write(repo, 'a.ts', FILE_V2)

    const files = await collectDiff(repo.dir, { uncommitted: true })
    expect(files.map((f) => f.path)).toEqual(['a.ts'])
  })

  it('기본(tracked)은 커밋된 변경과 워킹 트리를 함께 본다', async () => {
    const repo = await newRepo()
    await write(repo, 'a.ts', FILE_V1)
    const base = await commit(repo, 'base')
    await write(repo, 'b.ts', 'export const b = 1\n')
    await commit(repo, 'add b')
    await write(repo, 'c.ts', 'export const c = 1\n')
    await repo.run('add', 'c.ts')

    const files = await collectDiff(repo.dir, { baseCommit: base })
    expect(files.map((f) => f.path).sort()).toEqual(['b.ts', 'c.ts'])
  })

  it('untracked 파일은 명시적으로 요청해야 포함된다', async () => {
    const repo = await newRepo()
    await write(repo, 'a.ts', FILE_V1)
    await commit(repo, 'base')
    await write(repo, 'brand-new.ts', 'export const n = 1\n')

    expect(await collectDiff(repo.dir, {})).toHaveLength(0)

    const withUntracked = await collectDiff(repo.dir, { includeUntracked: true })
    expect(withUntracked.map((f) => f.path)).toEqual(['brand-new.ts'])
    expect(withUntracked[0]?.kind).toBe('added')
  })

  it('gitignore 된 파일은 untracked 에서도 제외된다', async () => {
    const repo = await newRepo()
    await write(repo, '.gitignore', 'secret.txt\n')
    await commit(repo, 'base')
    await write(repo, 'secret.txt', 'shh\n')
    await write(repo, 'ok.ts', 'export const ok = 1\n')

    const files = await collectDiff(repo.dir, { includeUntracked: true })
    expect(files.map((f) => f.path)).toEqual(['ok.ts'])
  })

  it('--dir 로 하위 경로만 제한한다', async () => {
    const repo = await newRepo()
    await write(repo, 'a.ts', FILE_V1)
    await commit(repo, 'base')
    await repo.run('config', 'core.autocrlf', 'false')
    const { mkdir } = await import('node:fs/promises')
    await mkdir(join(repo.dir, 'pkg'), { recursive: true })
    await write(repo, 'pkg/x.ts', 'export const x = 1\n')
    await write(repo, 'a.ts', FILE_V2)
    await repo.run('add', '-A')

    const all = await collectDiff(repo.dir, { uncommitted: true })
    expect(all.map((f) => f.path).sort()).toEqual(['a.ts', 'pkg/x.ts'])

    const scoped = await collectDiff(repo.dir, { uncommitted: true, dir: 'pkg' })
    expect(scoped.map((f) => f.path)).toEqual(['pkg/x.ts'])
  })

  it('변경이 없으면 빈 배열이다', async () => {
    const repo = await newRepo()
    await write(repo, 'a.ts', FILE_V1)
    await commit(repo, 'base')
    expect(await collectDiff(repo.dir, {})).toEqual([])
  })

  it('삭제된 파일을 인식한다', async () => {
    const repo = await newRepo()
    await write(repo, 'a.ts', FILE_V1)
    await write(repo, 'b.ts', 'export const b = 1\n')
    await commit(repo, 'base')
    await rm(join(repo.dir, 'b.ts'))

    const files = await collectDiff(repo.dir, {})
    expect(files).toHaveLength(1)
    expect(files[0]?.kind).toBe('deleted')
    expect(files[0]?.path).toBe('b.ts')
  })
})

describe('파서 세부', () => {
  it('바이너리 파일을 표시한다', async () => {
    const repo = await newRepo()
    await write(repo, 'a.ts', FILE_V1)
    await commit(repo, 'base')
    await writeFile(join(repo.dir, 'blob.bin'), Buffer.from([0, 1, 2, 3, 255, 254]))
    await repo.run('add', '-A')

    const files = await collectDiff(repo.dir, { uncommitted: true })
    const bin = files.find((f) => f.path === 'blob.bin')
    expect(bin?.binary).toBe(true)
    expect(bin?.hunks).toEqual([])
  })

  it('공백이 있는 경로를 다룬다', async () => {
    const repo = await newRepo()
    await write(repo, 'a.ts', FILE_V1)
    await commit(repo, 'base')
    await write(repo, 'my file.ts', 'export const m = 1\n')
    await repo.run('add', '-A')

    const files = await collectDiff(repo.dir, { uncommitted: true })
    expect(files.map((f) => f.path)).toContain('my file.ts')
  })

  it('라인 번호를 양쪽 파일에 대해 매핑한다', () => {
    const raw = [
      'diff --git a/x.ts b/x.ts',
      'index 111..222 100644',
      '--- a/x.ts',
      '+++ b/x.ts',
      '@@ -10,4 +10,5 @@ function f() {',
      ' const a = 1',
      '-const b = 2',
      '+const b = 3',
      '+const c = 4',
      ' return a',
      '',
    ].join('\n')
    const [file] = parseUnifiedDiff(raw)
    const hunk = file?.hunks[0]
    expect(hunk?.heading).toBe('function f() {')
    expect(hunk?.lines.map((l) => [l.kind, l.oldLine, l.newLine])).toEqual([
      ['context', 10, 10],
      ['del', 11, undefined],
      ['add', undefined, 11],
      ['add', undefined, 12],
      ['context', 12, 13],
    ])
  })

  it('rename 이 일어난 파일도 이름 변경 후 경로를 쓴다', async () => {
    const repo = await newRepo()
    // rename 감지에 충분한 크기
    const body = Array.from({ length: 40 }, (_, i) => `export const v${i} = ${i}`).join('\n')
    await write(repo, 'src.ts', `${body}\n`)
    const base = await commit(repo, 'base')
    await rename(join(repo.dir, 'src.ts'), join(repo.dir, 'dst.ts'))
    await commit(repo, 'rename')

    const files = await collectDiff(repo.dir, { committed: true, baseCommit: base })
    expect(files[0]?.kind).toBe('renamed')
    expect(files[0]?.path).toBe('dst.ts')
    expect(files[0]?.oldPath).toBe('src.ts')
  })
})

describe('스코프 플래그 충돌', () => {
  it('모순되는 조합을 실행 전에 거부한다', async () => {
    const repo = await newRepo()
    await write(repo, 'a.ts', FILE_V1)
    await commit(repo, 'base')

    await expect(collectDiff(repo.dir, { committed: true, uncommitted: true })).rejects.toThrow(
      '함께 쓸 수 없다',
    )
    await expect(
      collectDiff(repo.dir, { committed: true, includeUntracked: true }),
    ).rejects.toThrow('--include-untracked')
    await expect(collectDiff(repo.dir, { base: 'main', baseCommit: 'abc' })).rejects.toThrow(
      '--base 와 --base-commit',
    )
    await expect(collectDiff(repo.dir, { uncommitted: true, base: 'main' })).rejects.toThrow(
      '--uncommitted',
    )
  })

  it('허용되는 조합은 통과한다', async () => {
    const repo = await newRepo()
    await write(repo, 'a.ts', FILE_V1)
    await commit(repo, 'base')
    await expect(
      collectDiff(repo.dir, { uncommitted: true, includeUntracked: true }),
    ).resolves.toBeDefined()
  })
})

describe('기본 브랜치 자동 감지', () => {
  it('base 미지정이면 기본 브랜치와의 merge-base 부터 본다', async () => {
    const repo = await newRepo()
    await write(repo, 'a.ts', FILE_V1)
    await commit(repo, 'base on main')

    await repo.run('checkout', '-q', '-b', 'feature')
    await write(repo, 'f1.ts', 'export const f1 = 1\n')
    await commit(repo, 'feature commit 1')
    await write(repo, 'f2.ts', 'export const f2 = 2\n')
    await commit(repo, 'feature commit 2')

    // base 를 주지 않아도 main 을 감지해 브랜치의 두 커밋 전부를 본다
    const files = await collectDiff(repo.dir, {})
    expect(files.map((f) => f.path).sort()).toEqual(['f1.ts', 'f2.ts'])
  })

  it('main 위에 있으면 워킹 트리만 본다 (merge-base 가 HEAD)', async () => {
    const repo = await newRepo()
    await write(repo, 'a.ts', FILE_V1)
    await commit(repo, 'base')
    await write(repo, 'a.ts', FILE_V2)

    const files = await collectDiff(repo.dir, {})
    expect(files.map((f) => f.path)).toEqual(['a.ts'])
  })

  it('base 가 앞으로 나아가도 브랜치의 변경만 남는다 (merge-base 사용)', async () => {
    const repo = await newRepo()
    await write(repo, 'a.ts', FILE_V1)
    await commit(repo, 'base')
    await repo.run('checkout', '-q', '-b', 'feature')
    await write(repo, 'mine.ts', 'export const m = 1\n')
    await commit(repo, 'my work')

    // main 이 따로 나아간다
    await repo.run('checkout', '-q', 'main')
    await write(repo, 'theirs.ts', 'export const t = 1\n')
    await commit(repo, 'their work')
    await repo.run('checkout', '-q', 'feature')

    const files = await collectDiff(repo.dir, {})
    expect(files.map((f) => f.path)).toEqual(['mine.ts'])
  })

  it('master 이름도 감지한다', async () => {
    const repo = await newRepo()
    await repo.run('branch', '-m', 'main', 'master')
    await write(repo, 'a.ts', FILE_V1)
    await commit(repo, 'base')
    await repo.run('checkout', '-q', '-b', 'feature')
    await write(repo, 'new.ts', 'export const n = 1\n')
    await commit(repo, 'work')

    expect((await collectDiff(repo.dir, {})).map((f) => f.path)).toEqual(['new.ts'])
  })

  it('--base 로 명시하면 그것이 우선한다', async () => {
    const repo = await newRepo()
    await write(repo, 'a.ts', FILE_V1)
    await commit(repo, 'base')
    await repo.run('checkout', '-q', '-b', 'staging')
    await write(repo, 's.ts', 'export const s = 1\n')
    await commit(repo, 'staging work')
    await repo.run('checkout', '-q', '-b', 'feature')
    await write(repo, 'f.ts', 'export const f = 1\n')
    await commit(repo, 'feature work')

    // main 기준이면 둘 다, staging 기준이면 하나만
    expect((await collectDiff(repo.dir, { base: 'main' })).map((f) => f.path).sort()).toEqual([
      'f.ts',
      's.ts',
    ])
    expect((await collectDiff(repo.dir, { base: 'staging' })).map((f) => f.path)).toEqual(['f.ts'])
  })
})
