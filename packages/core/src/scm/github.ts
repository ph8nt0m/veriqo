import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { CONFIG_FILENAMES } from '@veriqo/config'
import type { FileDiff } from '../diff/parse.js'
import type { Finding } from '../finding.js'
import type { PrSnapshot } from '../watch/gating.js'
import { buildAnchorIndex, resolveAnchor } from './anchor.js'
import { maskCredentials } from './app-auth.js'
import { parseQueueRef, QUEUE_PREFIX, type QueuedGroup } from './merge-queue.js'
import { buildSuggestion } from './patch.js'
import { FINDING_MARKER, readMarker, renderInlineComment, WALKTHROUGH_MARKER } from './render.js'
import type {
  CheckState,
  ExistingComment,
  FailingCheck,
  IssueSummary,
  PostResult,
  PrMeta,
  PrRef,
  ScmAdapter,
} from './types.js'

const exec = promisify(execFile)

/**
 * GitHub 어댑터 — `gh` CLI 경유 (ADR-0013).
 *
 * **토큰을 읽거나 저장하지 않는다.** 사용자가 이미 `gh auth login` 한 상태를
 * 쓴다. ADR-0001 의 `claude` 취급과 같은 원칙이다: 자격증명은 사용자 것이고
 * Veriqo 를 통과하지 않는다.
 *
 * `dryRun` 이면 **어떤 쓰기도 하지 않는다.** CI 도입 평가에 필수이고,
 * 잘못 붙는 코멘트는 되돌리기 번거롭다.
 */

export type GithubOptions = {
  /** 리포 루트. `git apply --check` 에 쓴다 */
  repoRoot: string
  /** 쓰기를 전부 막는다. 무엇을 보낼지 로그로만 낸다 */
  dryRun?: boolean
  /** `enable_prompt_for_ai_agents`. 기본 true */
  promptForAiAgents?: boolean
  /** `gh` 대신 쓸 실행 파일. 테스트에서 가짜로 바꾼다 */
  executable?: string
  /**
   * GitHub App 설치 토큰 공급자 (ADR-0013 개정).
   *
   * 주면 **쓰기가 App 명의로** 올라간다. 안 주면 예전처럼 사용자의 `gh`
   * 로그인으로 올라간다 — 조용히 바뀌지 않는다.
   *
   * `gh` 를 그대로 쓰고 `GH_TOKEN` 만 환경으로 넘긴다. 호출을 전부 다시 쓰지
   * 않아도 되고, `gh` 가 인자 조립·레이트리밋·재시도를 계속 맡는다.
   */
  appToken?: () => Promise<string>
  onLog?: (line: string) => void
}

export class GithubError extends Error {
  constructor(
    message: string,
    readonly stderr: string,
  ) {
    super(message)
    this.name = 'GithubError'
  }
}

/** 웹 URL 에서 PR 참조를 뽑는다 */
export function parsePrUrl(url: string): PrRef | undefined {
  const m = /github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/.exec(url)
  const [, owner, repo, num] = m ?? []
  if (owner === undefined || repo === undefined || num === undefined) return undefined
  return { owner, repo, number: Number.parseInt(num, 10) }
}

/**
 * 명의가 바뀌어 버려진 워크스루에 남기는 안내.
 *
 * **마커를 넣지 않는다.** 넣으면 다음 리뷰가 이 코멘트를 다시 워크스루
 * 후보로 집는다.
 */
const STALE_WALKTHROUGH =
  '_이 워크스루는 Veriqo 가 GitHub App 명의로 옮겨 가기 전에 올린 것이다. 최신 내용은 아래의 새 워크스루 코멘트에 있다._'

/** 우리가 다는 상태 체크의 context. 우리 실패를 고치라고 시키면 안 된다 */
export const VERIQO_CHECK_CONTEXT = 'veriqo/review'

/** `gh pr checks` 의 state 중 실패로 보는 것 */
const FAILED_STATES = new Set(['failure', 'error', 'timed_out', 'cancelled', 'action_required'])

/** `gh` 호출을 몇 번까지 부르나 (첫 시도 포함) */
export const GH_RETRIES = 3
/** 재시도 간격의 시작. 3배씩 늘린다 — 1초 · 3초 */
export const GH_RETRY_BASE_MS = 1000

/**
 * 이 실패는 **다시 부르면 될 수도 있나.**
 *
 * 네트워크와 서버 5xx 만 그렇다. 4xx·인증·없는 리소스는 다시 불러도 같은 답이고,
 * 재시도는 지연만 늘린다. `gh` 는 오류를 stderr 문자열로만 주므로 문자열을 본다 —
 * 실측된 문구를 그대로 적어 두고, 모르는 문구는 **재시도하지 않는다** (모르는 것을
 * 일시적이라고 가정하면 영구 실패를 세 번씩 두드린다).
 */
export function isTransient(e: unknown): boolean {
  const text = `${(e as { stderr?: string }).stderr ?? ''} ${(e as { message?: string }).message ?? ''}`
  /**
   * 4xx 는 다시 불러도 같다. 단 429(한도)는 기다리면 풀린다.
   *
   * **`HTTP` 라는 말이 붙은 숫자만 상태 코드로 읽는다.** 맨 숫자를 찾으면 주소의
   * 포트를 상태 코드로 오인한다 — `dial tcp 20.200.245.245:443: i/o timeout` 의
   * `443` 이 그것이고, 그러면 가장 흔한 네트워크 오류가 "영구 실패"로 분류돼
   * 재시도가 통째로 죽는다 (테스트가 이것을 잡았다).
   */
  const status = /HTTP\s*(4\d\d)/.exec(text)?.[1]
  if (status !== undefined && status !== '429') return false
  return [
    'i/o timeout',
    'TLS handshake timeout',
    'fetch failed',
    'EAI_AGAIN',
    'ECONNRESET',
    'ETIMEDOUT',
    'ENOTFOUND',
    'socket hang up',
    'connection reset',
    'server error',
    'Bad gateway',
    'bad gateway',
    'Service Unavailable',
    'rate limit',
    '429',
    '500',
    '502',
    '503',
    '504',
  ].some((m) => text.includes(m))
}

/** 체크 로그 하나에서 남길 글자 수. 실패 여러 개면 프롬프트가 금방 넘친다 */
const CHECK_LOG_BUDGET = 8000

