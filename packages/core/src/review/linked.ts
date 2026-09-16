import { execFile } from 'node:child_process'
import { readdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { normalizeRemote } from '../git/run.js'

const exec = promisify(execFile)

/**
 * 링크된 리포 (`knowledge_base.linked_repositories`) — research/04 §multi-repo.
 *
 * CodeRabbit 은 링크된 리포를 **클론해서** 본다. 우리는 클론하지 않는다:
 * ADR-0005 대로 **이미 로컬에 체크아웃돼 있는 것만** 쓴다. 토큰을 다루지 않는
 * 것이 원칙이고 (ADR-0001·0013), 클론하려면 자격증명이 필요하다.
 *
 * 그래서 `owner/repo` 를 로컬 경로로 옮기는 단계가 하나 더 있다. 없으면
 * **조용히 넘기지 않고 스킵 사유를 남긴다** — 크로스 리포 지적이 안 나온 것이
 * "영향이 없어서"인지 "리포를 못 찾아서"인지 구별돼야 한다.
 */

export type LinkedSpec = {
  /** `owner/repo` (GitHub·Bitbucket) · `group/sub/repo` (GitLab) */
  repository: string
  /** 이 리포가 무엇인지. 최대 2000자 (스키마가 강제한다) */
  instructions?: string
}

export type ExplicitRef =
  | { repository: string; kind: 'pr'; number: number }
  | { repository: string; kind: 'branch'; branch: string }

/**
 * PR 본문에서 명시 참조를 뽑는다 (research/04 §multi-repo 표).
 *
 * **이미 링크된 리포에만 효과가 있다.** 링크되지 않은 리포를 참조해도 무시하고
 * 링크 집합을 넓히지 않는다 — 넓히면 PR 본문 한 줄로 임의의 리포를 읽게 만들
 * 수 있고, 그것은 설정이 아니라 우회다.
 */
export function parseLinkedRefs(body: string, linked: readonly string[]): ExplicitRef[] {
  const allowed = new Set(linked)
  const out: ExplicitRef[] = []
  const seen = new Set<string>()

  const add = (r: ExplicitRef) => {
    if (!allowed.has(r.repository)) return
    const key = `${r.repository} ${r.kind} ${r.kind === 'pr' ? r.number : r.branch}`
    if (seen.has(key)) return
    seen.add(key)
    out.push(r)
  }

  // PR·MR URL. GitHub `/pull/123`, GitLab `/-/merge_requests/123`
  for (const m of body.matchAll(
    /https?:\/\/[^\s/]+\/([\w.-]+(?:\/[\w.-]+)+?)(?:\/-)?\/(?:pull|merge_requests)\/(\d+)/g,
  )) {
    const [, repository, num] = m
    if (repository === undefined || num === undefined) continue
    add({ repository, kind: 'pr', number: Number.parseInt(num, 10) })
  }

  // 브랜치 URL. `/tree/branch`
  for (const m of body.matchAll(
    /https?:\/\/[^\s/]+\/([\w.-]+(?:\/[\w.-]+)+?)(?:\/-)?\/tree\/([\w./-]+)/g,
  )) {
    const [, repository, branch] = m
    if (repository === undefined || branch === undefined) continue
    add({ repository, kind: 'branch', branch })
  }

  // `owner/repo#123`. **URL 안의 `#` 프래그먼트와 섞이지 않게** 앞이 경계여야 한다.
  for (const m of body.matchAll(/(?:^|[\s([])([\w.-]+(?:\/[\w.-]+)+)#(\d+)\b/gm)) {
    const [, repository, num] = m
    if (repository === undefined || num === undefined) continue
    add({ repository, kind: 'pr', number: Number.parseInt(num, 10) })
  }

  // `owner/repo@branch-name`
  for (const m of body.matchAll(/(?:^|[\s([])([\w.-]+(?:\/[\w.-]+)+)@([\w./-]+)/gm)) {
    const [, repository, branch] = m
    if (repository === undefined || branch === undefined) continue
    add({ repository, kind: 'branch', branch })
  }

  return out
}

/**
 * `owner/repo` 가 이 원격을 가리키나.
 *
 * `normalizeRemote` 는 호스트를 포함한 `github.com/owner/repo` 를 준다.
 * 설정은 호스트 없이 `owner/repo` 로 적으므로 **뒤쪽 일치**로 본다.
 * 경계를 지켜서 `evil-owner/repo` 가 `owner/repo` 로 매칭되지 않게 한다.
 */
export function remoteMatches(remote: string, repository: string): boolean {
  if (remote === repository) return true
  return remote.endsWith(`/${repository}`)
}

export type LocalCheckout = { repository: string; path: string; remote: string }

/**
 * 로컬 체크아웃을 찾는다.
 *
 * **형제 디렉터리 한 겹만 본다.** 홈 전체를 뒤지면 느리고, 사용자가 예상하지
 * 못한 곳을 읽게 된다. 대부분의 사람이 관련 리포를 나란히 둔다.
 */
export async function findLocalCheckouts(
  repoRoot: string,
  wanted: readonly string[],
  opts: { extraDirs?: readonly string[]; gitExecutable?: string } = {},
): Promise<LocalCheckout[]> {
  const parent = dirname(resolve(repoRoot))
  const roots = [parent, ...(opts.extraDirs ?? [])]
  const found = new Map<string, LocalCheckout>()

  for (const root of roots) {
    let entries: string[]
    try {
      entries = (await readdir(root, { withFileTypes: true }))
        .filter((e) => e.isDirectory() || e.isSymbolicLink())
        .map((e) => join(root, e.name))
    } catch {
      continue
    }
    for (const dir of entries) {
      if (resolve(dir) === resolve(repoRoot)) continue
      const remote = await originOf(dir, opts.gitExecutable)
      if (remote === undefined) continue
      for (const repository of wanted) {
        if (found.has(repository)) continue
        if (remoteMatches(remote, repository)) {
          found.set(repository, { repository, path: dir, remote })
        }
      }
    }
  }
  // 결정론을 위해 이름순.
  return [...found.values()].sort((a, b) => (a.repository < b.repository ? -1 : 1))
}

async function originOf(dir: string, gitExecutable = 'git'): Promise<string | undefined> {
  try {
    const { stdout } = await exec(gitExecutable, ['remote', 'get-url', 'origin'], {
      cwd: dir,
      timeout: 5_000,
    })
    return normalizeRemote(stdout.trim())
  } catch {
    // git 리포가 아니거나 원격이 없다.
    return undefined
  }
}

export type ResolvedRef =
  | { kind: 'pr'; number: number; branch: string }
  | { kind: 'branch'; branch: string }
  | { kind: 'default'; branch: string }

export type LinkResolution = {
  repository: string
  instructions?: string
  /** 로컬 체크아웃 경로. 없으면 이 리포는 쓰지 못한다 */
  path?: string
  /** 어떻게 링크됐나. 자동 링크는 아직 없다 — 전부 `manual` 이다 */
  source: 'manual'
  ref?: ResolvedRef
  /** 왜 그 ref 인가 */
  why?: 'explicit-pr' | 'explicit-branch' | 'same-branch' | 'default'
  /** 못 쓴 이유. **있으면 이 리포는 리뷰에 들어가지 않는다** */
  skipped?: string
}

export type ResolveInput = {
  /** 리뷰 중인 리포의 루트 */
  repoRoot: string
  /** 리뷰 중인 리포의 식별자 (`normalizeRemote` 결과) */
  selfRemote?: string
  /** 우리 PR 의 head 브랜치 */
  headBranch?: string
  /** PR 본문. 명시 참조를 여기서 찾는다 */
  prBody?: string
  linked: readonly LinkedSpec[]
  extraDirs?: readonly string[]
  gitExecutable?: string
  /**
   * 브랜치에 **열린** PR 이 있는지 묻는다. 없으면 브랜치 자체를 쓴다.
   *
   * 주입받는 이유: `gh` 호출을 여기 박으면 테스트가 네트워크를 타고,
   * `gh` 가 없는 환경에서 전체가 실패한다.
   */
  openPrFor?: (repository: string, branch: string) => Promise<number | undefined>
  /**
   * PR 번호로 브랜치와 열림 여부를 묻는다.
   *
   * `openPrFor` 와 **방향이 반대라 따로 둔다.** 명시 참조(`owner/repo#123`)는
   * 번호만 주므로 브랜치를 역으로 알아내야 하고, same-branch 매칭은 브랜치만
   * 주므로 번호를 알아내야 한다. 하나로 합치면 한쪽이 늘 불능이 된다.
   */
  prInfo?: (
    repository: string,
    number: number,
  ) => Promise<{ branch: string; open: boolean } | undefined>
}

/** 링크 최대 개수. 스키마의 `maxItems` 와 같은 값이다 */
export const MAX_LINKED = 20

/**
 * 링크된 리포마다 무엇을 볼지 정한다.
 *
 * 우선순위 (research/04 §multi-repo):
 * 1. **명시 참조가 항상 이긴다.** PR 본문에 적었으면 그 뜻대로 한다
 * 2. 없으면 **same-branch 매칭** — 링크 리포에 내 head 브랜치와 같은 이름의
 *    브랜치가 있으면 그것을 본다. 그 브랜치의 **열린 PR 을 선호**한다
 * 3. 둘 다 없으면 기본 브랜치
 *
 * 참조한 PR 이 닫혔거나 없으면 **무시하고 기본 브랜치로 폴백**한다 — 조사에
 * 적힌 동작이고, 닫힌 PR 의 diff 를 최신인 양 읽는 것보다 낫다.
 */
export async function resolveLinkedRepos(input: ResolveInput): Promise<LinkResolution[]> {
  // **자기 자신은 뺀다.** 리뷰 중인 리포를 "관련 리포"로 다시 읽으면 같은
  // 변경을 두 번 보게 된다.
  const specs = input.linked
    .filter((l) => input.selfRemote === undefined || !remoteMatches(input.selfRemote, l.repository))
    .slice(0, MAX_LINKED)
  if (specs.length === 0) return []

  const names = specs.map((s) => s.repository)
  const checkouts = new Map(
    (
      await findLocalCheckouts(input.repoRoot, names, {
        ...(input.extraDirs !== undefined ? { extraDirs: input.extraDirs } : {}),
        ...(input.gitExecutable !== undefined ? { gitExecutable: input.gitExecutable } : {}),
      })
    ).map((c) => [c.repository, c]),
  )

  const refs = input.prBody === undefined ? [] : parseLinkedRefs(input.prBody, names)
  const out: LinkResolution[] = []

  for (const spec of specs) {
    const base: LinkResolution = {
      repository: spec.repository,
      source: 'manual',
      ...(spec.instructions !== undefined && spec.instructions !== ''
        ? { instructions: spec.instructions }
        : {}),
    }
    const checkout = checkouts.get(spec.repository)
    if (checkout === undefined) {
      out.push({
        ...base,
        skipped: '로컬에 체크아웃이 없다 — 우리는 리포를 클론하지 않는다 (ADR-0005)',
      })
      continue
    }
    const path = checkout.path
    const explicit = refs.find((r) => r.repository === spec.repository)

    if (explicit?.kind === 'pr') {
      const info = await input.prInfo?.(spec.repository, explicit.number)
      if (info?.open === true) {
        out.push({
          ...base,
          path,
          ref: { kind: 'pr', number: explicit.number, branch: info.branch },
          why: 'explicit-pr',
        })
        continue
      }
      // 닫혔거나 없거나 물어볼 방법이 없다 → 기본 브랜치로 폴백한다.
      // **조용히 넘기지 않는다** — 왜 본문에 적은 대로 안 됐는지 말한다.
      const fallback = await defaultBranchOf(path, input.gitExecutable)
      out.push({
        ...base,
        path,
        ...(fallback !== undefined ? { ref: { kind: 'default', branch: fallback } } : {}),
        why: 'default',
        skipped:
          info === undefined
            ? `PR #${explicit.number} 의 상태를 확인할 방법이 없다 — 기본 브랜치를 본다`
            : `참조한 PR #${explicit.number} 이 열려 있지 않다 — 기본 브랜치를 본다`,
      })
      continue
    }

    if (explicit?.kind === 'branch') {
      if (await branchExists(path, explicit.branch, input.gitExecutable)) {
        out.push({
          ...base,
          path,
          ref: { kind: 'branch', branch: explicit.branch },
          why: 'explicit-branch',
        })
        continue
      }
      const fallback = await defaultBranchOf(path, input.gitExecutable)
      out.push({
        ...base,
        path,
        ...(fallback !== undefined ? { ref: { kind: 'default', branch: fallback } } : {}),
        why: 'default',
        skipped: `참조한 브랜치 \`${explicit.branch}\` 가 없다 — 기본 브랜치를 본다`,
      })
      continue
    }

    // ── 명시 참조가 없다. same-branch 매칭을 시도한다 ──
    if (
      input.headBranch !== undefined &&
      (await branchExists(path, input.headBranch, input.gitExecutable))
    ) {
      const pr = await input.openPrFor?.(spec.repository, input.headBranch)
      out.push({
        ...base,
        path,
        ref:
          pr === undefined
            ? { kind: 'branch', branch: input.headBranch }
            : { kind: 'pr', number: pr, branch: input.headBranch },
        why: 'same-branch',
      })
      continue
    }

    const def = await defaultBranchOf(path, input.gitExecutable)
    out.push({
      ...base,
      path,
      ...(def !== undefined ? { ref: { kind: 'default', branch: def } } : {}),
      why: 'default',
    })
  }

  return out
}

async function branchExists(dir: string, branch: string, gitExecutable = 'git'): Promise<boolean> {
  // 로컬 브랜치와 원격 추적 브랜치를 둘 다 본다. 링크 리포는 그 브랜치를
  // 체크아웃해 두지 않았을 가능성이 높다.
  for (const ref of [`refs/heads/${branch}`, `refs/remotes/origin/${branch}`]) {
    try {
      await exec(gitExecutable, ['rev-parse', '--verify', '--quiet', ref], {
        cwd: dir,
        timeout: 5_000,
      })
      return true
    } catch {
      // 다음 후보로
    }
  }
  return false
}

/**
 * 기본 브랜치.
 *
 * `origin/HEAD` 를 먼저 보고, **없으면 그 리포가 지금 체크아웃한 브랜치**를 쓴다.
 *
 * `origin/HEAD` 는 클론할 때만 생긴다. `git init` 뒤 원격만 붙인 리포나 얕은
 * 체크아웃에는 없다 — 실제로 이 경우에 ref 를 정하지 못해 링크 리포 스캔이
 * **통째로 조용히 빠졌다.** 없는 것을 없다고만 하면 기능이 사라진다.
 */
async function defaultBranchOf(dir: string, gitExecutable = 'git'): Promise<string | undefined> {
  const candidates: Array<readonly string[]> = [
    ['symbolic-ref', 'refs/remotes/origin/HEAD'],
    ['symbolic-ref', '--short', 'HEAD'],
  ]
  for (const args of candidates) {
    try {
      const { stdout } = await exec(gitExecutable, [...args], { cwd: dir, timeout: 5_000 })
      const name = stdout.trim().replace(/^refs\/remotes\/origin\//, '')
      if (name !== '') return name
    } catch {
      // 다음 후보로
    }
  }
  return undefined
}

/**
 * `Review info` 에 넣을 줄.
 *
 * 조사 예시: *reviewed against open PR #123 `feat/orders-v2` instead of the
 * default branch*. **무엇을 보았는지 말하지 않으면 사용자는 링크가 동작했는지
 * 알 수 없다.**
 */
export function renderLinkInfo(resolutions: readonly LinkResolution[]): string {
  if (resolutions.length === 0) return ''
  const lines = ['### 함께 본 리포', '']
  for (const r of resolutions) {
    const label = r.source === 'manual' ? '수동' : '자동 탐지'
    if (r.path === undefined) {
      lines.push(`- \`${r.repository}\` (${label}) — **건너뜀**: ${r.skipped ?? '사유 미상'}`)
      continue
    }
    lines.push(`- \`${r.repository}\` (${label}) — ${describeRef(r)}`)
    if (r.skipped !== undefined) lines.push(`  - ${r.skipped}`)
  }
  lines.push('')
  return lines.join('\n')
}

function describeRef(r: LinkResolution): string {
  if (r.ref === undefined) return '볼 ref 를 정하지 못했다'
  switch (r.ref.kind) {
    case 'pr':
      return `열린 PR #${r.ref.number} \`${r.ref.branch}\` 를 봤다${
        r.why === 'same-branch' ? ' (브랜치 이름이 같아서 자동으로 골랐다)' : ''
      }`
    case 'branch':
      return `브랜치 \`${r.ref.branch}\` 를 봤다${
        r.why === 'same-branch' ? ' (브랜치 이름이 같아서 자동으로 골랐다)' : ''
      }`
    case 'default':
      return `기본 브랜치 \`${r.ref.branch}\` 를 봤다`
  }
}
