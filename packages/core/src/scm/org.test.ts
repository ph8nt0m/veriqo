import { describe, expect, it } from 'vitest'
import { type SearchNode, toOrgPrs, validateOrg } from './org.js'
import { baseRefFor, defaultWorkspaceRoot, PR_REF_PREFIX, repoDir } from './workspace.js'

const node = (over: Partial<SearchNode> = {}): SearchNode => ({
  number: 12,
  title: 'PR 제목',
  isDraft: false,
  headRefOid: 'abc123',
  baseRefName: 'main',
  author: { login: 'dongjun', __typename: 'User' },
  labels: { nodes: [{ name: 'ci' }] },
  repository: {
    name: 'acme-app',
    isArchived: false,
    owner: { login: 'acme' },
    defaultBranchRef: { name: 'main' },
  },
  ...over,
})

describe('조직 이름 검증', () => {
  it('평범한 이름을 받는다', () => {
    expect(validateOrg('acme')).toBeUndefined()
    expect(validateOrg('acme')).toBeUndefined()
  })

  it('빈 이름을 막는다', () => {
    expect(validateOrg('  ')).toContain('비어 있다')
  })

  it('org/repo 를 넣으면 알려준다 — 조용히 앞부분만 쓰지 않는다', () => {
    // 그러면 의도하지 않은 범위로 돈다.
    const msg = validateOrg('acme/acme-app')
    expect(msg).toContain('/')
    expect(msg).toContain('조직을 넘기라')
  })

  it('형식이 아니면 막는다', () => {
    expect(validateOrg('has space')).toContain('형식이 아니다')
    expect(validateOrg('-leading')).toContain('형식이 아니다')
  })
})

describe('search 노드 → PR', () => {
  it('필드를 옮긴다', () => {
    const [pr] = toOrgPrs([node()], 'acme')
    expect(pr).toMatchObject({
      number: 12,
      repo: 'acme-app',
      owner: 'acme',
      baseRef: 'main',
      headSha: 'abc123',
      draft: false,
      labels: ['ci'],
      authorLogin: 'dongjun',
    })
  })

  it('PR 이 아닌 노드를 버린다 — search 는 이슈도 돌려준다', () => {
    expect(toOrgPrs([{ title: '이슈' }], 'x')).toEqual([])
    expect(toOrgPrs([node({ repository: null })], 'x')).toEqual([])
  })

  it('아카이브된 리포를 뺀다 — 게시가 실패한다', () => {
    const n = node()
    const archived: SearchNode = {
      ...n,
      repository: { ...n.repository, isArchived: true },
    }
    expect(toOrgPrs([archived], 'x')).toEqual([])
  })

  it('봇에 [bot] 접미어를 붙인다 — 게이팅이 그것을 본다', () => {
    const [pr] = toOrgPrs(
      [node({ author: { login: 'dependabot', __typename: 'Bot' } })],
      'acme',
    )
    expect(pr?.authorLogin).toBe('dependabot[bot]')
  })

  it('이미 붙어 있으면 두 번 붙이지 않는다', () => {
    const [pr] = toOrgPrs(
      [node({ author: { login: 'renovate[bot]', __typename: 'Bot' } })],
      'acme',
    )
    expect(pr?.authorLogin).toBe('renovate[bot]')
  })

  it('사람은 그대로 둔다', () => {
    const [pr] = toOrgPrs([node({ author: { login: 'bottle', __typename: 'User' } })], 'x')
    expect(pr?.authorLogin).toBe('bottle')
  })

  it('작성자가 없어도 터지지 않는다', () => {
    const [pr] = toOrgPrs([node({ author: null })], 'x')
    expect(pr?.authorLogin).toBe('')
  })

  it('빈 라벨 이름을 거른다', () => {
    const [pr] = toOrgPrs([node({ labels: { nodes: [{ name: '' }, { name: 'a' }] } })], 'x')
    expect(pr?.labels).toEqual(['a'])
  })

  it('결정론적으로 정렬한다 — 리포 이름, 그다음 번호', () => {
    const n = node()
    const mk = (repo: string, number: number): SearchNode => ({
      ...n,
      number,
      repository: { ...n.repository, name: repo },
    })
    const got = toOrgPrs([mk('b', 2), mk('a', 5), mk('a', 1)], 'x')
    expect(got.map((p) => `${p.repo}#${p.number}`)).toEqual(['a#1', 'a#5', 'b#2'])
  })

  describe('변경 파일', () => {
    const files = (...paths: string[]) => ({
      changedFiles: paths.length,
      files: { nodes: paths.map((path) => ({ path, changeType: 'MODIFIED' })) },
    })

    it('전부 받았으면 옮긴다', () => {
      const [pr] = toOrgPrs([node(files('README.md', 'docs/a.md'))], 'x')
      expect(pr?.changedPaths).toEqual(['README.md', 'docs/a.md'])
    })

    it('한 쪽을 넘으면 비운다 — 일부만 보고 "문서뿐"이라 하면 코드가 리뷰 없이 지나간다', () => {
      const [pr] = toOrgPrs([node({ ...files('README.md'), changedFiles: 101 })], 'x')
      expect(pr?.changedPaths).toBeUndefined()
    })

    it('이름을 바꾼 파일이 있으면 비운다 — 옛 경로가 코드였을 수 있다', () => {
      const [pr] = toOrgPrs(
        [
          node({
            changedFiles: 1,
            files: { nodes: [{ path: 'docs/a.md', changeType: 'RENAMED' }] },
          }),
        ],
        'x',
      )
      expect(pr?.changedPaths).toBeUndefined()
    })

    it('0개면 비운다 — 막 열린 PR 은 diff 가 아직 계산되지 않았을 수 있다', () => {
      const [pr] = toOrgPrs([node({ changedFiles: 0, files: { nodes: [] } })], 'x')
      expect(pr?.changedPaths).toBeUndefined()
    })

    it('필드가 없으면 비운다', () => {
      const [pr] = toOrgPrs([node()], 'x')
      expect(pr?.changedPaths).toBeUndefined()
      expect(pr).not.toHaveProperty('changedPaths')
    })
  })

  it('owner 가 없으면 조직 이름을 쓴다', () => {
    const n = node()
    const { owner: _drop, ...repoWithoutOwner } = n.repository ?? {}
    const [pr] = toOrgPrs([{ ...n, repository: repoWithoutOwner }], 'fallback')
    expect(pr?.owner).toBe('fallback')
  })
})

describe('워크스페이스 경로', () => {
  it('owner/repo 로 나눈다 — 이름이 겹쳐도 섞이지 않는다', () => {
    expect(repoDir('/ws', 'acme', 'app')).toBe('/ws/acme/app')
    expect(repoDir('/ws', 'other', 'app')).not.toBe(repoDir('/ws', 'acme', 'app'))
  })

  it('base 는 원격 추적 ref 를 쓴다 — 로컬 브랜치는 낡는다', () => {
    expect(baseRefFor('main')).toBe('origin/main')
  })

  it('PR ref 가 남의 브랜치와 섞이지 않는 네임스페이스에 있다', () => {
    expect(PR_REF_PREFIX.startsWith('refs/veriqo/')).toBe(true)
  })

  it('기본 루트는 데이터 디렉터리 아래다', () => {
    expect(defaultWorkspaceRoot('/data')).toBe('/data/repos')
  })
})
