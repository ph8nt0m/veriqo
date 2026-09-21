import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { PrSnapshot } from '../watch/gating.js'

/**
 * 조직 단위 발견 (ADR-0013).
 *
 * 리포 하나가 아니라 **조직 전체**를 본다. `veriqo watch --org acme` 는
 * 그 조직의 모든 리포에서 열린 PR 을 찾는다.
 *
 * 리포마다 `gh pr list` 를 부르지 않고 **GraphQL search 한 번**으로 끝낸다 —
 * 리포 10개면 폴링마다 10번이고, 조직이 커지면 레이트리밋에 먼저 닿는다.
 *
 * 토큰을 다루지 않는다. 이미 인증된 `gh` 를 부를 뿐이다 (ADR-0013).
 */

const run = promisify(execFile)

export class OrgError extends Error {}

export type OrgRepo = {
  name: string
  owner: string
  defaultBranch: string
  archived: boolean
  private: boolean
  /** `owner/name` */
  slug: string
}

/** GraphQL search 가 한 번에 주는 최대치 */
export const SEARCH_PAGE = 100

async function gh(args: readonly string[], cwd?: string): Promise<string> {
  try {
    const { stdout } = await run('gh', [...args], {
      ...(cwd !== undefined ? { cwd } : {}),
      maxBuffer: 32 * 1024 * 1024,
    })
    return stdout
  } catch (e) {
    const err = e as { stderr?: string; message?: string; code?: string }
    if (err.code === 'ENOENT') {
      throw new OrgError('`gh` 를 찾을 수 없다. GitHub CLI 를 설치하고 인증하라 (ADR-0013)')
    }
    throw new OrgError(`gh ${args.slice(0, 2).join(' ')} 실패: ${err.stderr ?? err.message ?? ''}`)
  }
}

/**
 * 조직의 리포를 나열한다.
 *
 * **아카이브된 리포를 뺀다.** 읽기 전용이라 PR 이 열릴 수 없고, 목록에 남으면
 * 매번 클론 대상으로 잡힌다.
 */
export async function listOrgRepos(org: string, limit = 200): Promise<OrgRepo[]> {
  type Raw = {
    name: string
    isArchived: boolean
    isPrivate: boolean
    defaultBranchRef?: { name?: string } | null
  }
  const out = await gh([
    'repo',
    'list',
    org,
    '--limit',
    String(limit),
    '--json',
    'name,isArchived,isPrivate,defaultBranchRef',
  ])
  const rows = JSON.parse(out) as Raw[]
  return rows
    .filter((r) => !r.isArchived)
    .map((r) => ({
      name: r.name,
      owner: org,
      // 기본 브랜치가 없으면 빈 리포다. `main` 으로 가정하지 않고 그대로 둔다.
      defaultBranch: r.defaultBranchRef?.name ?? '',
      archived: r.isArchived,
      private: r.isPrivate,
      slug: `${org}/${r.name}`,
    }))
}

export type OrgPr = PrSnapshot & {
  owner: string
  repo: string
  title: string
  /** 이 리포의 기본 브랜치 */
  defaultBranch: string
  /**
   * 이 PR 이 바꾼 파일 — **전부를 확실히 알 때만** 채운다.
   *
   * 목록과 같은 조회에서 오므로 `headSha` 와 어긋나지 않는다. 한 쪽(`FILES_PAGE`)을
   * 넘었거나, 이름을 바꾼 파일이 있거나(옛 경로를 알 수 없다), 개수가 맞지 않으면
   * 비운다. 일부만 보고 "문서뿐"이라 하면 코드 변경이 리뷰 없이 통과한다.
   */
  changedPaths?: string[]
}

/** 목록 조회에서 PR 마다 받아 오는 변경 파일 수. 넘으면 `changedPaths` 를 비운다 */
export const FILES_PAGE = 100

/**
 * 조직 전체의 열린 PR.
 *
 * 게이팅에 필요한 필드를 **한 번에** 가져온다 (draft·라벨·작성자·base).
 * 나눠 가져오면 폴링 한 회차 안에서 PR 이 바뀌어 판단이 섞인다.
 */
