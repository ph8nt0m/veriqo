import { buildIndex, similaritySearch, tokenize } from '@veriqo/store'

/**
 * 워크스루의 **생성** 쪽 (ADR-0007 · research/04 §triage/actions).
 *
 * 관련 이슈 · 관련 PR · 제안 리뷰어는 렌더러(`walkthrough.ts`)가 오래전부터
 * 자리를 잡아 뒀지만 **채우는 쪽이 없어서 늘 비어 있었다.** 여기가 그 일이다.
 *
 * 셋 다 **모델에게 묻지 않는다.** git 히스토리·이슈 목록·CODEOWNERS 는 사실이고,
 * 사실을 모델에게 물으면 그럴듯한 거짓을 받는다. 리뷰어 이름을 지어내는 것은
 * 특히 나쁘다 — 존재하지 않는 동료에게 리뷰를 요청하게 된다.
 *
 * 대신 **왜 골랐는지 근거를 같이 낸다.** 근거를 못 대면 후보에서 뺀다.
 */

// ────────────────────────────────────────────────────────────────────
// 관련 이슈
// ────────────────────────────────────────────────────────────────────

export type IssueCandidate = { number: number; title: string; body: string }

export type RelatedItem = { ref: string; title: string; why: string }

/** 관련 이슈 최대 개수. 넘으면 워크스루가 이슈 목록이 된다 */
export const MAX_RELATED_ISSUES = 5

/**
 * 관련이라고 말하려면 **겹치는 어휘가 이만큼은 있어야 한다.**
 *
 * 실측에서 나온 값이다. `PR 메타데이터 검사 사본 동기화` 라는 PR 이
 * `거버넌스 예외 사용: PR #65` 이슈를 관련으로 올렸는데, 겹친 토큰은
 * **`pr` 하나뿐**이었다. 리포의 열린 이슈가 2개라 IDF 가 흔한 말을 누르지
 * 못한 것이다 — BM25 점수만 보면 1등이지만 아무 뜻이 없다.
 *
 * 절대 점수 임계를 쓰지 않는 이유는 ADR-0019 에 적힌 대로다: BM25 점수는
 * 코퍼스마다 범위가 달라서 고정값이 어떤 리포에서는 전부 통과, 다른
 * 리포에서는 전부 탈락이 된다. **겹친 어휘 수는 코퍼스와 무관하다.**
 *
 * 단, 세는 어휘에서 **절반 넘는 이슈에 나오는 말은 뺀다.** 그러지 않으면
 * 자동 생성 템플릿 이슈가 모든 PR 과 수십 개씩 겹친다 — 같은 실측에서
 * 감사 이슈가 무관한 PR 과 34개 겹쳤고 전부 템플릿 문구였다.
 */
export const MIN_SHARED_TERMS = 2

/**
 * 이슈가 이만큼은 있어야 관련 이슈를 낸다.
 *
 * **표본이 적으면 어휘 통계가 문법을 못 걸러낸다.** 실측에서 열린 이슈가
 * 2개인 리포를 보니, 무관한 PR 과 겹친 17개 어휘가 전부 조사·어미였다:
 * `를`·`한다`·`했다`·`으로`·`에`. 한국어는 이런 말이 모든 문장에 나오는데,
 * 문서가 2개뿐이면 df 가 그것을 흔한 말로 식별하지 못한다.
 *
 * 그래서 `missed.ts` 의 `MIN_SAMPLE` 과 같은 규율을 쓴다 — **표본이 적으면
 * 숫자를 내지 않는다.** 이슈가 2개인 리포에서는 사용자가 어차피 전부 보고
 * 있으므로 잃는 것도 없다.
 */
export const MIN_ISSUE_CORPUS = 10

/**
 * 어휘가 겹치는 이슈를 찾는다.
 *
 * **이것은 어휘 유사도이지 의미 유사도가 아니다** (ADR-0019 와 같은 한계).
 * `why` 에 그렇게 적는다 — "관련 있다"고 쓰면 사용자가 우리가 이해했다고
 * 믿는다. `결제 버그` 이슈와 `payment 리팩터` PR 은 어휘가 안 겹쳐 못 찾는다.
 *
 * **이미 링크된 이슈는 뺀다.** PR 본문이 `Closes #12` 로 이미 말했는데
 * 워크스루가 "관련 이슈: #12" 라고 또 적으면 정보가 아니라 소음이다.
 */
