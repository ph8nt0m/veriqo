import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { git } from '../git/run.js'
import { CODEOWNERS_PATHS, ownersFor, parseCodeowners } from './codeowners.js'
import {
  type IssueCandidate,
  isBot,
  MAX_RELATED_ISSUES,
  MAX_RELATED_PRS,
  type RelatedItem,
  type ReviewerEvidence,
  relatedIssues,
  relatedPrs,
  type SuggestedReviewer,
  suggestReviewers,
} from './suggest.js'

/**
 * 워크스루 생성에 필요한 **사실**을 모은다.
 *
 * 판단은 `suggest.ts` 가 하고 여기는 재료만 모은다. 나눠 둔 이유는 판단을
 * 네트워크 없이 테스트하기 위해서다 — 섞으면 리뷰어 랭킹 하나 고칠 때마다
 * GitHub 을 부르게 된다.
 *
 * **못 모은 것을 빈 값으로 넘기지 않는다.** 실패한 조회는 그 근거만 빠지고,
 * 다른 근거로 후보가 될 수 있다.
 */

/** 커밋 이력을 볼 파일 수. 전부 보면 큰 PR 에서 호출이 폭발한다 */
const MAX_FILES_FOR_HISTORY = 5
/** 파일당 볼 커밋 수 */
const MAX_COMMITS_PER_FILE = 30
/** 이보다 오래된 커밋은 근거로 세지 않는다 — "오래된 커밋 하나로는 후보가 되지 않는다" */
const RECENT_DAYS = 180

export type GatherDeps = {
  repoRoot: string
  owner: string
  repo: string
  prNumber: number
  prAuthor?: string
  prTitle: string
  prBody: string
  /** 변경 파일 (리포 루트 기준) */
  files: readonly string[]
  /** 이미 링크된 이슈 참조 (`#12`) */
  linkedIssues?: readonly string[]
  selfLogin?: string
  /** 설정에 적힌 리뷰어 (근거 6단계) */
  configuredReviewers?: readonly string[]
  /** 열린 이슈 목록. 주지 않으면 관련 이슈를 내지 않는다 */
  listIssues?: (owner: string, repo: string, limit?: number) => Promise<IssueCandidate[]>
  /** 이 경로를 바꾼 커밋의 **GitHub 로그인**. git author 이름은 로그인이 아니다 */
  commitAuthors?: (
    owner: string,
    repo: string,
    path: string,
  ) => Promise<Array<{ login: string; at: string }>>
  /** 이미 요청된·리뷰 중인 사람 */
  currentReviewers?: (owner: string, repo: string, number: number) => Promise<string[]>
  onLog?: (line: string) => void
}

export type Suggestions = {
  relatedIssues?: RelatedItem[]
  relatedPrs?: RelatedItem[]
  suggestedReviewers?: SuggestedReviewer[]
}

export async function gatherSuggestions(deps: GatherDeps): Promise<Suggestions> {
  const [issues, prs, reviewers] = await Promise.all([
    gatherIssues(deps),
    gatherPrs(deps),
    gatherReviewers(deps),
  ])
  return {
    ...(issues.length > 0 ? { relatedIssues: issues } : {}),
    ...(prs.length > 0 ? { relatedPrs: prs } : {}),
    ...(reviewers.length > 0 ? { suggestedReviewers: reviewers } : {}),
  }
}

async function gatherIssues(deps: GatherDeps): Promise<RelatedItem[]> {
  if (deps.listIssues === undefined) return []
  try {
    const issues = await deps.listIssues(deps.owner, deps.repo, 100)
    return relatedIssues({
      prTitle: deps.prTitle,
      prBody: deps.prBody,
      files: deps.files,
      issues,
      ...(deps.linkedIssues !== undefined ? { alreadyLinked: deps.linkedIssues } : {}),
      limit: MAX_RELATED_ISSUES,
    })
  } catch (e) {
    deps.onLog?.(`관련 이슈를 찾지 못했다: ${msg(e)}`)
    return []
  }
}

