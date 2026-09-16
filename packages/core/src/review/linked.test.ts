import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { git } from '../git/run.js'
import {
  findLocalCheckouts,
  type LinkResolution,
  MAX_LINKED,
  parseLinkedRefs,
  remoteMatches,
  renderLinkInfo,
  resolveLinkedRepos,
} from './linked.js'

const LINKED = ['acme/backend', 'acme/shared', 'group/sub/svc']

describe('명시 참조 파싱', () => {
  it('`owner/repo#123` 을 읽는다', () => {
    expect(parseLinkedRefs('see acme/backend#42 for the API', LINKED)).toEqual([
      { repository: 'acme/backend', kind: 'pr', number: 42 },
    ])
  })

  it('PR URL 을 읽는다', () => {
    expect(parseLinkedRefs('https://github.com/acme/backend/pull/7', LINKED)).toEqual([
      { repository: 'acme/backend', kind: 'pr', number: 7 },
    ])
  })

  it('GitLab MR URL 과 중첩 group 을 읽는다', () => {
    expect(parseLinkedRefs('https://gitlab.com/group/sub/svc/-/merge_requests/3', LINKED)).toEqual([
      { repository: 'group/sub/svc', kind: 'pr', number: 3 },
    ])
  })

  it('브랜치 URL 을 읽는다', () => {
    expect(parseLinkedRefs('https://github.com/acme/shared/tree/feat/x', LINKED)).toEqual([
      { repository: 'acme/shared', kind: 'branch', branch: 'feat/x' },
    ])
  })

  it('`owner/repo@branch` 를 읽는다', () => {
    expect(parseLinkedRefs('depends on acme/shared@feat/orders-v2', LINKED)).toEqual([
      { repository: 'acme/shared', kind: 'branch', branch: 'feat/orders-v2' },
    ])
  })

  it('**링크되지 않은 리포 참조는 무시한다** — 본문 한 줄로 링크를 넓힐 수 없다', () => {
    expect(parseLinkedRefs('evil/repo#1 and https://github.com/evil/repo/pull/2', LINKED)).toEqual(
      [],
    )
  })

  it('비슷한 이름에 속지 않는다', () => {
    expect(parseLinkedRefs('notacme/backend#1', LINKED)).toEqual([])
  })

  it('같은 참조를 두 번 세지 않는다', () => {
    const body = 'acme/backend#42 그리고 https://github.com/acme/backend/pull/42'
    expect(parseLinkedRefs(body, LINKED)).toHaveLength(1)
  })

  it('참조가 없으면 빈 배열이다', () => {
    expect(parseLinkedRefs('그냥 설명입니다', LINKED)).toEqual([])
  })

  it('여러 리포를 한 본문에서 읽는다', () => {
    const refs = parseLinkedRefs('acme/backend#1 과 acme/shared@dev', LINKED)
    expect(refs.map((r) => r.repository).sort()).toEqual(['acme/backend', 'acme/shared'])
  })
})

describe('원격 매칭', () => {
  it('호스트가 붙어 있어도 맞춘다', () => {
    expect(remoteMatches('github.com/acme/backend', 'acme/backend')).toBe(true)
  })

  it('**접두사가 다른 소유자에 속지 않는다**', () => {
    expect(remoteMatches('github.com/evil-acme/backend', 'acme/backend')).toBe(false)
    expect(remoteMatches('github.com/acme/backend-v2', 'acme/backend')).toBe(false)
  })

  it('완전 일치도 맞춘다', () => {
    expect(remoteMatches('acme/backend', 'acme/backend')).toBe(true)
  })
})

describe('로컬 체크아웃 탐색', () => {
  let base: string
  const mkRepo = async (name: string, remote: string) => {
    const dir = join(base, name)
    await git(['init', '-q', dir], { cwd: base })
    await git(['remote', 'add', 'origin', remote], { cwd: dir })
    return dir
  }

  beforeEach(async () => {
    base = await mkdtemp(join(tmpdir(), 'veriqo-linked-'))
  })
  afterEach(async () => {
    await rm(base, { recursive: true, force: true })
  })

  it('형제 디렉터리에서 찾는다', async () => {
    const me = await mkRepo('me', 'git@github.com:acme/web.git')
    await mkRepo('backend', 'git@github.com:acme/backend.git')
    const found = await findLocalCheckouts(me, ['acme/backend'])
    expect(found).toHaveLength(1)
    expect(found[0]?.repository).toBe('acme/backend')
  })

  it('자기 자신은 후보가 아니다', async () => {
    const me = await mkRepo('me', 'git@github.com:acme/web.git')
    expect(await findLocalCheckouts(me, ['acme/web'])).toEqual([])
  })

  it('git 리포가 아닌 디렉터리를 건너뛴다', async () => {
    const me = await mkRepo('me', 'git@github.com:acme/web.git')
    await writeFile(join(base, 'notes.txt'), 'x')
    expect(await findLocalCheckouts(me, ['acme/backend'])).toEqual([])
  })

  it('못 찾으면 빈 배열이다 — 추측하지 않는다', async () => {
    const me = await mkRepo('me', 'git@github.com:acme/web.git')
    expect(await findLocalCheckouts(me, ['acme/nowhere'])).toEqual([])
  })
})