export function relatedIssues(input: {
  prTitle: string
  prBody: string
  /** 변경 파일 경로. 경로 어휘가 이슈 본문과 겹치는 일이 흔하다 */
  files: readonly string[]
  issues: readonly IssueCandidate[]
  /** 이미 링크된 이슈 참조 (`#12`) */
  alreadyLinked?: readonly string[]
  limit?: number
}): RelatedItem[] {
  const linked = new Set((input.alreadyLinked ?? []).map((r) => r.replace(/^#/, '')))
  const pool = input.issues.filter((i) => !linked.has(String(i.number)))
  // **표본이 적으면 아무것도 내지 않는다.** 아래의 df 기반 거르기가 성립하려면
  // 문서가 어느 정도 있어야 한다 — 없으면 조사·어미가 신호로 둔갑한다.
  if (pool.length < MIN_ISSUE_CORPUS) return []

  const index = buildIndex(
    pool.map((i) => ({ id: String(i.number), text: `${i.title}\n${i.body}` })),
  )
  const query = [input.prTitle, input.prBody, ...input.files].join('\n')
  // 상한보다 넉넉히 받아 온다 — 아래에서 어휘 겹침으로 다시 거르기 때문이다.
  const limit = input.limit ?? MAX_RELATED_ISSUES
  const hits = similaritySearch(index, query, limit * 4)

  const queryTerms = new Set(tokenize(query))
  const byNumber = new Map(pool.map((i) => [String(i.number), i]))
  // **절반 넘는 이슈에 나오는 말은 세지 않는다.** 이 리포의 이슈 대부분이
  // 자동 생성 템플릿이면 `거버넌스`·`머지`·`브랜치` 가 전부에 들어 있고,
  // 그러면 어떤 PR 을 가져와도 겹치는 어휘가 수십 개가 된다. 실측에서
  // 무관한 PR 이 감사 이슈와 34개 겹쳤다 — 전부 템플릿 문구였다.
  const ubiquityCutoff = pool.length / 2

  return hits
    .map((h) => {
      const issue = byNumber.get(h.id)
      if (issue === undefined) return undefined
      const shared = new Set(
        tokenize(`${issue.title}\n${issue.body}`).filter(
          (t) => queryTerms.has(t) && (index.df.get(t) ?? 0) <= ubiquityCutoff,
        ),
      )
      // **한 단어만 겹친 것은 관련이 아니다.** 순위는 있어도 뜻이 없다.
      if (shared.size < MIN_SHARED_TERMS) return undefined
      return {
        ref: `#${issue.number}`,
        title: issue.title,
        // **점수를 쓰지 않는다.** BM25 점수는 코퍼스마다 범위가 달라서
        // "0.8 이면 비슷하다" 같은 절대 해석이 성립하지 않는다 (ADR-0019).
        // 대신 겹친 어휘 수를 말한다 — 이것은 코퍼스와 무관하게 읽힌다.
        why: `제목·본문에서 어휘 ${shared.size}개가 겹친다 (의미가 아니라 단어 기준이다)`,
      }
    })
    .filter((x): x is RelatedItem => x !== undefined)
    .slice(0, limit)
}

// ────────────────────────────────────────────────────────────────────
// 관련 PR
// ────────────────────────────────────────────────────────────────────

export const MAX_RELATED_PRS = 5

/**
 * 같은 파일을 바꿨던 PR.
 *
 * `git log --format=%s -- <변경파일>` 의 제목에서 `(#123)` 을 읽는다. squash
 * 머지가 PR 번호를 제목에 남기는 관례를 쓴다 — **오프라인이고 결정론적이다.**
 *
 * 못 찾는 경우: merge 커밋 방식으로 머지하는 리포, PR 번호를 제목에 안 붙이는
 * 리포. 그때는 빈 목록이고, **"관련 PR 이 없다"가 아니라 "이 방법으로는 못
 * 찾았다"** 이므로 억지로 채우지 않는다.
 */
export function relatedPrs(input: {
  /** `git log --format=%s -- <files>` 출력 줄들. 최신순 */
  commitSubjects: readonly string[]
  /** 지금 PR. 자기 자신을 관련 PR 로 내면 안 된다 */
  currentPr?: number
  limit?: number
}): RelatedItem[] {
  const seen = new Map<number, string>()
  for (const subject of input.commitSubjects) {
    // `제목 (#123)` — 끝에 붙는 형태만 본다. 본문 중간의 `#123` 은 참조이지
    // 그 커밋이 그 PR 이라는 뜻이 아니다.
    const m = /^(.*?)\s*\(#(\d+)\)\s*$/.exec(subject.trim())
    const title = m?.[1]
    const num = m?.[2]
    if (title === undefined || num === undefined) continue
    const n = Number.parseInt(num, 10)
    if (!Number.isFinite(n) || n <= 0) continue
    if (n === input.currentPr) continue
    // 최신순이므로 **처음 본 것을 남긴다.**
    if (!seen.has(n)) seen.set(n, title)
  }

  return [...seen.entries()].slice(0, input.limit ?? MAX_RELATED_PRS).map(([n, title]) => ({
    ref: `#${n}`,
    title,
    why: '이 PR 이 바꾸는 파일을 이전에 바꿨다',
  }))
}

// ────────────────────────────────────────────────────────────────────
// 제안 리뷰어
// ────────────────────────────────────────────────────────────────────

/**
 * 근거 6단계 (research/04 §triage/actions, 강한 것 우선).
 *
 * 순서가 곧 우선순위다. 같은 사람이 여러 근거를 가지면 **가장 강한 것**으로
 * 제시하되 나머지도 세어 확신을 올린다.
 */
export const REVIEWER_BASES = [
  'code-owner',
  'requested',
  'recent-contributor',
  'repo-reviewer',
  'author-reviewer',
  'configured',
] as const
export type ReviewerBasis = (typeof REVIEWER_BASES)[number]

const BASIS_LABEL: Record<ReviewerBasis, string> = {
  'code-owner': 'CODEOWNERS 가 이 경로의 소유자로 지정했다',
  requested: '이미 리뷰 요청을 받았거나 리뷰 중이다',
  'recent-contributor': '같은 코드를 최근에 바꿨다',
  'repo-reviewer': '이 리포를 이전에 리뷰했다',
  'author-reviewer': '이 작성자의 변경을 이전에 리뷰했다',
  configured: '설정에 리뷰어로 적혀 있다',
}

export type ReviewerEvidence = {
  login: string
  basis: ReviewerBasis
  /**
   * 근거의 세기. 커밋 수·리뷰 수 같은 횟수다.
   *
   * **1회짜리는 후보가 되지 않는다** — "오래된 커밋 하나로는 후보가 되지
   * 않는다"(조사). 예외는 `code-owner`·`requested`·`configured` 로, 이들은
   * 횟수가 아니라 선언이므로 1회로 충분하다.
   */
  weight: number
  /** 사람이 읽을 부연. 없으면 기본 문구를 쓴다 */
  detail?: string
}

/** 횟수 근거가 후보가 되려면 필요한 최소 반복 */
export const MIN_CONTRIBUTION_EVIDENCE = 2

/** 선언적 근거 — 횟수를 요구하지 않는다 */
const DECLARATIVE: ReadonlySet<ReviewerBasis> = new Set(['code-owner', 'requested', 'configured'])

export const MAX_REVIEWERS = 3

export type SuggestedReviewer = { login: string; reason: string }

/**
 * 리뷰어를 제안한다.
 *
 * 제외 규칙은 조사 문구 그대로다:
 * - **봇은 절대 제안되지 않는다**
 * - **나 자신도 제안되지 않는다** (여기서 "나"는 PR 작성자다)
 * - 증거가 충분해야 카운트된다
 *
 * 우리 봇 계정도 뺀다. 우리가 우리에게 리뷰를 요청하는 일은 없어야 한다.
 */
export function suggestReviewers(input: {
  evidence: readonly ReviewerEvidence[]
  prAuthor?: string
  /** 우리 봇 계정 */
  selfLogin?: string
  limit?: number
}): SuggestedReviewer[] {
  const excluded = new Set(
    [input.prAuthor, input.selfLogin].filter((x): x is string => x !== undefined).map(lower),
  )

  const byLogin = new Map<string, ReviewerEvidence[]>()
  for (const e of input.evidence) {
    if (e.login === '') continue
    if (isBot(e.login)) continue
    if (excluded.has(lower(e.login))) continue
    // 증거가 약하면 **그 근거를 버린다.** 사람을 버리는 것이 아니다 —
    // 다른 강한 근거가 있으면 그것으로 후보가 된다.
    if (!DECLARATIVE.has(e.basis) && e.weight < MIN_CONTRIBUTION_EVIDENCE) continue
    const list = byLogin.get(e.login) ?? []
    list.push(e)
    byLogin.set(e.login, list)
  }

  const ranked = [...byLogin.entries()]
    .map(([login, list]) => {
      const sorted = [...list].sort((a, b) => rank(a.basis) - rank(b.basis) || b.weight - a.weight)
      const top = sorted[0]
      if (top === undefined) return undefined
      return { login, top, count: sorted.length, all: sorted }
    })
    .filter((x): x is NonNullable<typeof x> => x !== undefined)
    // 근거가 강한 순 → 근거 종류가 많은 순 → 세기 순 → 이름순(결정론)
    .sort(
      (a, b) =>
        rank(a.top.basis) - rank(b.top.basis) ||
        b.count - a.count ||
        b.top.weight - a.top.weight ||
        (a.login < b.login ? -1 : 1),
    )

  return ranked.slice(0, input.limit ?? MAX_REVIEWERS).map((r) => ({
    login: r.login,
    reason: reasonOf(r.top, r.all),
  }))
}

function reasonOf(top: ReviewerEvidence, all: readonly ReviewerEvidence[]): string {
  const main = top.detail ?? BASIS_LABEL[top.basis]
  if (all.length <= 1) return main
  // 근거가 여럿이면 그 사실을 말한다 — 확신의 근거가 된다.
  return `${main} (근거 ${all.length}가지)`
}

function rank(b: ReviewerBasis): number {
  const at = REVIEWER_BASES.indexOf(b)
  return at < 0 ? REVIEWER_BASES.length : at
}

function lower(s: string): string {
  return s.toLowerCase()
}

/**
 * 봇인가.
 *
 * GitHub 은 `[bot]` 접미사를 붙인다. `type: 'Bot'` 이 더 정확하지만 우리가
 * 모으는 근거 중에는 git 커밋 작성자처럼 타입이 없는 것이 있다.
 */
export function isBot(login: string): boolean {
  const l = login.toLowerCase()
  return l.endsWith('[bot]') || l.endsWith('-bot') || l === 'github-actions'
}
