import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { CodeRabbitConfig } from '@veriqo/config'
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
  /** 설정에 적힌 리뷰어 (근거 6단계). `configuredReviewersFrom` 이 만든다 */
  configuredReviewers?: readonly string[]
  /**
   * 어떤 섹션을 만들 것인가.
   *
   * **꺼진 섹션은 모으지도 않는다.** 렌더러가 버릴 것을 위해 GitHub 을
   * 조회하면 레이트리밋과 시간을 그냥 쓴다. 주지 않으면 전부 만든다.
   */
  want?: { relatedIssues?: boolean; relatedPrs?: boolean; suggestedReviewers?: boolean }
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
  if (deps.want?.relatedIssues === false) return []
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
  if (deps.want?.relatedPrs === false) return []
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
  if (deps.want?.suggestedReviewers === false) return []
  const evidence: ReviewerEvidence[] = []

  // ① CODEOWNERS
  const rules = await readCodeowners(deps.repoRoot)
  if (rules.length > 0) {
    const owners = new Map<string, Set<string>>()
    for (const f of deps.files) {
      for (const o of ownersFor(f, rules)) {
        // **`@login` 형태만 쓴다.**
        //
        // 팀(`@org/team`)은 제안하지 않는다 — 개인 요청과 경로가 다르고,
        // 여기서 하는 일은 "누구에게 물어볼까"를 말하는 것이다.
        //
        // 이메일(`dev@example.com`)은 **로그인이 아니다.** 예전에는 `/` 만
        // 걸러서 이메일이 그대로 통과했고, 워크스루에 `@dev@example.com` 같은
        // 없는 핸들이 찍혔다. CODEOWNERS 는 이메일을 허용하지만 GitHub 이
        // 그것을 계정에 매핑해 주지 않으므로 우리는 추측하지 않는다.
        if (!o.startsWith('@') || o.includes('/')) continue
        const login = o.slice(1)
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

/**
 * 설정에 적힌 리뷰어 (`reviews.suggested_reviewers_instructions`).
 *
 * **조건이 붙은 항목은 쓰지 않는다.** `instructions` 는 "어떤 PR 일 때
 * 배정하나"인데(예: "Windows 레지스트리 변경이 있을 때") 우리는 그 조건을
 * 판정하지 않는다. 조건을 무시하고 제안하면 그 사람이 모든 PR 에 붙는다 —
 * 조용히 틀리는 쪽보다 조용히 빠지는 쪽이 낫다.
 *
 * 팀(`type: 'group'`)도 제외한다. CODEOWNERS 팀을 빼는 것과 같은 이유다.
 */
export function configuredReviewersFrom(config: CodeRabbitConfig): string[] {
  const out: string[] = []
  for (const entry of config.reviews?.suggested_reviewers_instructions ?? []) {
    if ((entry.instructions ?? '').trim() !== '') continue
    for (const r of entry.reviewers ?? []) {
      if (r.type === 'group') continue
      const handle = (r.handle ?? '').replace(/^@/, '').trim()
      if (handle !== '') out.push(handle)
    }
  }
  return [...new Set(out)]
}