export class GithubAdapter implements ScmAdapter {
  readonly id = 'github' as const

  constructor(private readonly opts: GithubOptions) {}

  private get gh(): string {
    return this.opts.executable ?? 'gh'
  }

  /**
   * `gh` 를 한 번 부른다. **일시적 실패는 다시 부른다.**
   *
   * 실측 (2026-09-23 03시대): GitHub 로 가는 호출이 30분 사이에 7번 죽었다
   * (`i/o timeout` · `TLS handshake timeout` · `fetch failed`). 그중 두 번은
   * **리뷰 전체를 실패로 만들었다** — acme-handbook#277 은 5분을 돌아
   * `description violated` 까지 판정해 놓고 워크스루 코멘트를 올리다 죽어서 그
   * 판정이 통째로 사라졌다 (DB 에 리뷰 행조차 남지 않았다).
   *
   * 큰 PR 은 25분을 돈다. 그 끝에서 코멘트 POST 하나가 실패하면 25분이 사라진다.
   *
   * **네트워크와 5xx 만 다시 부른다.** 4xx 는 다시 불러도 같다 — 권한이 없거나
   * 없는 리소스이고, 재시도는 지연만 늘린다.
   */
  private async run(args: readonly string[]): Promise<string> {
    let last: unknown
    for (let attempt = 1; attempt <= GH_RETRIES; attempt += 1) {
      try {
        return await this.once(args)
      } catch (e) {
        last = e
        if (attempt === GH_RETRIES || !isTransient(e)) break
        const waitMs = GH_RETRY_BASE_MS * 3 ** (attempt - 1)
        this.opts.onLog?.(
          `gh ${args[0] ?? ''} 일시적 실패 — ${waitMs / 1000}초 뒤 다시 부른다 (${attempt}/${GH_RETRIES})`,
        )
        await new Promise((r) => setTimeout(r, waitMs))
      }
    }
    throw last
  }

  private async once(args: readonly string[]): Promise<string> {
    try {
      const token = await this.opts.appToken?.()
      const { stdout } = await exec(this.gh, [...args], {
        maxBuffer: 64 * 1024 * 1024,
        shell: false,
        // **토큰은 환경으로만 넘긴다.** 인자로 넘기면 `ps` 에 보인다.
        ...(token !== undefined ? { env: { ...process.env, GH_TOKEN: token } } : {}),
      })
      return stdout
    } catch (e) {
      const err = e as { stderr?: string; code?: number | string; message?: string }
      if (err.code === 'ENOENT') {
        throw new GithubError(
          [
            `\`${this.gh}\` 를 찾을 수 없다.`,
            'GitHub CLI 를 설치하고 로그인하라: https://cli.github.com',
            'Veriqo 는 토큰을 읽거나 저장하지 않는다 — 이미 인증된 gh 를 호출할 뿐이다.',
          ].join('\n'),
          '',
        )
      }
      // **오류 본문을 그대로 싣지 않는다.** 토큰이 섞여 나가면 로그에 남고,
      // 한 번 샌 토큰은 회수할 수 없다.
      const first = maskCredentials((err.stderr ?? err.message ?? '').split('\n')[0] ?? '')
      throw new GithubError(`gh ${args[0] ?? ''} 실패: ${first}`, maskCredentials(err.stderr ?? ''))
    }
  }

  private async json<T>(args: readonly string[]): Promise<T> {
    const out = await this.run(args)
    try {
      return JSON.parse(out) as T
    } catch {
      throw new GithubError(`gh 출력이 JSON 이 아니다: ${out.slice(0, 200)}`, '')
    }
  }

  /** 쓰기 작업. dryRun 이면 내용만 로그로 낸다 */
  private async write(args: readonly string[], what: string): Promise<void> {
    if (this.opts.dryRun === true) {
      this.opts.onLog?.(`[dry-run] ${what}`)
      return
    }
    await this.run(args)
    this.opts.onLog?.(what)
  }

  async fetchPrMeta(pr: PrRef): Promise<PrMeta> {
    type Raw = {
      number: number
      title: string
      body: string | null
      headRefOid: string
      headRefName: string
      baseRefName: string
      author?: { login?: string } | null
      closingIssuesReferences?: Array<{ number: number; title: string; body: string | null }>
      commits?: Array<{ oid?: string; committedDate?: string }>
      state?: string
    }
    const raw = await this.json<Raw>([
      'pr',
      'view',
      String(pr.number),
      '--repo',
      `${pr.owner}/${pr.repo}`,
      '--json',
      // `commits` 는 head 커밋 시각을 위해 받는다 — 같은 호출에 실어 왕복을 늘리지 않는다.
      'number,title,body,headRefOid,headRefName,baseRefName,author,closingIssuesReferences,commits,state',
    ])
    /**
     * head 커밋 시각.
     *
     * **사용자가 겪는 지연은 푸시부터다.** 리뷰 행이 생긴 시각부터 재면 대기와 게이팅이
     * 빠져 실제보다 짧게 보인다 — 실측으로 리뷰 행 기준 9.2분이던 것이 푸시 기준으로는
     * 중앙값 18분, 최대 50분이었다. 그 차이를 상시로 보려면 기준 시각이 필요하다.
     */
    const head = raw.commits?.at(-1)
    const pushedAt =
      head?.oid === raw.headRefOid && typeof head.committedDate === 'string'
        ? Math.floor(Date.parse(head.committedDate) / 1000)
        : undefined
    return {
      number: raw.number,
      title: raw.title,
      body: raw.body ?? '',
      headSha: raw.headRefOid,
      baseRef: raw.baseRefName,
      // 오래된 `gh` 나 가짜 어댑터가 안 줄 수 있다. **없으면 없다고 둔다** —
      // 빈 문자열을 브랜치 이름으로 쓰면 엉뚱한 ref 를 찾게 된다.
      ...(typeof raw.headRefName === 'string' && raw.headRefName !== ''
        ? { headRef: raw.headRefName }
        : {}),
      ...(pushedAt !== undefined && Number.isFinite(pushedAt) ? { headPushedAt: pushedAt } : {}),
      /**
       * 열려 있나. **머지된 PR 을 리뷰하지 않기 위해** 본다.
       *
       * 실측 (2026-09-22): 같은 변경을 네 리포에 푸시하고 40분 뒤 머지한 PR 들에 리뷰가
       * 뒤늦게 붙어, 세션을 쓰고 "변경된 파일이 없다"로 끝났다 (base 에 이미 들어갔으므로).
       */
      ...(typeof raw.state === 'string' ? { state: raw.state.toUpperCase() } : {}),
      ...(typeof raw.author?.login === 'string' && raw.author.login !== ''
        ? { author: raw.author.login }
        : {}),
      linkedIssues: (raw.closingIssuesReferences ?? []).map((i) => ({
        ref: `#${i.number}`,
        title: i.title,
        body: i.body ?? '',
      })),
    }
  }