describe('대상 ref 결정', () => {
  let base: string
  let me: string
  let backend: string

  const commit = async (dir: string) => {
    await writeFile(join(dir, 'a.txt'), 'x')
    await git(['add', '.'], { cwd: dir })
    await git(['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init'], { cwd: dir })
  }

  beforeEach(async () => {
    base = await mkdtemp(join(tmpdir(), 'veriqo-linked2-'))
    me = join(base, 'me')
    backend = join(base, 'backend')
    await git(['init', '-q', '-b', 'main', me], { cwd: base })
    await git(['remote', 'add', 'origin', 'git@github.com:acme/web.git'], { cwd: me })
    await git(['init', '-q', '-b', 'main', backend], { cwd: base })
    await git(['remote', 'add', 'origin', 'git@github.com:acme/backend.git'], { cwd: backend })
    await commit(backend)
  })
  afterEach(async () => {
    await rm(base, { recursive: true, force: true })
  })

  it('체크아웃이 없으면 스킵하고 **이유를 남긴다**', async () => {
    const r = await resolveLinkedRepos({
      repoRoot: me,
      linked: [{ repository: 'acme/nowhere' }],
    })
    expect(r[0]?.path).toBeUndefined()
    expect(r[0]?.skipped).toContain('클론하지 않는다')
  })

  it('브랜치 이름이 같으면 자동으로 그것을 본다', async () => {
    await git(['branch', 'feat/orders'], { cwd: backend })
    const r = await resolveLinkedRepos({
      repoRoot: me,
      headBranch: 'feat/orders',
      linked: [{ repository: 'acme/backend' }],
    })
    expect(r[0]?.why).toBe('same-branch')
    expect(r[0]?.ref).toEqual({ kind: 'branch', branch: 'feat/orders' })
  })

  it('같은 이름 브랜치에 열린 PR 이 있으면 그쪽을 **선호한다**', async () => {
    await git(['branch', 'feat/orders'], { cwd: backend })
    const r = await resolveLinkedRepos({
      repoRoot: me,
      headBranch: 'feat/orders',
      linked: [{ repository: 'acme/backend' }],
      openPrFor: async () => 123,
    })
    expect(r[0]?.ref).toEqual({ kind: 'pr', number: 123, branch: 'feat/orders' })
    expect(r[0]?.why).toBe('same-branch')
  })

  it('같은 이름 브랜치가 없으면 기본 브랜치다', async () => {
    const r = await resolveLinkedRepos({
      repoRoot: me,
      headBranch: 'feat/nope',
      linked: [{ repository: 'acme/backend' }],
    })
    expect(r[0]?.why).toBe('default')
  })

  it('**명시 참조가 same-branch 를 이긴다**', async () => {
    await git(['branch', 'feat/orders'], { cwd: backend })
    await git(['branch', 'hotfix'], { cwd: backend })
    const r = await resolveLinkedRepos({
      repoRoot: me,
      headBranch: 'feat/orders',
      prBody: 'acme/backend@hotfix 를 봐라',
      linked: [{ repository: 'acme/backend' }],
    })
    expect(r[0]?.why).toBe('explicit-branch')
    expect(r[0]?.ref).toEqual({ kind: 'branch', branch: 'hotfix' })
  })

  it('명시한 PR 이 닫혀 있으면 기본 브랜치로 폴백하고 **이유를 남긴다**', async () => {
    const r = await resolveLinkedRepos({
      repoRoot: me,
      prBody: 'acme/backend#9',
      linked: [{ repository: 'acme/backend' }],
      prInfo: async () => ({ branch: 'old', open: false }),
    })
    expect(r[0]?.why).toBe('default')
    expect(r[0]?.skipped).toContain('열려 있지 않다')
  })

  it('명시한 PR 이 열려 있으면 그 브랜치를 본다', async () => {
    const r = await resolveLinkedRepos({
      repoRoot: me,
      prBody: 'acme/backend#9',
      linked: [{ repository: 'acme/backend' }],
      prInfo: async () => ({ branch: 'feat/api', open: true }),
    })
    expect(r[0]?.ref).toEqual({ kind: 'pr', number: 9, branch: 'feat/api' })
    expect(r[0]?.why).toBe('explicit-pr')
  })

  it('PR 상태를 물어볼 방법이 없으면 **모른다고 말한다**', async () => {
    const r = await resolveLinkedRepos({
      repoRoot: me,
      prBody: 'acme/backend#9',
      linked: [{ repository: 'acme/backend' }],
    })
    expect(r[0]?.skipped).toContain('확인할 방법이 없다')
  })

  it('명시한 브랜치가 없으면 기본 브랜치로 폴백한다', async () => {
    const r = await resolveLinkedRepos({
      repoRoot: me,
      prBody: 'acme/backend@nope',
      linked: [{ repository: 'acme/backend' }],
    })
    expect(r[0]?.why).toBe('default')
    expect(r[0]?.skipped).toContain('없다')
  })

  it('**리뷰 중인 리포 자신은 링크에서 뺀다**', async () => {
    const r = await resolveLinkedRepos({
      repoRoot: me,
      selfRemote: 'github.com/acme/web',
      linked: [{ repository: 'acme/web' }, { repository: 'acme/backend' }],
    })
    expect(r.map((x) => x.repository)).toEqual(['acme/backend'])
  })

  it('최대 20개까지만 본다 — 스키마 maxItems 와 같다', async () => {
    const linked = Array.from({ length: 30 }, (_, i) => ({ repository: `acme/r${i}` }))
    const r = await resolveLinkedRepos({ repoRoot: me, linked })
    expect(r).toHaveLength(MAX_LINKED)
  })

  it('instructions 를 그대로 가져간다', async () => {
    const r = await resolveLinkedRepos({
      repoRoot: me,
      linked: [{ repository: 'acme/backend', instructions: '주문 API 를 소유한다' }],
    })
    expect(r[0]?.instructions).toBe('주문 API 를 소유한다')
  })
})