export async function listOrgOpenPrs(org: string, limit = SEARCH_PAGE): Promise<OrgPr[]> {
  const query = `query($q:String!,$first:Int!){
    search(query:$q, type:ISSUE, first:$first){
      nodes{
        ... on PullRequest{
          number
          title
          isDraft
          headRefOid
          baseRefName
          updatedAt
          author{ login __typename }
          labels(first:20){ nodes{ name } }
          changedFiles
          files(first:${FILES_PAGE}){ nodes{ path changeType } }
          repository{ name isArchived owner{ login } defaultBranchRef{ name } }
        }
      }
    }
  }`

  const out = await gh([
    'api',
    'graphql',
    '-f',
    `query=${query}`,
    '-F',
    `q=org:${org} is:pr is:open`,
    '-F',
    `first=${Math.min(limit, SEARCH_PAGE)}`,
  ])
  const parsed = JSON.parse(out) as { data?: { search?: { nodes?: SearchNode[] } } }
  return toOrgPrs(parsed.data?.search?.nodes ?? [], org)
}

/** GraphQL search 노드. PR 이 아닌 것도 섞여 온다 */
export type SearchNode = {
  number?: number
  title?: string
  isDraft?: boolean
  headRefOid?: string
  baseRefName?: string
  updatedAt?: string
  author?: { login?: string; __typename?: string } | null
  labels?: { nodes?: Array<{ name?: string }> } | null
  changedFiles?: number
  files?: { nodes?: Array<{ path?: string; changeType?: string }> } | null
  repository?: {
    name?: string
    isArchived?: boolean
    owner?: { login?: string }
    defaultBranchRef?: { name?: string } | null
  } | null
}

/**
 * search 노드를 PR 로 옮긴다.
 *
 * `type: ISSUE` 검색은 **이슈도 돌려준다.** PR 필드가 없는 노드를 그대로 쓰면
 * `number: undefined` 인 항목이 리뷰 대상에 들어간다.
 */
export function toOrgPrs(nodes: readonly SearchNode[], org: string): OrgPr[] {
  const prs: OrgPr[] = []
  for (const n of nodes) {
    if (n.number === undefined || n.repository?.name === undefined) continue
    // 아카이브된 리포에는 쓸 수 없다. 리뷰해도 게시가 실패한다.
    if (n.repository.isArchived === true) continue
    const login = n.author?.login ?? ''
    // GraphQL 은 봇을 `__typename: 'Bot'` 으로 알린다. 이름 추측보다 정확하고,
    // 게이팅이 `[bot]` 접미어를 보므로 없으면 붙여 준다.
    const isBot = n.author?.__typename === 'Bot'
    const changedPaths = completePaths(n)
    prs.push({
      number: n.number,
      title: n.title ?? '',
      headSha: n.headRefOid ?? '',
      baseRef: n.baseRefName ?? '',
      authorLogin: isBot && !login.endsWith('[bot]') ? `${login}[bot]` : login,
      draft: n.isDraft === true,
      labels: (n.labels?.nodes ?? []).map((l) => l.name ?? '').filter((x) => x !== ''),
      ...(n.updatedAt !== undefined ? { updatedAt: n.updatedAt } : {}),
      owner: n.repository.owner?.login ?? org,
      repo: n.repository.name,
      defaultBranch: n.repository.defaultBranchRef?.name ?? '',
      ...(changedPaths !== undefined ? { changedPaths } : {}),
    })
  }
  // 결정론적 순서. 리포 이름 → PR 번호.
  return prs.sort((a, b) => (a.repo < b.repo ? -1 : a.repo > b.repo ? 1 : 0) || a.number - b.number)
}

/**
 * 변경 파일 목록이 **빠짐없을 때만** 돌려준다.
 *
 * 비어 있어도 돌려주지 않는다 — 막 열린 PR 은 GitHub 이 diff 를 아직 계산하지 않아
 * `changedFiles: 0` 으로 올 수 있다. 그것을 "바뀐 것이 없다"로 읽으면 안 된다.
 */
function completePaths(n: SearchNode): string[] | undefined {
  const nodes = n.files?.nodes
  if (nodes === undefined || n.changedFiles === undefined) return undefined
  if (nodes.length === 0 || nodes.length !== n.changedFiles) return undefined
  const paths: string[] = []
  for (const f of nodes) {
    if (f.path === undefined || f.path === '') return undefined
    if (f.changeType === 'RENAMED' || f.changeType === 'COPIED') return undefined
    paths.push(f.path)
  }
  return paths
}

/**
 * 조직 이름이 쓸 만한가.
 *
 * 슬래시가 들어오면 사용자가 `org/repo` 를 넣은 것이다 — 조용히 앞부분만 쓰면
 * 의도하지 않은 범위로 돈다.
 */
export function validateOrg(org: string): string | undefined {
  const t = org.trim()
  if (t === '') return '조직 이름이 비어 있다'
  if (t.includes('/')) return `조직 이름에 \`/\` 를 쓸 수 없다: ${t} — 리포가 아니라 조직을 넘기라`
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(t)) {
    return `조직 이름 형식이 아니다: ${t}`
  }
  return undefined
}