  /**
   * 열린 PR 목록. `veriqo watch` 가 쓴다.
   *
   * `author.is_bot` 을 함께 읽는다 — 로그인 이름 추측보다 정확하다.
   */
  async listOpenPrs(owner: string, repo: string, limit = 50): Promise<PrSnapshot[]> {
    type Raw = {
      number: number
      headRefOid: string
      baseRefName: string
      isDraft: boolean
      updatedAt?: string
      author?: { login?: string; is_bot?: boolean } | null
      labels?: Array<{ name?: string }> | null
    }
    const rows = await this.json<Raw[]>([
      'pr',
      'list',
      '--repo',
      `${owner}/${repo}`,
      '--state',
      'open',
      '--limit',
      String(limit),
      '--json',
      'number,headRefOid,baseRefName,isDraft,labels,author,updatedAt',
    ])
    return rows.map((r) => {
      const login = r.author?.login ?? ''
      const out: PrSnapshot = {
        number: r.number,
        headSha: r.headRefOid,
        baseRef: r.baseRefName,
        // `is_bot` 이 있으면 그것을 믿는다. 없으면 이름으로 추측한다.
        authorLogin:
          r.author?.is_bot === true && !login.endsWith('[bot]') ? `${login}[bot]` : login,
        draft: r.isDraft,
        labels: (r.labels ?? []).map((l) => l.name ?? '').filter((n) => n !== ''),
      }
      if (r.updatedAt !== undefined) out.updatedAt = r.updatedAt
      return out
    })
  }

  async fetchExistingComments(pr: PrRef): Promise<ExistingComment[]> {
    const base = `repos/${pr.owner}/${pr.repo}`
    type User = { login?: string; type?: string }
    type Review = {
      id: number
      node_id?: string
      path?: string
      line?: number | null
      body: string
      user?: User
      created_at?: string
      in_reply_to_id?: number
    }
    type Issue = {
      id: number
      node_id?: string
      body: string
      user?: User
      created_at?: string
    }

    // 두 종류를 모두 본다: 인라인은 review comments, 워크스루는 issue comments.
    const [reviews, issues] = await Promise.all([
      this.json<Review[]>(['api', '--paginate', `${base}/pulls/${pr.number}/comments`]),
      this.json<Issue[]>(['api', '--paginate', `${base}/issues/${pr.number}/comments`]),
    ])

    const out: ExistingComment[] = []
    for (const r of reviews) {
      const item: ExistingComment = { id: r.id, body: r.body, kind: 'review' }
      if (r.node_id !== undefined) item.nodeId = r.node_id
      if (r.path !== undefined) item.path = r.path
      if (r.line !== undefined && r.line !== null) item.line = r.line
      applyAuthor(item, r.user, r.created_at)
      if (r.in_reply_to_id !== undefined) item.inReplyToId = r.in_reply_to_id
      out.push(item)
    }
    for (const i of issues) {
      const item: ExistingComment = { id: i.id, body: i.body, kind: 'issue' }
      if (i.node_id !== undefined) item.nodeId = i.node_id
      applyAuthor(item, i.user, i.created_at)
      out.push(item)
    }
    return out
  }

  async upsertWalkthrough(pr: PrRef, reviewKey: string, body: string): Promise<void> {
    // 본문의 마커가 멱등성의 전부다. 없거나 어긋나면 다음 리뷰가 이 코멘트를
    // 찾지 못해 **중복 코멘트를 만든다** — 조용히 지나가면 안 된다.
    const embedded = readMarker(body, WALKTHROUGH_MARKER)
    if (embedded === undefined) {
      throw new GithubError(
        '워크스루 본문에 마커가 없다. 다음 리뷰가 이 코멘트를 갱신하지 못하고 중복을 만든다',
        '',
      )
    }
    if (embedded !== reviewKey) {
      throw new GithubError(
        `본문 마커(${embedded})가 reviewKey(${reviewKey})와 다르다 — 렌더러와 호출자가 어긋났다`,
        '',
      )
    }

    const base = `repos/${pr.owner}/${pr.repo}`
    const existing = await this.fetchExistingComments(pr)
    const marked = existing.filter(
      (c) => c.kind === 'issue' && readMarker(c.body, WALKTHROUGH_MARKER) !== undefined,
    )

    /**
     * **작성자가 우리여야 갱신한다.**
     *
     * 예전에는 마커만 보고 고쳤다. 그런데 **GitHub 은 코멘트를 언제나 최초
     * 작성자에게 귀속시킨다** — 수정해도 이름이 바뀌지 않는다. 그래서 사용자
     * 토큰으로 돌던 시절에 만든 워크스루를 App 이 이어받아 고치면, 봇으로
     * 옮긴 뒤에도 요약은 영원히 사람 이름으로 남는다. 실제로 그렇게 됐고,
     * 인라인 코멘트만 봇이고 워크스루만 사람인 이상한 PR 이 나왔다.
     *
     * 로그인 이름을 묻지 않고 **봇이냐 사람이냐**로 가른다. 설치 토큰으로는
     * `/app` 을 부를 수 없고(JWT 가 필요하다), 마커가 이미 우리 것이므로
     * 종류만 맞으면 우리 코멘트다.
     */
    const postingAsApp = this.opts.appToken !== undefined
    const mine = marked.find((c) => (c.authorIsBot === true) === postingAsApp)

    if (mine !== undefined) {
      await this.write(
        ['api', '--method', 'PATCH', `${base}/issues/comments/${mine.id}`, '-f', `body=${body}`],
        `워크스루 갱신 (코멘트 ${mine.id})`,
      )
    } else {
      await this.write(
        ['api', '--method', 'POST', `${base}/issues/${pr.number}/comments`, '-f', `body=${body}`],
        postingAsApp && marked.length > 0
          ? '워크스루 신규 게시 — 기존 것은 다른 명의라 이어받지 않는다'
          : '워크스루 신규 게시',
      )
    }

    /**
     * 남의 명의로 된 옛 워크스루를 **비석으로 바꾼다.**
     *
     * 지우지 않는다 — 남의 코멘트를 삭제하는 것은 되돌릴 수 없다. 그대로 두면
     * 한 PR 에 워크스루가 둘이라 어느 쪽이 최신인지 알 수 없으므로, 내용만
     * 짧은 안내로 바꾼다. **마커를 남기지 않는다** — 남기면 다음 리뷰가 이것을
     * 다시 후보로 집는다.
     */
    for (const stale of marked) {
      if (stale === mine) continue
      await this.write(
        [
          'api',
          '--method',
          'PATCH',
          `${base}/issues/comments/${stale.id}`,
          '-f',
          `body=${STALE_WALKTHROUGH}`,
        ],
        `옛 워크스루 정리 (코멘트 ${stale.id}, 작성자 ${stale.author ?? '알 수 없음'})`,
      )
    }
  }

