import type { FileDiff } from '../diff/parse.js'
import type { Finding } from '../finding.js'

/**
 * SCM 어댑터 인터페이스 (ADR-0013).
 *
 * **v1 은 GitHub 만 구현한다.** 인터페이스를 먼저 세워 교체 지점을 한 군데로
 * 묶되, 4종 동시 지원은 v1 에서 잘못된 투자다 — Veriqo 는 아직 GitHub 에서도
 * 증명하지 못했다.
 */

export type PrRef = {
  owner: string
  repo: string
  number: number
}

export function prSlug(pr: PrRef): string {
  return `${pr.owner}/${pr.repo}#${pr.number}`
}

export type PrMeta = {
  number: number
  title: string
  body: string
  /** 최신 커밋 SHA. 상태 체크를 여기에 붙인다 */
  headSha: string
  /**
   * head 커밋 시각 (epoch 초). **사용자가 겪는 지연의 기준점**이다.
   *
   * 모르면 비운다 — 지어낸 기준으로 재면 지연이 0 으로 보인다.
   */
  headPushedAt?: number
  /** `OPEN`·`MERGED`·`CLOSED`. 모르면 비운다 — 추측으로 리뷰를 건너뛰지 않는다 */
  state?: string
  baseRef: string
  /**
   * head **브랜치 이름**. 링크 리포의 same-branch 매칭이 쓴다.
   *
   * `headSha` 와 따로 두는 이유: 같은 이름의 브랜치를 다른 리포에서 찾는
   * 기능이라 SHA 로는 할 수 없다.
   */
  headRef?: string
  /**
   * 작성자 로그인. **리뷰어 제안이 자기 자신을 내지 않게 하려면 필요하다.**
   *
   * 없을 수 있다 — 삭제된 계정이면 GitHub 이 주지 않는다. 그때는 작성자를
   * 제외하지 못하므로, 없으면 없다고 두고 추측하지 않는다.
   */
  author?: string
  /** 링크된 이슈. intent-gap 차원이 쓴다 (ADR-0004) */
  linkedIssues: Array<{ ref: string; title: string; body: string }>
}

/**
 * 이미 달려 있는 코멘트. 중복 억제(ADR-0009)와 **명령 감지**(ADR-0016)가 쓴다.
 *
 * 명령 감지에 필요한 것이 세 가지 더 있다:
 * - `author` — **우리 코멘트에 우리가 반응하면 무한 루프가 된다**
 * - `createdAt` — 폴링이 이미 본 것을 다시 읽지 않게 한다
 * - `inReplyToId` — 스레드 답글인지 최상위인지가 명령의 의미를 바꾼다
 *   (`autofix` 는 답글이면 그 스레드만, 최상위면 전체)
 */
export type ExistingComment = {
  /** REST id */
  id: number
  /** GraphQL node id. 스레드 resolve 에 필요하다 */
  nodeId?: string
  /** 작성자 로그인. 우리 코멘트를 걸러내는 데 쓴다 */
  author?: string
  /** 봇이 쓴 것인가. 로그인 이름 추측보다 정확하다 */
  authorIsBot?: boolean
  /** ISO 시각. 폴링이 이미 본 것을 건너뛴다 */
  createdAt?: string
  /** 인라인 코멘트가 답글이면 부모의 REST id */
  inReplyToId?: number
  /** 인라인 코멘트만 가진다 */
  path?: string
  line?: number
  body: string
  kind: 'review' | 'issue'
}

/**
 * 상태 체크 3상태 (ADR-0013, Bugbot 시맨틱).
 *
 * `failure` 는 **설정으로 켜야** 나온다 — 기본은 발견이 있어도 `neutral` 이다.
 * 리뷰 도구가 기본으로 머지를 막으면 사람들이 도구를 끈다.
 */
export type CheckState = {
  /**
   * `pending` 은 **리뷰가 도는 중**이라는 뜻이다.
   *
   * 없을 때는 리뷰가 13~26분 도는 동안 커밋에 아무 체크도 없었고, 그 사이
   * 누가 머지해도 막을 것도 알릴 것도 없었다. GitHub 은 "보고되지 않은 필수
   * 체크"를 대기로 취급하므로, **시작할 때 달아 둬야** 게이트가 성립한다.
   */
  state: 'pending' | 'success' | 'neutral' | 'failure'
  /** 체크 목록에 보이는 한 줄 */
  description: string
  /** 상세로 연결할 URL. 대시보드가 있으면 그쪽 */
  targetUrl?: string
}

export type PostResult = {
  /** 새로 만든 인라인 코멘트 수 */
  created: number
  /** 이미 있어서 건너뛴 수 */
  skipped: number
  /** suggestion 을 붙이지 못한 수와 사유 */
  suggestionsSkipped: Array<{ findingId: string; reason: string }>
  /**
   * diff 밖이라 인라인으로 달지 못한 것.
   *
   * **버리지 않고 보고한다.** 배치 리뷰는 하나가 틀리면 전부 실패하므로
   * 보내기 전에 걸러야 하는데, 걸렀다는 사실을 숨기면 지적이 조용히 사라진다.
   */
  anchorSkipped: Array<{ findingId: string; reason: string }>
}