async function gatherPrs(deps: GatherDeps): Promise<RelatedItem[]> {
  const files = [...deps.files].slice(0, MAX_FILES_FOR_HISTORY)
  if (files.length === 0) return []
  try {
    // `%s` 만 본다. squash 머지가 `(#123)` 을 제목에 남기는 관례를 쓴다.
    const out = await git(['log', `-n${MAX_COMMITS_PER_FILE * 2}`, '--format=%s', '--', ...files], {
      cwd: deps.repoRoot,
    })
    return relatedPrs({
      commitSubjects: out.split('\n'),
      currentPr: deps.prNumber,
      limit: MAX_RELATED_PRS,
    })
  } catch (e) {
    deps.onLog?.(`관련 PR 을 찾지 못했다: ${msg(e)}`)
    return []
  }
}

async function gatherReviewers(deps: GatherDeps): Promise<SuggestedReviewer[]> {
  const evidence: ReviewerEvidence[] = []

  // ① CODEOWNERS
  const rules = await readCodeowners(deps.repoRoot)
  if (rules.length > 0) {
    const owners = new Map<string, Set<string>>()
    for (const f of deps.files) {
      for (const o of ownersFor(f, rules)) {
        // **팀은 제안하지 않는다.** `@org/team` 을 리뷰어로 넘기면 개인 요청과
        // 경로가 다르고, 여기서 하는 일은 "누구에게 물어볼까"를 말하는 것이다.
        if (o.includes('/')) continue
        const login = o.replace(/^@/, '')
        const set = owners.get(login) ?? new Set()
        set.add(f)
        owners.set(login, set)
      }
    }
    for (const [login, paths] of owners) {
      evidence.push({
        login,
        basis: 'code-owner',
        weight: paths.size,
        detail: `CODEOWNERS 가 ${paths.size}개 경로의 소유자로 지정했다`,
      })
    }
  }

  // ② 이미 요청됐거나 리뷰 중인 사람
  if (deps.currentReviewers !== undefined) {
    try {
      for (const login of await deps.currentReviewers(deps.owner, deps.repo, deps.prNumber)) {
        evidence.push({ login, basis: 'requested', weight: 1 })
      }
    } catch (e) {
      deps.onLog?.(`현재 리뷰어를 읽지 못했다: ${msg(e)}`)
    }
  }

  // ③ 같은 코드의 최근 기여자
  if (deps.commitAuthors !== undefined) {
    const cutoff = Date.now() - RECENT_DAYS * 86_400_000
    const counts = new Map<string, number>()
    for (const f of [...deps.files].slice(0, MAX_FILES_FOR_HISTORY)) {
      try {
        for (const c of await deps.commitAuthors(deps.owner, deps.repo, f)) {
          // **로그인이 없으면 세지 않는다.** git author 이름을 GitHub 로그인으로
          // 넘기면 존재하지 않는 사람에게 리뷰를 요청하게 된다.
          if (c.login === '' || isBot(c.login)) continue
          const at = Date.parse(c.at)
          if (Number.isFinite(at) && at < cutoff) continue
          counts.set(c.login, (counts.get(c.login) ?? 0) + 1)
        }
      } catch (e) {
        deps.onLog?.(`${f} 의 기여자를 읽지 못했다: ${msg(e)}`)
      }
    }
    for (const [login, n] of counts) {
      evidence.push({
        login,
        basis: 'recent-contributor',
        weight: n,
        detail: `최근 ${RECENT_DAYS}일 안에 이 코드를 ${n}번 바꿨다`,
      })
    }
  }

  // ⑥ 설정에 적힌 리뷰어
  for (const login of deps.configuredReviewers ?? []) {
    evidence.push({ login: login.replace(/^@/, ''), basis: 'configured', weight: 1 })
  }

  // ④·⑤(이 리포를 리뷰한 사람 / 이 작성자를 리뷰한 사람)는 모으지 않았다.
  // 리포의 과거 PR 리뷰를 전부 훑어야 하는데 호출 수가 PR 수에 비례해서
  // 폴링마다 레이트리밋을 크게 쓴다. **없는 근거를 있는 척하지 않는다** —
  // 근거 6단계 중 4개만 쓴다고 이 주석이 말한다.

  return suggestReviewers({
    evidence,
    ...(deps.prAuthor !== undefined ? { prAuthor: deps.prAuthor } : {}),
    ...(deps.selfLogin !== undefined ? { selfLogin: deps.selfLogin } : {}),
  })
}

async function readCodeowners(repoRoot: string) {
  for (const p of CODEOWNERS_PATHS) {
    try {
      return parseCodeowners(await readFile(join(repoRoot, p), 'utf8'))
    } catch {
      // 다음 후보로
    }
  }
  return []
}

function msg(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}