  async updatePrBody(pr: PrRef, body: string): Promise<void> {
    await this.write(
      [
        'api',
        '--method',
        'PATCH',
        `repos/${pr.owner}/${pr.repo}/pulls/${pr.number}`,
        '-f',
        `body=${body}`,
      ],
      'PR 설명 갱신',
    )
  }

  async updatePrTitle(pr: PrRef, title: string): Promise<void> {
    await this.write(
      [
        'api',
        '--method',
        'PATCH',
        `repos/${pr.owner}/${pr.repo}/pulls/${pr.number}`,
        '-f',
        `title=${title}`,
      ],
      `PR 제목 갱신: ${title}`,
    )
  }

  async postInlineComments(
    pr: PrRef,
    findings: readonly Finding[],
    files?: readonly FileDiff[],
  ): Promise<PostResult> {
    const result: PostResult = {
      created: 0,
      skipped: 0,
      suggestionsSkipped: [],
      anchorSkipped: [],
    }
    if (findings.length === 0) return result

    // **보내기 전에 앵커를 검증한다.** 배치 리뷰는 코멘트 하나가 diff 밖이면
    // 전체가 422 로 실패한다 — 실측에서 정상 지적 3개가 잘못된 앵커 1개 때문에
    // 통째로 사라졌다.
    const anchors = files === undefined ? undefined : buildAnchorIndex(files)

    const existing = await this.fetchExistingComments(pr)
    const posted = new Set(
      existing
        .map((c) => readMarker(c.body, FINDING_MARKER))
        .filter((id): id is string => id !== undefined),
    )

    const meta = await this.fetchPrMeta(pr)
    const comments: Array<Record<string, unknown>> = []

    for (const f of findings) {
      if (posted.has(f.id)) {
        // 재리뷰에서 같은 finding 을 두 번 달지 않는다 (ADR-0009).
        result.skipped += 1
        continue
      }
      const suggestion = await buildSuggestion(this.opts.repoRoot, f)
      if (!suggestion.ok && f.suggestedPatch !== undefined) {
        result.suggestionsSkipped.push({ findingId: f.id, reason: suggestion.reason })
      }
      const body = renderInlineComment(f, {
        ...(this.opts.promptForAiAgents !== undefined
          ? { promptForAiAgents: this.opts.promptForAiAgents }
          : {}),
        ...(suggestion.ok ? { suggestion: suggestion.suggestion } : {}),
      })

      let line = f.lineEnd
      let startLine: number | undefined = f.lineEnd > f.lineStart ? f.lineStart : undefined

      if (anchors !== undefined) {
        const check = resolveAnchor(anchors, f.file, f.lineStart, f.lineEnd)
        if (!check.ok) {
          // 버리지 않고 보고한다. 워크스루에는 남아 있다.
          result.anchorSkipped.push({ findingId: f.id, reason: check.reason })
          continue
        }
        line = check.line
        startLine = check.startLine
      }

      const comment: Record<string, unknown> = {
        path: f.file,
        body,
        // **new 쪽에 앵커한다.** RIGHT 가 아니면 삭제된 줄에 달려 제안이 무의미해진다.
        side: 'RIGHT',
        line,
      }
      // 여러 줄이면 start_line 을 준다. 같으면 주지 않는다 (API 가 거부한다).
      if (startLine !== undefined && startLine < line) {
        comment.start_line = startLine
        comment.start_side = 'RIGHT'
      }
      comments.push(comment)
    }

    if (comments.length === 0) return result

    // **리뷰 하나로 묶어 보낸다.** 코멘트마다 API 를 때리면 레이트리밋에 닿고
    // 부분 실패 시 절반만 게시된 애매한 상태가 남는다 (ADR-0013).
    //
    // 중첩 배열은 `-f` 필드로 표현할 수 없고 `--input -` 은 stdin 을 요구한다
    // (execFile 로는 줄 수 없다) → 임시 파일로 넘긴다.
    const payload = JSON.stringify({
      commit_id: meta.headSha,
      event: 'COMMENT',
      comments,
    })
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-gh-'))
    const file = join(dir, 'review.json')
    try {
      await writeFile(file, payload)
      await this.write(
        [
          'api',
          '--method',
          'POST',
          `repos/${pr.owner}/${pr.repo}/pulls/${pr.number}/reviews`,
          '--input',
          file,
        ],
        `인라인 코멘트 ${comments.length}개 게시`,
      )
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {})
    }
    result.created = comments.length
    return result
  }

  /** PR 대화에 코멘트를 단다. 명령 응답이 쓴다 */
  async postComment(pr: PrRef, body: string): Promise<void> {
    await this.write(
      [
        'api',
        `repos/${pr.owner}/${pr.repo}/issues/${pr.number}/comments`,
        '--method',
        'POST',
        '-f',
        `body=${body}`,
      ],
      `#${pr.number} 코멘트`,
    )
  }

  /**
   * 리뷰 스레드에 답글을 단다.
   *
   * `in_reply_to` 로 부모를 지정해야 **그 스레드**에 붙는다. 지정하지 않으면
   * 새 스레드가 열려 어느 지적에 대한 답인지 알 수 없다.
   */
  async replyToReviewComment(pr: PrRef, inReplyToId: number, body: string): Promise<void> {
    await this.write(
      [
        'api',
        `repos/${pr.owner}/${pr.repo}/pulls/${pr.number}/comments/${inReplyToId}/replies`,
        '--method',
        'POST',
        '-f',
        `body=${body}`,
      ],
      `#${pr.number} 스레드 답글`,
    )
  }

  /**
   * 열린 리뷰 스레드를 전부 resolve 한다.
   *
   * **이것은 수락이 아니다** — 머지 블로커만 치운다 (ADR-0008). 호출자가 그
   * 사실을 사용자에게 말해야 한다.
   */
  async resolveAllThreads(pr: PrRef): Promise<number> {
    type Node = { id: string; isResolved: boolean }
    type Raw = {
      data: { repository: { pullRequest: { reviewThreads: { nodes: Node[] } } } }
    }
    const query = `query($owner:String!,$repo:String!,$number:Int!){
      repository(owner:$owner,name:$repo){
        pullRequest(number:$number){
          reviewThreads(first:100){ nodes { id isResolved } }
        }
      }
    }`
    const raw = await this.json<Raw>([
      'api',
      'graphql',
      '-f',
      `query=${query}`,
      '-F',
      `owner=${pr.owner}`,
      '-F',
      `repo=${pr.repo}`,
      '-F',
      `number=${pr.number}`,
    ])
    const open = raw.data.repository.pullRequest.reviewThreads.nodes.filter((n) => !n.isResolved)
    let done = 0
    for (const n of open) {
      // 하나가 실패해도 나머지를 계속 처리한다 — 부분 성공이 전부 실패보다 낫다.
      try {
        await this.resolveThread(n.id)
        done += 1
      } catch (e) {
        this.opts.onLog?.(`스레드 ${n.id} resolve 실패: ${e instanceof Error ? e.message : e}`)
      }
    }
    return done
  }

  /**
   * 해결되지 않은 리뷰 스레드 수.
   *
   * 승인 요건이다 (ADR-0017). `resolveAllThreads` 와 같은 쿼리를 쓰지만
   * **세기만 한다** — 세는 것과 바꾸는 것을 한 함수에 두면 조회가 부수효과를 낸다.
   */
  async countUnresolvedThreads(pr: PrRef): Promise<number> {
    type Raw = {
      data: {
        repository: {
          pullRequest: { reviewThreads: { nodes: Array<{ isResolved: boolean }> } }
        }
      }
    }
    const query = `query($owner:String!,$repo:String!,$number:Int!){
      repository(owner:$owner,name:$repo){
        pullRequest(number:$number){
          reviewThreads(first:100){ nodes { isResolved } }
        }
      }
    }`
    const raw = await this.json<Raw>([
      'api',
      'graphql',
      '-f',
      `query=${query}`,
      '-F',
      `owner=${pr.owner}`,
      '-F',
      `repo=${pr.repo}`,
      '-F',
      `number=${pr.number}`,
    ])
    return raw.data.repository.pullRequest.reviewThreads.nodes.filter((n) => !n.isResolved).length
  }

  /**
   * 변경 요청을 제출한다.
   *
   * `--request-changes` 는 본문이 **필수**다. 비면 gh 가 거부하므로 호출자가
   * 이유를 주지 않으면 기본 문구를 넣는다 — 요청만 있고 이유가 없으면 작성자가
   * 무엇을 고쳐야 할지 모른다.
   */
  async requestChanges(pr: PrRef, body: string): Promise<void> {
    await this.write(
      [
        'pr',
        'review',
        String(pr.number),
        '--repo',
        `${pr.owner}/${pr.repo}`,
        '--request-changes',
        '--body',
        body.trim() === '' ? '해결이 필요한 지적이 있다.' : body,
      ],
      `#${pr.number} 변경 요청`,
    )
  }

  async approvePr(pr: PrRef, body?: string): Promise<void> {
    await this.write(
      [
        'pr',
        'review',
        String(pr.number),
        '--repo',
        `${pr.owner}/${pr.repo}`,
        '--approve',
        ...(body !== undefined && body !== '' ? ['--body', body] : []),
      ],
      `#${pr.number} 승인`,
    )
  }

  async setStatusCheck(pr: PrRef, sha: string, check: CheckState): Promise<void> {
    // commit status API 를 쓴다 — 사용자 토큰으로 동작하고 브랜치 보호에 걸 수 있다.
    // check runs 는 GitHub App 토큰을 요구한다 (ADR-0013 의 프라이버시 경계).
    //
    // `neutral` 은 GitHub commit status 에 없어서 `success` 로 보낸다.
    // `pending` 은 **있다** — 그대로 보낸다.
    const state = check.state === 'neutral' ? 'success' : check.state
    const args = [
      'api',
      '--method',
      'POST',
      `repos/${pr.owner}/${pr.repo}/statuses/${sha}`,
      '-f',
      `state=${state}`,
      '-f',
      `description=${check.description.slice(0, 140)}`,
      '-f',
      `context=${VERIQO_CHECK_CONTEXT}`,
    ]
    if (check.targetUrl !== undefined) args.push('-f', `target_url=${check.targetUrl}`)
    await this.write(args, `상태 체크 ${check.state} — ${check.description}`)
  }

  /**
   * 라벨을 붙인다 (`reviews.auto_apply_labels`).
   *
   * **리포에 없는 라벨은 GitHub 이 만들어 버린다.** 그래서 부르기 전에
   * `constrainLabels` 로 허용 목록을 통과시켜야 한다 — 여기서는 검사하지
   * 않는다. 검사를 두 곳에 두면 한쪽만 고치게 된다.
   */
  async addLabels(pr: PrRef, labels: readonly string[]): Promise<void> {
    if (labels.length === 0) return
    await this.write(
      [
        'pr',
        'edit',
        String(pr.number),
        '--repo',
        `${pr.owner}/${pr.repo}`,
        ...labels.flatMap((l) => ['--add-label', l]),
      ],
      `라벨 ${labels.join(', ')}`,
    )
  }

  /**
   * 리뷰어를 요청한다 (`reviews.auto_assign_reviewers`).
   *
   * **자기 자신은 요청할 수 없다** — GitHub 이 422 를 낸다. 호출 전에
   * `suggestReviewers` 가 작성자와 우리 계정을 빼 두므로 여기서는 그대로 보낸다.
   */
  async requestReviewers(pr: PrRef, logins: readonly string[]): Promise<void> {
    if (logins.length === 0) return
    await this.write(
      [
        'pr',
        'edit',
        String(pr.number),
        '--repo',
        `${pr.owner}/${pr.repo}`,
        ...logins.flatMap((l) => ['--add-reviewer', l]),
      ],
      `리뷰어 요청 ${logins.join(', ')}`,
    )
  }

  /**
   * 이 경로를 바꾼 커밋의 **GitHub 로그인**.
   *
   * `git log` 를 쓰지 않는 이유: git 은 author 이름과 이메일만 준다. 그것을
   * 로그인으로 넘기면 **존재하지 않는 사람에게 리뷰를 요청하게 된다.**
   * GitHub 이 이미 매핑을 알고 있으므로 물어본다.
   *
   * 로그인이 비어 있는 커밋(계정에 연결되지 않은 이메일)은 **뺀다.** 추측하지 않는다.
   */
  async commitAuthors(
    owner: string,
    repo: string,
    path: string,
    limit = 30,
  ): Promise<Array<{ login: string; at: string }>> {
    type Raw = { author?: { login?: string } | null; commit?: { author?: { date?: string } } }
    let rows: Raw[]
    try {
      rows = await this.json<Raw[]>([
        'api',
        `repos/${owner}/${repo}/commits?path=${encodeURIComponent(path)}&per_page=${limit}`,
      ])
    } catch (e) {
      /**
       * **조용히 빈 배열을 주지 않는다.**
       *
       * 빈 배열은 "최근 기여자가 없다"로 읽힌다. 실패는 그 뜻이 아니다 —
       * 이 엔드포인트는 `Contents: read` 를 요구하므로 권한이 빠졌거나,
       * 리포가 비었거나, 레이트리밋일 수 있다.
       */
      this.opts.onLog?.(
        `${path} 의 기여자를 읽지 못했다: ${
          maskCredentials(e instanceof Error ? e.message : String(e)).split('\n')[0] ?? ''
        }`,
      )
      return []
    }
    if (!Array.isArray(rows)) return []
    return rows
      .map((r) => ({ login: r.author?.login ?? '', at: r.commit?.author?.date ?? '' }))
      .filter((r) => r.login !== '' && r.at !== '')
  }

  /** 이미 요청됐거나 리뷰를 남긴 사람 (리뷰어 제안 근거 2단계) */
  async currentReviewers(owner: string, repo: string, number: number): Promise<string[]> {
    type Raw = {
      reviewRequests?: Array<{ login?: string }>
      reviews?: Array<{ author?: { login?: string } }>
    }
    let raw: Raw
    try {
      raw = await this.json<Raw>([
        'pr',
        'view',
        String(number),
        '--repo',
        `${owner}/${repo}`,
        '--json',
        'reviewRequests,reviews',
      ])
    } catch {
      return []
    }
    const out = new Set<string>()
    for (const r of raw.reviewRequests ?? []) if (r.login !== undefined) out.add(r.login)
    for (const r of raw.reviews ?? []) {
      const l = r.author?.login
      if (l !== undefined) out.add(l)
    }
    return [...out].sort()
  }

  /**
   * 머지 큐에 들어간 합성 커밋들 (ADR-0013).
   *
   * 웹훅을 받지 않으므로 **큐 브랜치를 직접 본다.** `matching-refs` 는 읽기
   * 전용이고 한 번의 호출로 끝난다 — 폴링에 얹어도 레이트리밋을 크게 쓰지 않는다.
   *
   * 못 읽거나 파싱되지 않는 ref 는 **건너뛴다.** 엉뚱한 커밋에 통과 체크를
   * 다는 것이 큐가 막히는 것보다 나쁘다.
   */
  async listQueuedGroups(owner: string, repo: string): Promise<QueuedGroup[]> {
    type Raw = { ref: string; object: { sha: string } }
    let raw: Raw[]
    try {
      raw = await this.json<Raw[]>([
        'api',
        `repos/${owner}/${repo}/git/matching-refs/heads/${QUEUE_PREFIX}`,
      ])
    } catch (e) {
      /**
       * **조용히 넘기지 않는다.**
       *
       * 빈 배열은 "큐에 아무것도 없다"로 읽힌다. 실패는 그 뜻이 아니다 —
       * 이 엔드포인트는 `Contents: read` 를 요구하고, 권한이 빠지면 머지 큐
       * 처리가 통째로 무력해진다. required check 을 쓰는데 합성 커밋에 체크를
       * 못 달면 **큐가 영원히 선다.** 그것이 조용히 일어나면 안 된다.
       */
      this.opts.onLog?.(
        `${owner}/${repo} 머지 큐를 읽지 못했다: ${
          maskCredentials(e instanceof Error ? e.message : String(e)).split('\n')[0] ?? ''
        }`,
      )
      return []
    }
    if (!Array.isArray(raw)) return []
    return raw
      .map((r) => parseQueueRef(r.ref, r.object?.sha ?? ''))
      .filter((g): g is QueuedGroup => g !== undefined)
  }

  /**
   * 그 커밋에 우리가 단 상태 체크.
   *
   * 머지 큐 처리가 쓴다: **원 PR 의 판정을 합성 커밋으로 그대로 옮긴다.**
   * DB 를 보지 않는 이유는 실제로 게시된 값이 정답이기 때문이다 — `--fail-on`
   * 이나 차단 체크 때문에 DB 의 finding 수로는 복원되지 않는다.
   */
  async fetchOurStatus(
    owner: string,
    repo: string,
    sha: string,
  ): Promise<'success' | 'failure' | 'pending' | undefined> {
    type Raw = { statuses?: Array<{ context?: string; state?: string }> }
    let raw: Raw
    try {
      raw = await this.json<Raw>(['api', `repos/${owner}/${repo}/commits/${sha}/status`])
    } catch {
      return undefined
    }
    const ours = (raw.statuses ?? []).find((x) => x.context === VERIQO_CHECK_CONTEXT)
    if (ours?.state === undefined) return undefined
    if (ours.state === 'success') return 'success'
    if (ours.state === 'pending') return 'pending'
    // `failure` 와 `error` 를 구별하지 않는다 — 둘 다 큐를 막아야 한다.
    return 'failure'
  }

  /**
   * 그 커밋의 리포 설정 파일. 없으면 `null`.
   *
   * 클론 없이 설정을 판정할 때 쓴다. 이름 후보를 **한 번의 조회**로 다 묻고, 워킹
   * 트리에서 찾을 때(`findConfigFile`)와 같은 순서로 첫 번째를 고른다.
   *
   * **모르면 던진다.** 잘린 파일이나 바이너리를 "설정 없음"으로 읽으면 리포가 건
   * 차단 체크를 못 보고 통과를 보고한다.
   */
  async fetchConfigFileAt(
    owner: string,
    repo: string,
    sha: string,
  ): Promise<{ name: string; source: string } | null> {
    type Blob = { text?: string | null; isTruncated?: boolean } | null
    type Raw = { data?: { repository?: Record<string, Blob> | null } }
    const fields = CONFIG_FILENAMES.map(
      (_, i) => `f${i}: object(expression:$e${i}){ ... on Blob{ text isTruncated } }`,
    )
    const vars = CONFIG_FILENAMES.map((_, i) => `$e${i}:String!`)
    const query = `query($owner:String!,$repo:String!,${vars.join(',')}){
      repository(owner:$owner,name:$repo){ ${fields.join(' ')} }
    }`
    const raw = await this.json<Raw>([
      'api',
      'graphql',
      '-f',
      `query=${query}`,
      '-f',
      `owner=${owner}`,
      '-f',
      `repo=${repo}`,
      ...CONFIG_FILENAMES.flatMap((name, i) => ['-f', `e${i}=${sha}:${name}`]),
    ])
    const found = raw.data?.repository
    if (found === undefined || found === null) {
      throw new GithubError(`${owner}/${repo} 를 읽지 못했다`, '')
    }
    for (const [i, name] of CONFIG_FILENAMES.entries()) {
      const blob = found[`f${i}`]
      if (blob === undefined || blob === null) continue
      if (blob.isTruncated === true || typeof blob.text !== 'string') {
        throw new GithubError(`${name} 를 온전히 읽지 못했다`, '')
      }
      return { name, source: blob.text }
    }
    return null
  }

  /**
   * head 커밋의 실패한 체크와 로그 (ADR-0018 `fix-ci`).
   *
   * **이름만으로 추측하지 않는다.** 로그를 함께 가져오고, 못 가져오면 그
   * 사실을 로그 자리에 적는다 — 빈 문자열을 주면 모델이 이름만 보고 지어낸다.
   *
   * 우리가 단 상태 체크(`veriqo/review`)는 표시해 둔다. 우리 실패를 고치라고
   * 시키면 리뷰 결과를 지우는 변경을 하게 된다.
   */
  async fetchFailingChecks(pr: PrRef): Promise<FailingCheck[]> {
    type Raw = {
      name: string
      state: string
      link?: string
      bucket?: string
      workflow?: string
    }
    const rows = await this.json<Raw[]>([
      'pr',
      'checks',
      String(pr.number),
      '--repo',
      `${pr.owner}/${pr.repo}`,
      '--json',
      'name,state,link,bucket,workflow',
      // 실패한 것만. 통과한 체크의 로그는 프롬프트 예산만 먹는다.
      '--required=false',
    ]).catch(() => [] as Raw[])

    const failed = rows.filter((r) => FAILED_STATES.has(r.state.toLowerCase()))
    const out: FailingCheck[] = []
    for (const r of failed) {
      const own = r.name === VERIQO_CHECK_CONTEXT || r.name.startsWith('veriqo/')
      out.push({
        name: r.name,
        conclusion: r.state.toLowerCase(),
        log: own ? '우리 체크다 — 로그를 읽지 않는다.' : await this.checkLog(pr, r.name, r.link),
        ...(r.link !== undefined ? { url: r.link } : {}),
        own,
      })
    }
    return out
  }

  /**
   * 실패한 잡의 로그.
   *
   * **뒤쪽을 남긴다** — 오류는 끝에 나온다. 못 읽으면 빈 문자열이 아니라
   * 못 읽었다는 문장을 돌려준다.
   */
  private async checkLog(pr: PrRef, name: string, link: string | undefined): Promise<string> {
    const runId = link === undefined ? undefined : /\/runs\/(\d+)/.exec(link)?.[1]
    if (runId === undefined) {
      return `로그 URL 을 알 수 없다 (${name}). 체크 이름만으로 원인을 추측하지 마라.`
    }
    try {
      const out = await this.run([
        'run',
        'view',
        runId,
        '--repo',
        `${pr.owner}/${pr.repo}`,
        '--log-failed',
      ])
      const trimmed = out.trim()
      if (trimmed === '') return `로그가 비어 있다 (${name}).`
      return trimmed.length > CHECK_LOG_BUDGET
        ? `…앞부분 생략…\n${trimmed.slice(-CHECK_LOG_BUDGET)}`
        : trimmed
    } catch (e) {
      return `로그를 읽지 못했다 (${name}): ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`
    }
  }

  /**
   * 열린 이슈 목록 (ADR-0019).
   *
   * **PR 을 제외한다.** GitHub REST 의 `issues` 는 PR 도 돌려주므로,
   * 걸러내지 않으면 "유사 이슈"에 PR 이 섞인다.
   */
  async listIssues(owner: string, repo: string, limit = 100): Promise<IssueSummary[]> {
    type Raw = {
      number: number
      title: string
      body: string | null
      url: string
      state: string
      labels: Array<{ name: string }>
      author?: { login?: string }
      updatedAt?: string
      isPullRequest?: boolean
    }
    const rows = await this.json<Raw[]>([
      'issue',
      'list',
      '--repo',
      `${owner}/${repo}`,
      '--state',
      'open',
      '--limit',
      String(limit),
      '--json',
      'number,title,body,url,state,labels,author,updatedAt',
    ]).catch(() => [] as Raw[])

    return rows.map((r) => ({
      number: r.number,
      title: r.title,
      body: r.body ?? '',
      url: r.url,
      state: r.state.toLowerCase() === 'closed' ? ('closed' as const) : ('open' as const),
      labels: r.labels.map((l) => l.name),
      ...(r.author?.login !== undefined ? { author: r.author.login } : {}),
      ...(r.updatedAt !== undefined ? { updatedAt: r.updatedAt } : {}),
    }))
  }

  async commentOnIssue(owner: string, repo: string, number: number, body: string): Promise<void> {
    await this.write(
      ['issue', 'comment', String(number), '--repo', `${owner}/${repo}`, '--body', body],
      `이슈 #${number} 에 코멘트`,
    )
  }

  async updateIssueComment(
    owner: string,
    repo: string,
    commentId: number,
    body: string,
  ): Promise<void> {
    await this.write(
      [
        'api',
        '--method',
        'PATCH',
        `repos/${owner}/${repo}/issues/comments/${commentId}`,
        '-f',
        `body=${body}`,
      ],
      `이슈 코멘트 ${commentId} 갱신`,
    )
  }

  async issueComments(owner: string, repo: string, number: number): Promise<ExistingComment[]> {
    type Raw = {
      id: number
      body: string
      user?: { login?: string; type?: string }
      created_at?: string
    }
    const rows = await this.json<Raw[]>([
      'api',
      '--paginate',
      `repos/${owner}/${repo}/issues/${number}/comments`,
    ]).catch(() => [] as Raw[])
    return rows.map((r) => ({
      id: r.id,
      // 이슈 코멘트는 전부 `issue` 종류다. 리뷰 스레드가 아니므로 라인 앵커가 없다.
      kind: 'issue' as const,
      body: r.body,
      ...(r.user?.login !== undefined ? { author: r.user.login } : {}),
      ...(r.user?.type !== undefined ? { authorIsBot: r.user.type === 'Bot' } : {}),
      ...(r.created_at !== undefined ? { createdAt: r.created_at } : {}),
    }))
  }

  async resolveThread(nodeId: string): Promise<void> {
    const query = `mutation($id:ID!){resolveReviewThread(input:{threadId:$id}){thread{isResolved}}}`
    await this.write(
      ['api', 'graphql', '-f', `query=${query}`, '-F', `id=${nodeId}`],
      `스레드 resolve (${nodeId})`,
    )
  }
}