describe('Review info 렌더링', () => {
  const r = (over: Partial<LinkResolution>): LinkResolution => ({
    repository: 'acme/backend',
    source: 'manual',
    ...over,
  })

  it('무엇을 봤는지 말한다', () => {
    const out = renderLinkInfo([
      r({
        path: '/x',
        ref: { kind: 'pr', number: 123, branch: 'feat/orders-v2' },
        why: 'same-branch',
      }),
    ])
    expect(out).toContain('#123')
    expect(out).toContain('feat/orders-v2')
    expect(out).toContain('브랜치 이름이 같아서')
  })

  it('건너뛴 리포도 보여 준다 — 조용히 빠지면 안 된다', () => {
    const out = renderLinkInfo([r({ skipped: '로컬에 체크아웃이 없다' })])
    expect(out).toContain('건너뜀')
    expect(out).toContain('로컬에 체크아웃이 없다')
  })

  it('폴백했으면 왜인지 같이 말한다', () => {
    const out = renderLinkInfo([
      r({
        path: '/x',
        ref: { kind: 'default', branch: 'main' },
        why: 'default',
        skipped: 'PR 이 닫혔다',
      }),
    ])
    expect(out).toContain('기본 브랜치')
    expect(out).toContain('PR 이 닫혔다')
  })

  it('링크가 없으면 아무것도 쓰지 않는다', () => {
    expect(renderLinkInfo([])).toBe('')
  })
})

describe('기본 브랜치 폴백', () => {
  let base: string
  let me: string
  let backend: string

  beforeEach(async () => {
    base = await mkdtemp(join(tmpdir(), 'veriqo-linked3-'))
    me = join(base, 'me')
    backend = join(base, 'backend')
    await git(['init', '-q', '-b', 'main', me], { cwd: base })
    await git(['remote', 'add', 'origin', 'git@github.com:acme/web.git'], { cwd: me })
    await git(['init', '-q', '-b', 'trunk', backend], { cwd: base })
    await git(['remote', 'add', 'origin', 'git@github.com:acme/backend.git'], { cwd: backend })
    await writeFile(join(backend, 'a.txt'), 'x')
    await git(['add', '.'], { cwd: backend })
    await git(['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init'], {
      cwd: backend,
    })
  })
  afterEach(async () => {
    await rm(base, { recursive: true, force: true })
  })

  it('`origin/HEAD` 가 없으면 체크아웃된 브랜치를 쓴다', async () => {
    // `git init` 뒤 원격만 붙인 리포에는 `origin/HEAD` 가 없다. 여기서
    // undefined 를 돌려주면 링크 리포 스캔이 통째로 조용히 빠진다.
    const r = await resolveLinkedRepos({
      repoRoot: me,
      linked: [{ repository: 'acme/backend' }],
    })
    expect(r[0]?.why).toBe('default')
    expect(r[0]?.ref).toEqual({ kind: 'default', branch: 'trunk' })
  })
})