export interface ScmAdapter {
  readonly id: 'github' | 'gitlab' | 'bitbucket' | 'azure-devops'
  fetchPrMeta(pr: PrRef): Promise<PrMeta>
  fetchExistingComments(pr: PrRef): Promise<ExistingComment[]>
  /** PR 상단 **단일 코멘트를 갱신**한다. 새로 달지 않는다 */
  upsertWalkthrough(pr: PrRef, reviewKey: string, body: string): Promise<void>
  /**
   * PR 설명을 갱신한다. 요약을 설명에 쓰기 위한 것이다 (research/02 §1-1).
   * 우리 구간만 교체하는 것은 호출자가 `applySummary` 로 한다.
   */
  updatePrBody(pr: PrRef, body: string): Promise<void>
  /** 제목 자동생성. 플레이스홀더일 때만 부른다 */
  updatePrTitle?(pr: PrRef, title: string): Promise<void>
  /**
   * 인라인 코멘트를 단다.
   *
   * `files` 를 주면 **앵커를 미리 검증한다.** 주지 않으면 검증 없이 보내고,
   * 범위가 diff 밖이면 배치 전체가 422 로 실패한다.
   */
  postInlineComments(
    pr: PrRef,
    findings: readonly Finding[],
    files?: readonly FileDiff[],
  ): Promise<PostResult>
  setStatusCheck(pr: PrRef, sha: string, check: CheckState): Promise<void>
  resolveThread?(nodeId: string): Promise<void>
  /** PR 대화에 코멘트를 단다. 명령 응답이 쓴다 (ADR-0016) */
  postComment?(pr: PrRef, body: string): Promise<void>
  /**
   * 리뷰 스레드에 답글을 단다.
   *
   * 명령이 스레드 안에서 왔으면 **그 스레드에 답해야** 한다. PR 대화에 답하면
   * 어느 지적에 대한 답인지 알 수 없다.
   */
  replyToReviewComment?(pr: PrRef, inReplyToId: number, body: string): Promise<void>
  /** 열린 리뷰 스레드를 전부 resolve 한다. 처리한 수를 돌려준다 */
  resolveAllThreads?(pr: PrRef): Promise<number>
  /** PR 을 승인한다 */
  approvePr?(pr: PrRef, body?: string): Promise<void>
  /** 해결되지 않은 리뷰 스레드 수. 승인 요건이다 (ADR-0017) */
  countUnresolvedThreads?(pr: PrRef): Promise<number>
  /** 변경 요청을 제출한다. 본문은 필수다 — 이유 없는 요청은 고칠 수 없다 */
  requestChanges?(pr: PrRef, body: string): Promise<void>
  /** head 커밋의 실패한 체크. `fix-ci` 가 읽는다 (ADR-0018) */
  fetchFailingChecks?(pr: PrRef): Promise<FailingCheck[]>
  /** 열린 이슈. Issue Enrichment 가 읽는다 (ADR-0019) */
  listIssues?(owner: string, repo: string, limit?: number): Promise<IssueSummary[]>
  /** 이슈에 코멘트를 단다 */
  commentOnIssue?(owner: string, repo: string, number: number, body: string): Promise<void>
  /** 이슈 코멘트를 고친다. enrichment 갱신이 쓴다 */
  updateIssueComment?(owner: string, repo: string, commentId: number, body: string): Promise<void>
  /** 이슈에 달린 코멘트. 우리 enrichment 를 찾는다 */
  issueComments?(owner: string, repo: string, number: number): Promise<ExistingComment[]>
}

/**
 * 이슈 요약 (ADR-0019).
 *
 * **본문을 함께 가져온다.** 유사도는 제목만으로는 부족하다 — 제목이 다르고
 * 본문이 같은 중복이 흔하다.
 */
export type IssueSummary = {
  number: number
  title: string
  body: string
  url: string
  state: 'open' | 'closed'
  labels: string[]
  author?: string
  updatedAt?: string
}

/**
 * 실패한 CI 체크 하나.
 *
 * **이름만으로 추측하지 않는다** (ADR-0018). 로그가 있어야 무엇이 왜 실패했는지
 * 알 수 있고, 없으면 그 사실을 `log` 에 그대로 적어 모델이 추측하지 않게 한다.
 */
export type FailingCheck = {
  name: string
  /** `failure`·`timed_out`·`cancelled` 등 */
  conclusion: string
  /** 실행 로그. 못 읽었으면 왜 못 읽었는지가 들어 있다 */
  log: string
  /** 잡 URL. 사용자가 직접 볼 수 있게 보고에 넣는다 */
  url?: string
  /** 우리 자신의 체크인가. `veriqo/review` 를 고치라고 시키면 안 된다 */
  own: boolean
}