/**
 * 상태 체크를 결정한다 (ADR-0013).
 *
 * 기본은 발견이 있어도 `neutral` 이다 — 리뷰 도구가 기본으로 머지를 막으면
 * 사람들이 도구를 끈다. `failOn` 을 넘기면 그 severity 이상에서 `failure` 다.
 */
/**
 * 작성자 정보를 옮긴다.
 *
 * GitHub 은 봇을 `user.type === 'Bot'` 으로 알린다. 로그인 이름의 `[bot]`
 * 접미사로 추측하는 것보다 정확하다 — `listOpenPrs` 가 `author.is_bot` 을 쓰는
 * 것과 같은 이유다.
 */
function applyAuthor(
  item: ExistingComment,
  user: { login?: string; type?: string } | undefined,
  createdAt: string | undefined,
): void {
  if (user?.login !== undefined) item.author = user.login
  if (user?.type !== undefined) item.authorIsBot = user.type === 'Bot'
  if (createdAt !== undefined) item.createdAt = createdAt
}

export function decideCheck(
  findings: readonly Finding[],
  opts: { failOnSeverity?: 'critical' | 'major' | 'minor'; unresolvedCount?: number } = {},
): CheckState {
  const unresolved = opts.unresolvedCount ?? 0
  if (findings.length === 0 && unresolved === 0) {
    return { state: 'success', description: '지적할 결함을 찾지 못했다' }
  }

  const rank = { critical: 3, major: 2, minor: 1 } as const
  const threshold = opts.failOnSeverity === undefined ? undefined : rank[opts.failOnSeverity]
  if (threshold !== undefined) {
    const worst = Math.max(
      0,
      ...findings.map((f) =>
        f.severity === 'critical' ? 3 : f.severity === 'major' ? 2 : f.severity === 'minor' ? 1 : 0,
      ),
    )
    if (worst >= threshold) {
      return {
        state: 'failure',
        description: `finding ${findings.length}개 — ${opts.failOnSeverity} 이상이 있다`,
      }
    }
  }
  return {
    state: 'neutral',
    description: `finding ${findings.length}개${unresolved > 0 ? `, 미해결 ${unresolved}개` : ''}`,
  }
}

/**
 * 링크된 리포의 PR 을 조회한다 (`linked.ts` 가 주입받는 구현).
 *
 * **읽기 전용이고 `gh` 가 이미 인증돼 있어야 한다** (ADR-0013). 우리는 토큰을
 * 읽지도 저장하지도 않는다. 접근 권한이 없으면 `undefined` 를 돌려주고,
 * 호출자는 그것을 "모른다"로 처리한다 — "PR 이 없다"가 아니다.
 */
export function ghLinkLookups(executable = 'gh'): {
  openPrFor: (repository: string, branch: string) => Promise<number | undefined>
  prInfo: (
    repository: string,
    number: number,
  ) => Promise<{ branch: string; open: boolean } | undefined>
} {
  const run = async (args: readonly string[]): Promise<unknown> => {
    try {
      const { stdout } = await exec(executable, [...args], { timeout: 20_000 })
      return JSON.parse(stdout) as unknown
    } catch {
      // `gh` 가 없거나 인증이 없거나 그 리포에 접근할 수 없다.
      // 셋을 구별하지 않는다 — 어느 쪽이든 우리가 할 수 있는 일은 같다.
      return undefined
    }
  }

  return {
    openPrFor: async (repository, branch) => {
      const raw = await run([
        'pr',
        'list',
        '--repo',
        repository,
        '--head',
        branch,
        '--state',
        'open',
        '--limit',
        '1',
        '--json',
        'number',
      ])
      if (!Array.isArray(raw)) return undefined
      const first = raw[0] as { number?: unknown } | undefined
      return typeof first?.number === 'number' ? first.number : undefined
    },
    prInfo: async (repository, number) => {
      const raw = await run([
        'pr',
        'view',
        String(number),
        '--repo',
        repository,
        '--json',
        'headRefName,state',
      ])
      const obj = raw as { headRefName?: unknown; state?: unknown } | undefined
      if (typeof obj?.headRefName !== 'string') return undefined
      return { branch: obj.headRefName, open: obj.state === 'OPEN' }
    },
  }
}
