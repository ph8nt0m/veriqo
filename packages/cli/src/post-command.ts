import {
  blockingChecks,
  type CheckCache,
  type CheckResult,
  confirmHead,
  evaluateApproval,
  foldedChecks,
  holdMessage,
  preMergeFrom,
  readFoldedChecks,
  renderChecks,
  requestChangesEnabled,
  requestedReviewersOnly,
  runPreMergeChecks,
  summarize,
} from '@veriqo/checks'
import { formatIssue, loadConfig } from '@veriqo/config'
import {
  AppTokens,
  appCredentialsFrom,
  applySummary,
  autoApplyLabels,
  autoAssignReviewers,
  baseRefFor,
  type Category,
  carryForward,
  collectDiff,
  configuredReviewersFrom,
  constrainLabels,
  decideCheck,
  devinSlots,
  exclusiveGroupsFrom,
  type Finding,
  GithubAdapter,
  gatherSuggestions,
  ghLinkLookups,
  headSha,
  isShuttingDown,
  labelRulesFrom,
  maskCredentials,
  type ProgressEvent,
  type PrRef,
  parsePrUrl,
  partitionByProfile,
  patchId,
  profileOf,
  providerFromEnv,
  ReviewError,
  renderFullWalkthrough,
  renderRateLimitComment,
  renderReviewFailedComment,
  repoIdentity,
  repoRoot,
  rowToFinding,
  runReview,
  shouldWriteSummary,
  shouldWriteTitle,
  stableHash,
  togglesFrom,
  trackWork,
} from '@veriqo/core'
import {
  approvalDelayOf,
  DECAY_WINDOW_DAYS,
  decayByCategory,
  decayNote,
  rowToLearning,
  selectLearnings,
  toRuleEntries,
} from '@veriqo/learnings'
import type { TriggerKind } from '@veriqo/store'
import {
  activeFindings,
  candidateLearnings,
  closeDb,
  dismissalHistory,
  findLastReviewed,
  isTrusted,
  loadCheckVerdict,
  openDb,
  recordUsage,
  saveCheckVerdict,
  upsertRepo,
} from '@veriqo/store'
import { renderTouches, simulateMerge, touchesFrom } from '@veriqo/touches'
import { NO_SELF_LOGIN, recordAcceptance, recordMissed } from './acceptance-service.js'
import { ciFindings, mergeCiFindings } from './ci-analysis.js'
import type { CommandIo } from './review-command.js'
import { deferStack } from './stack-service.js'
import { toolsCacheDir } from './tools-command.js'
import { currentLogin } from './watch-command.js'

/**
 * `veriqo pr <번호|URL>` — PR 을 리뷰하고 결과를 게시한다 (ADR-0013).
 *
 * **`--dry-run` 이 기본이 아니다.** 게시는 명시적 행동이어야 하지만, 매번
 * `--post` 를 요구하면 실수로 안 올리는 일이 더 잦다. 대신 게시 **전에** 무엇을
 * 올릴지 stderr 로 보여주고, `--dry-run` 으로 쓰기를 완전히 막을 수 있게 한다.
 */

export type PostFlags = {
  /** PR 번호 또는 웹 URL */
  target: string
  /** SCM 에 아무것도 쓰지 않는다 */
  dryRun?: boolean
  force?: boolean
  model?: string
  effort?: string
  concurrency?: number
  noVerify?: boolean
  noStaticAnalysis?: boolean
  /** 이 severity 이상이면 체크를 failure 로 만든다 */
  failOn?: 'critical' | 'major' | 'minor'
  cwd?: string
  /** pre-merge 체크를 돌리지 않는다 */
  noChecks?: boolean
  /**
   * 스코프의 base 를 직접 지정한다.
   *
   * 조직 모드에서 쓴다. 관리 클론에서는 로컬 `main` 이 낡아 merge-base 가 너무
   * 뒤로 가고, 그러면 diff 에 남의 커밋이 섞인다 — `origin/main` 을 넘긴다.
   */
  baseOverride?: string
  /** 무엇이 이 리뷰를 시작했나. 기본은 `cli` */
  trigger?: TriggerKind
  /**
   * `repos` 에 적을 이 리포의 경로. 기본은 리뷰하는 작업 트리다.
   *
   * 조직 감시는 PR 마다 작업 트리를 두고 닫히면 지운다. 그 경로를 적으면 PR 이
   * 닫힌 뒤 대시보드가 diff 를 못 그린다 — 관리 클론 경로를 넘긴다.
   */
  repoPath?: string
  /** 감시 루프가 이 PR 을 리뷰 대상으로 판단한 시각(epoch ms). 우리 대기만 재는 기준점 */
  queuedAt?: number
}

/** `owner/repo` 를 리포 식별자에서 뽑는다. `github.com/owner/repo` 형태다 */
export function ownerRepoFrom(repoId: string): { owner: string; repo: string } | undefined {
  const parts = repoId.split('/')
  if (parts.length < 3) return undefined
  const owner = parts[parts.length - 2]
  const repo = parts[parts.length - 1]
  if (owner === undefined || repo === undefined || owner === '' || repo === '') return undefined
  return { owner, repo }
}

export async function postCommand(flags: PostFlags, io: CommandIo): Promise<number> {
  /**
   * **게시까지가 한 건이다.** 재시작 대기는 모델 작업만 보고 내려가면 안 된다 —
   * 워크스루·인라인·상태 체크가 그 뒤에 올라가고, 잘리면 PR 에 `pending` 이 남는다.
   */
  const endWork = trackWork()
  try {
    return await post(flags, io)
  } finally {
    endWork()
  }
}

async function post(flags: PostFlags, io: CommandIo): Promise<number> {
  const cwd = flags.cwd ?? process.cwd()
  const root = await repoRoot(cwd)
  if (root === undefined) throw new ReviewError(`git 리포가 아니다: ${cwd}`)

  const repoId = await repoIdentity(root)
  const pr = await resolvePr(flags.target, repoId)

  const config = await loadConfig({ repoRoot: root })
  for (const issue of config.issues) io.stderr(`설정: ${formatIssue(issue)}`)

  /**
   * GitHub App 명의로 쓸지 (ADR-0013 개정).
   *
   * 환경변수 셋이 다 있을 때만 켠다. **조용히 바뀌지 않는다** — 봇 명의로
   * 올라간다고 믿는데 사용자 명의로 올라가면 이 기능을 넣은 이유가 없어진다.
   */
  const appCreds = appCredentialsFrom(process.env)
  // **이 PR 이 있는 조직의 설치로 받는다.** 설치가 다른 조직의 토큰으로는 쓸 수 없다.
  const appTokens = appCreds === undefined ? undefined : new AppTokens(appCreds).for(pr.owner)
  if (appTokens !== undefined) io.stderr('GitHub App 명의로 게시한다')

  const gh = new GithubAdapter({
    repoRoot: root,
    ...(flags.dryRun === true ? { dryRun: true } : {}),
    ...(appTokens !== undefined ? { appToken: () => appTokens.token() } : {}),
    onLog: (l) => io.stderr(`게시: ${l}`),
  })

  // PR 메타를 먼저 읽는다 — headSha 가 상태 체크 대상이고, 링크된 이슈가
  // intent-gap 차원의 입력이다 (ADR-0004).
  const meta = await gh.fetchPrMeta(pr)
  io.stderr(
    `PR #${meta.number} "${meta.title}" (base ${meta.baseRef}, head ${meta.headSha.slice(0, 8)})`,
  )

  /**
   * **리뷰가 도는 동안 "리뷰 중"을 달아 둔다.**
   *
   * 예전에는 상태 체크를 끝에 한 번만 달았다. 그래서 리뷰가 도는 13~26분 동안
   * 커밋에는 `veriqo/review` 가 **아예 없었고**, PR 화면에 리뷰 중이라는 표시도
   * 없었다. 그 사이 누가 머지하면 막을 것도 알릴 것도 없다.
   *
   * GitHub 은 필수 체크가 **보고되지 않은 상태**를 통과로 치지 않고 대기로
   * 둔다. 그래서 `veriqo/review` 를 필수로 걸어 두면 이 `pending` 이 곧
   * 머지 게이트가 된다 — 달아 두지 않으면 게이트 자체가 성립하지 않는다.
   *
   * **`started` 이벤트를 기다렸다 단다.** 그 이벤트는 락을 잡고 리뷰 행을
   * 만든 뒤에만 나가므로, 아래 `pendingPosted` 는 곧 "이 프로세스가 이
   * 리뷰의 주인이다"라는 뜻이 된다. 호출 직후에 달면 **이미 남이 돌리고
   * 있는 리뷰의 상태를 덮는다** — 실제로 그렇게 됐다: 중복 시도가 진행 중인
   * 리뷰의 `pending` 을 `failure` 로 바꿔 놨다.
   */
  /**
   * **머지·닫힌 PR 은 리뷰하지 않는다.**
   *
   * 실측 (2026-09-22): 같은 변경을 네 리포에 푸시한 뒤 작성자가 40분 만에 머지했다.
   * 몰림 때문에 리뷰는 47분 뒤에 시작했고, base 에 이미 들어간 변경이라 diff 가 비어
   * "변경된 파일이 없다"로 끝났다 — 세션과 요청을 쓰고 아무것도 얻지 못했다.
   *
   * **모르면 리뷰한다.** `state` 를 못 읽었다고 건너뛰면 멀쩡한 PR 이 조용히 빠진다.
   */
  if (meta.state !== undefined && meta.state !== 'OPEN') {
    io.stderr(`리뷰하지 않는다 — PR 이 ${meta.state === 'MERGED' ? '머지됐다' : '닫혔다'}`)
    return 0
  }

  const pendingSha = meta.headSha
  let pendingPosted = false
  let pendingWrite: Promise<void> = Promise.resolve()

  const db = openDb()
  try {
    /**
     * **이 리포를 어디서 봤는지 기록한다.**
     *
     * 로컬 `veriqo review` 는 하는데 PR 경로는 안 했다. 그래서 조직 감시가
     * 리뷰한 리포는 `repos` 행이 아예 없었고, 대시보드가 "이 리포의 로컬
     * 경로를 모른다"며 diff 를 못 그렸다 — 자동 리뷰 전부가 그랬다.
     *
     * 관리 클론 경로를 적는다. 사용자의 작업 클론이 따로 있으면 그쪽이
     * 나중에 덮어쓴다 (`upsertRepo` 는 경로 변경을 허용한다).
     */
    upsertRepo(db, { repoId, path: flags.repoPath ?? root })
    // learnings 를 리뷰 프롬프트에 넣는다 (ADR-0008). **파일 목록이 먼저
    // 필요하다** — 파일 한정 learning 을 관계없는 변경에 적용하지 않기 위해서다.
    const diffForChecks = await collectDiff(root, {
      base: flags.baseOverride ?? meta.baseRef,
    })
    const picked = selectLearnings({
      learnings: candidateLearnings(db, repoId).map(rowToLearning),
      prNumber: meta.number,
      files: diffForChecks.map((f) => f.path),
      now: Math.floor(Date.now() / 1000),
      approvalDelayDays: approvalDelayOf(config.config),
    })
    if (picked.selected.length > 0) {
      io.stderr(`learnings ${picked.selected.length}개 적용`)
    }

    // 시간 감쇠 (ADR-0008 §5). 반복 무시되는 카테고리의 확신을 낮춰 게시
    // 임계 아래로 내린다. **finding 을 없애지 않는다** — 보류 목록에 남는다.
    const nowSec = Math.floor(Date.now() / 1000)
    const decay = decayByCategory(
      dismissalHistory(db, repoId, nowSec - DECAY_WINDOW_DAYS * 86_400).map((d) => ({
        category: d.category as Category,
        at: d.at,
      })),
      nowSec,
    )
    const note = decayNote(decay)
    if (note !== undefined) io.stderr(note)
    for (const e of picked.excluded.slice(0, 5)) {
      // **왜 빠졌는지 말한다.** "내 learning 이 안 먹는다"가 흔한 질문이다.
      io.stderr(`learning #${e.id} 제외 — ${e.reason}`)
    }

    /**
     * 직전 성공 리뷰 이후만 본다 (research/04 §review-triggers).
     *
     * CodeRabbit 은 PR 을 열 때 full review, 새 커밋에는 incremental review 를
     * 한다. 우리는 매번 merge-base 부터 전체를 다시 봤고, 그래서 커밋 하나를
     * 더 푸시할 때마다 PR 전체 비용이 다시 나갔다 — 실측으로 같은 PR 재리뷰가
     * 하루 지출의 절반이었다.
     *
     * `force` 면 전체를 본다. 사람이 "다시 봐"라고 말한 것이므로 증분으로
     * 좁히면 그 뜻을 어긴다.
     */
    const lastReviewed =
      flags.force === true ? undefined : findLastReviewed(db, repoId, meta.number)
    let carriedFindings: Finding[] = []
    let wasIncremental = false

    /**
     * pre-merge 체크 (ADR-0017) — **리뷰와 동시에 띄운다.**
     *
     * 예전에는 리뷰가 끝난 뒤에 돌렸다 (리뷰가 실패하면 체크에 돈을 쓸 이유가 없다).
     * 무료 모델(SWE-2)로 옮긴 뒤로는 그 이유가 사라졌고, 체크는 리뷰 결과를 쓰지
     * 않는 별개의 판정이라 순서가 필요 없다 — 뒤에 두면 PR 마다 약 3분이 늘었다.
     * 결과는 리뷰가 끝난 뒤 워크스루에 함께 싣는다.
     */
    const preMerge = preMergeFrom(config.config)
    const checkInput = {
      cwd: root,
      config: preMerge,
      pr: {
        title: meta.title,
        description: meta.body,
        linkedIssues: meta.linkedIssues,
        files: diffForChecks,
      },
      // `allow_build` 는 신뢰 목록을 요구한다 (ADR-0010). 여기서 판단해
      // 넘긴다 — 체크 실행기가 저장소를 알 이유가 없다.
      trusted: isTrusted(db, repoId),
      ...(flags.model !== undefined ? { model: flags.model } : {}),
      ...(flags.effort !== undefined ? { effort: flags.effort } : {}),
      onProgress: (l: string) => io.stderr(l),
      /**
       * **체크마다 따로 캐시한다.** 제목·설명 판정은 diff 와 무관하므로 푸시가 와도
       * 다시 묻지 않는다. 전부 캐시에 있으면 세션이 아예 뜨지 않는다.
       */
      ...(flags.force === true ? {} : { cache: verdictCache(db, io) }),
    }
    const checksOn = flags.noChecks !== true && Object.keys(preMerge).length > 0
    /**
     * **자리가 밀릴 때는 보조 세션을 본 세션에 합친다.**
     *
     * 실측 (2026-09-21): 계정 요청의 37% 가 체크 세션, 23% 가 워크스루 세션이었고 본
     * 리뷰는 41% 였다. 요청 수가 곧 무료 모델의 한도이므로 보조 세션을 없애면 같은
     * 한도에서 리뷰를 더 돌린다.
     *
     * **줄이 없으면 따로 띄운다.** 따로 띄우면 본 세션과 동시에 끝나 PR 하나가 더
     * 빠르고, 한가할 때는 그쪽이 낫다. 합칠지는 지금 줄 길이로 정한다.
     */
    const queued = devinSlots().queued
    const folded = queued > 0 && checksOn ? foldedChecks(checkInput) : undefined
    if (folded !== undefined) {
      io.stderr(`자리 대기 ${queued}건 — 체크와 워크스루를 리뷰 세션에 함께 싣는다`)
    }
    const checksRun =
      !checksOn || folded !== undefined
        ? undefined
        : runPreMergeChecks(checkInput).catch((e: unknown) => {
            // 리뷰가 먼저 실패해 이 결과를 아무도 기다리지 않을 수 있다 — 새지 않게 받는다.
            io.stderr(`pre-merge 체크를 돌리지 못했다: ${asMessage(e)}`)
            return undefined
          })

    const result = await runReview(db, {
      cwd: root,
      repoId,
      // PR 리뷰는 base 와의 merge-base 부터 본다 (ADR-0003).
      scope: { base: flags.baseOverride ?? meta.baseRef },
      config: config.config,
      ...(flags.force === true ? { force: true } : {}),
      ...(flags.noVerify === true ? { verify: false } : {}),
      ...(flags.noStaticAnalysis === true ? { staticAnalysis: false } : {}),
      ...(flags.concurrency !== undefined ? { concurrency: flags.concurrency } : {}),
      ...(flags.model !== undefined ? { model: flags.model } : {}),
      ...(flags.effort !== undefined ? { effort: flags.effort as never } : {}),
      // 게시하려면 워크스루 내용이 필요하다. 차원들과 프리픽스를 공유한다.
      walkthrough: true,
      // 줄이 밀릴 때는 워크스루도 체크도 본 세션이 함께 낸다.
      ...(folded !== undefined
        ? {
            foldWalkthrough: true,
            extraSections: [
              { key: folded.key, instructions: folded.instructions, schema: folded.schema },
            ],
          }
        : {}),
      // 사용자가 `veriqo tools --install --yes` 로 받아 둔 것이 있으면 쓴다.
      toolsCacheDir: toolsCacheDir(),
      // **이 리뷰가 어떤 PR 의 것인지 기록한다.** 없으면 대시보드가 PR 로
      // 돌아갈 수 없다 — `prUrlOf` 가 있는데 한 번도 쓰이지 못했다.
      prNumber: pr.number,
      // 사용자가 겪는 지연의 기준점 — 푸시 시각이다 (리뷰 행이 생긴 시각이 아니다).
      ...(meta.headPushedAt !== undefined ? { headPushedAt: meta.headPushedAt } : {}),
      ...(flags.queuedAt !== undefined ? { queuedAt: flags.queuedAt } : {}),
      // **호출자가 정한다.** `veriqo pr` 은 사람이 친 것이고 조직 감시는
      // 폴링이다. 둘을 같은 값으로 적으면 나중에 "자동 리뷰가 얼마나 돌았나"를
      // 물을 수 없다.
      trigger: flags.trigger ?? 'cli',
      // 링크된 리포 (research/04 §multi-repo). 설정이 비어 있으면
      // `runReview` 가 이 블록을 통째로 건너뛴다.
      ...(meta.headRef !== undefined ? { headBranch: meta.headRef } : {}),
      prBody: meta.body,
      // `gh` 로 링크 리포의 PR 을 조회한다. **읽기 전용이고 토큰을 만지지
      // 않는다** (ADR-0013) — 이미 인증된 CLI 를 부를 뿐이다.
      linkLookups: ghLinkLookups(),
      ...(picked.selected.length > 0 ? { extraRules: toRuleEntries(picked.selected) } : {}),
      ...(decay.size > 0 ? { gate: { decay } } : {}),
      ...(lastReviewed !== undefined ? { incrementalFrom: lastReviewed.headSha } : {}),
      ...(lastReviewed?.baseSha !== undefined ? { incrementalBase: lastReviewed.baseSha } : {}),
      // **어디로 코드가 나가는지는 설정이 정한다.** 기본은 로컬 `claude` 다.
      provider: providerFromEnv(process.env),
      // 검증 범위가 이것을 따른다 — 머지를 막을 수 있는 것만 검증한다 (Devin 경로).
      ...(flags.failOn !== undefined ? { blockSeverity: flags.failOn } : {}),
      onProgress: (e: ProgressEvent) => {
        if (e.kind === 'started') {
          // 여기서부터 이 프로세스가 이 리뷰의 주인이다.
          pendingPosted = true
          pendingWrite = gh
            .setStatusCheck(pr, pendingSha, { state: 'pending', description: '리뷰 중…' })
            // **리뷰를 막지 않는다.** 표시를 못 단 것이 리뷰를 못 할 이유는 아니다.
            .catch((err) => {
              pendingPosted = false
              io.stderr(`시작 상태 체크를 달지 못했다: ${maskCredentials(asMessage(err))}`)
            })
        }
        if (e.kind === 'dimension_done') {
          const cut = e.clamped !== undefined ? ` · 요약 ${e.clamped}개를 상한에 맞춰 잘랐다` : ''
          const fix = e.repaired !== undefined ? ` · 어긋난 필드 ${e.repaired}개를 고쳐 살렸다` : ''
          io.stderr(`${e.dimension} 완료 — finding ${e.findings}개${cut}${fix}`)
        }
        if (e.kind === 'dimension_reused') {
          io.stderr(`${e.dimension} 이어 돌리기 — 지난 시도의 출력을 쓴다`)
        }
        if (e.kind === 'analysis_done' && e.ran.length > 0) {
          io.stderr(`정적분석 ${e.ran.join(', ')} · 진단 ${e.diagnostics}개`)
        }
        if (e.kind === 'cached') io.stderr(`캐시 재사용 — 리뷰 #${e.reviewId}`)
        if (e.kind === 'incremental') {
          // **결과를 여기서 만지지 않는다.** `result` 는 아직 없다 — 이어받기는
          // 리뷰가 끝난 뒤에 한다.
          wasIncremental = !e.full
          if (e.full) {
            io.stderr(`전체 리뷰 — ${e.reason ?? '증분 기준이 없다'}`)
          } else {
            io.stderr(
              `증분 리뷰${e.rebased === true ? ' (rebase 뒤 파일 단위 비교)' : ''} — ` +
                `${e.sinceSha?.slice(0, 8)} 이후 ${e.files}개 파일 (${e.skipped}개는 그대로)`,
            )
          }
        }
        // **왜 조용한지 말한다.** 후보가 올라왔다가 기각·보류된 것과 애초에
        // 아무것도 없던 것은 다르다 — `pr` 경로에서 이 둘이 구분되지 않아
        // acme-app#70 에서 검증이 기각한 사실이 사용자에게 보이지 않았다.
        if (e.kind === 'verify_done' && e.verdict === 'REJECTED') {
          io.stderr(`검증 기각 ${e.findingId.slice(0, 8)}`)
        }
        if (e.kind === 'gated' && e.held > 0) {
          io.stderr(`게이트: ${e.posted}개 게시, ${e.held}개 보류`)
        }
      },
    })

    /**
     * **다시 보지 않은 파일의 지적을 이어받는다.**
     *
     * 증분은 바뀐 파일만 본다. 나머지 파일의 이전 지적을 가져오지 않으면
     * **1번 커밋의 critical 이 2번 푸시로 사라져 PR 이 잘못 열린다** —
     * 게이트가 켜진 지금은 그것이 곧 사고다.
     *
     * 다시 본 파일의 옛 지적은 버린다. 새 결과가 정본이다 — 고쳤는데 옛
     * 지적이 남아 있으면 게이트가 멀쩡한 PR 을 막는다.
     */
    if (wasIncremental && lastReviewed !== undefined) {
      /**
       * **지금 PR 에 없는 파일의 지적은 이어받지 않는다.** 되돌린 파일이나 rebase 로
       * base 에 이미 들어간 파일은 PR diff 에서 빠진다 — 그 지적을 살려 두면 고칠
       * 수도 없는 것이 게이트를 막는다.
       */
      const inPr = new Set(diffForChecks.map((f) => f.path))
      const prior = activeFindings(db, lastReviewed.id)
        .map(rowToFinding)
        .filter((f) => inPr.has(f.file))
      carriedFindings = carryForward(prior, result.files)
      if (carriedFindings.length > 0) {
        io.stderr(`이전 지적 ${carriedFindings.length}개를 이어받는다 (다시 보지 않은 파일)`)
      }
    }

    /**
     * **이 PR 에 지금 살아 있는 지적.**
     *
     * 이번 런이 찾은 것 + 다시 보지 않은 파일에서 이어받은 것. 게시·게이트·
     * 워크스루는 전부 이것을 봐야 한다 — `result.findings` 만 보면 증분일 때
     * 이전 지적이 화면에서도 게이트에서도 사라진다.
     *
     * 이어받은 것은 이미 인라인으로 달려 있다. 다시 넘겨도 마커가 같아
     * **중복으로 달리지 않는다** (`postInline` 이 걸러낸다).
     */
    const liveFindings = [...carriedFindings, ...result.findings]

    // **리뷰가 실제로 돈 뒤에 센다.** `result.skipped` 면 프롬프트가 만들어지지
    // 않았으므로 learning 은 쓰이지 않았다 — 그때 세면 "Never Used" KPI 가
    // 영영 0 이 되어 쓸모없는 learning 을 찾을 수 없다.
    //
    // 이 셈이 뜻하는 것은 **리뷰 프롬프트에 들어갔다**는 것이지 모델이 그것을
    // 따랐다는 것이 아니다. 후자는 측정할 방법이 없다.
    if (result.skipped === undefined && picked.selected.length > 0) {
      recordUsage(
        db,
        picked.selected.map((l) => l.id),
      )
    }

    /**
     * Change Stack 레이어 (ADR-0020) — **여기서는 자리만 잡는다.**
     *
     * 모든 PR 에 레이어를 미리 만들면 PR 마다 모델 세션이 하나씩 더 든다. 대부분의
     * PR 은 대시보드에서 열리지 않는다. 대시보드가 열거나 다이어그램 명령이 오면
     * 그때 만든다 (`generateDeferredStack`).
     */
    if (result.skipped === undefined) {
      deferStack(db, {
        repoId,
        repoRoot: root,
        snapshotId: result.patchId,
        reviewId: result.reviewId,
        files: diffForChecks,
        prTitle: meta.title,
        prDescription: meta.body,
        ...(config.config.language !== undefined ? { language: config.config.language } : {}),
        ...(flags.model !== undefined ? { model: flags.model } : {}),
        onLog: (l) => io.stderr(l),
      })
    }

    // **미탐지 학습** (ADR-0008 §3). 사람이 짚었는데 우리가 못 잡은 것을
    // 센다 — 오탐만 학습하면 정밀도가 올라가면서 탐지율이 조용히 떨어진다.
    if (result.skipped === undefined) {
      const existing = await gh.fetchExistingComments(pr).catch(() => [])
      recordMissed(db, {
        repoId,
        comments: existing.map((c) => ({
          id: c.id,
          author: c.author ?? 'unknown',
          body: c.body,
          ...(c.path !== undefined ? { path: c.path } : {}),
          ...(c.line !== undefined ? { line: c.line } : {}),
          ...(c.inReplyToId !== undefined ? { inReplyToId: c.inReplyToId } : {}),
          ...(c.authorIsBot !== undefined ? { authorIsBot: c.authorIsBot } : {}),
        })),
        findings: liveFindings,
        // **우리 로그인을 모르면 사람 지적으로 세지 않는다.** `''` 을 넣으면
        // 우리 코멘트가 전부 미탐지로 기록된다.
        selfLogin: (await currentLogin(root)) ?? NO_SELF_LOGIN,
        onLog: (l) => io.stderr(l),
      })
    }

    // **수락 판정** (ADR-0008). 직전 리뷰의 지적이 이번 변경에서 어떻게
    // 됐는지 본다. 판정하지 못한 것은 기록하지 않는다 — `pending` 을 남기면
    // 나중에 판정될 때 두 번 세게 된다.
    recordAcceptance(db, {
      repoId,
      prNumber: meta.number,
      reviewId: result.reviewId,
      current: liveFindings.map((f) => f.fingerprint),
      reviewedFiles: result.files,
      onLog: (l) => io.stderr(l),
    })

    // 체크 결과를 받는다 — 따로 띄웠으면 그 결과를, 합쳤으면 리뷰 세션의 출력을 읽는다.
    let checks: CheckResult[] = []
    if (folded !== undefined) {
      checks = readFoldedChecks(result.extraOutputs?.[folded.key], folded.plan, checkInput, (l) =>
        io.stderr(l),
      )
      for (const issue of folded.plan.configIssues) io.stderr(`체크 설정: ${issue}`)
      if (checks.length > 0) io.stderr(`pre-merge 체크: ${summarize(checks)} (리뷰 세션에서)`)
    }
    const run = await checksRun
    if (run !== undefined) {
      checks = run.results
      // **설정 오류를 조용히 넘기지 않는다.** 돌지 않은 체크가 있으면 말한다.
      for (const issue of run.configIssues) io.stderr(`체크 설정: ${issue}`)
      if (checks.length > 0) io.stderr(`pre-merge 체크: ${summarize(checks)}`)
    }

    // 워크스루 → 인라인 → 상태 체크 순으로 올린다. 상태 체크를 마지막에 두는
    // 이유: 코멘트가 올라가기 전에 체크가 초록이면 사용자가 리뷰를 못 보고 머지한다.
    const checksSection =
      checks.length === 0
        ? ''
        : renderChecks(checks, {
            showIgnoreBox: true,
            requestedReviewersOnly: requestedReviewersOnly(config.config),
          })

    // **CI 실패를 관련 라인 옆에 놓는다** (CI/CD Pipeline Analysis).
    //
    // 로그 전체를 코멘트로 붙이면 사용자가 스크롤해서 직접 찾아야 하고, 그럴
    // 거면 CI 탭을 보면 된다. 파일·라인을 짚어야 의미가 있다.
    const failingChecks = (await gh.fetchFailingChecks?.(pr).catch(() => [])) ?? []
    const ci = ciFindings({ checks: failingChecks, files: diffForChecks, patchId: result.patchId })
    if (ci.length > 0) io.stderr(`CI 실패 ${ci.length}건을 인라인으로 옮긴다`)

    // ✨ Finishing Touches 체크박스 (ADR-0018 Part 4).
    //
    // **조건이 맞을 때만 낸다.** 보이는데 안 되면 고장으로 읽히고, 사용자는
    // 체크해 놓고 기다린다 — 미해결 지적이 없으면 Autofix 를, 실패 체크가
    // 없으면 Fix CI 를, 충돌이 없으면 충돌 해결을 내지 않는다.
    const sim = await simulateMerge({ repoRoot: root, base: baseRefFor(meta.baseRef) })
    const touchesSection = renderTouches({
      config: touchesFrom(config.config),
      hasUnresolved: liveFindings.length > 0,
      // **모르면 내지 않는다.** 조회가 실패했을 때 체크박스를 내면 눌러도
      // "실패한 체크가 없다"가 돌아온다.
      hasFailingChecks: failingChecks.some((c) => !c.own),
      hasConflicts: sim.ok && !sim.clean,
    })

    // 관련 이슈·관련 PR·제안 리뷰어는 **모델에게 묻지 않는다.** git 히스토리·
    // 이슈 목록·CODEOWNERS 는 사실이고, 사실을 물으면 그럴듯한 거짓이 온다.
    // 리뷰어 이름을 지어내면 없는 동료에게 리뷰를 요청하게 된다.
    const selfLoginForSuggest = await currentLogin(root)
    const suggestions = await gatherSuggestions({
      repoRoot: root,
      owner: pr.owner,
      repo: pr.repo,
      prNumber: pr.number,
      ...(meta.author !== undefined ? { prAuthor: meta.author } : {}),
      prTitle: meta.title,
      prBody: meta.body,
      files: result.files,
      linkedIssues: meta.linkedIssues.map((i) => i.ref),
      // **나 자신을 리뷰어로 제안하지 않는다.** `veriqo pr` 은 사용자 계정으로
      // 돌기 때문에, 이것을 안 넘기면 CODEOWNER 인 사용자가 남의 PR 에서
      // 자기 자신을 제안받는다.
      ...(selfLoginForSuggest !== undefined ? { selfLogin: selfLoginForSuggest } : {}),
      // 설정에 적힌 리뷰어 (근거 6단계 ⑥).
      configuredReviewers: configuredReviewersFrom(config.config),
      // 꺼진 섹션은 모으지 않는다 — 렌더러가 버릴 것을 위해 GitHub 을 조회하지 않는다.
      want: togglesFrom(config.config),
      listIssues: (o, r, limit) => gh.listIssues(o, r, limit),
      commitAuthors: (o, r, path) => gh.commitAuthors(o, r, path),
      currentReviewers: (o, r, n) => gh.currentReviewers(o, r, n),
      onLog: (l) => io.stderr(l),
    })

    // 제안 라벨을 설정으로 좁힌다. **렌더 전에** 한다 — 워크스루가 보여 주는
    // 목록과 실제로 붙는 목록이 달라지면 안 된다.
    const constrained = constrainLabels({
      suggested: result.walkthroughData?.suggestedLabels ?? [],
      allowed: labelRulesFrom(config.config),
      groups: exclusiveGroupsFrom(config.config),
    })
    for (const d of constrained.dropped) {
      // **조용히 버리지 않는다.** 왜 그 라벨이 안 보이는지 물어보게 된다.
      io.stderr(`라벨 \`${d.label}\` 제외 — ${d.reason}`)
    }

    const walkthroughKey = walkthroughKeyFor(result, repoId)
    const walkthrough = renderFullWalkthrough({
      reviewKey: walkthroughKey,
      ...(result.skipped !== undefined ? { skipped: result.skipped } : {}),
      findings: liveFindings,
      files: result.files,
      excludedCount: result.excluded.length,
      config: config.config,
      ...(touchesSection !== '' ? { touchesSection } : {}),
      // 모델이 만든 것(요약·다이어그램·라벨) 위에 **우리가 확인한 사실**을 얹는다.
      ...(result.walkthroughData !== undefined || Object.keys(suggestions).length > 0
        ? {
            data: {
              ...result.walkthroughData,
              ...suggestions,
              suggestedLabels: constrained.labels,
            },
          }
        : {}),
    })
    // 체크 결과를 워크스루에 붙인다. 마커는 본문에 그대로 남아 멱등성이 유지된다.
    const body = checksSection === '' ? walkthrough : `${walkthrough}\n\n${checksSection}`
    await gh.upsertWalkthrough(pr, walkthroughKey, body)

    // 라벨·리뷰어 **적용**. 기본은 둘 다 꺼져 있다 — 제안만 한다.
    // 켜 놓고 잊으면 남의 PR 에 우리가 라벨을 붙이고 리뷰어를 부르게 된다.
    if (autoApplyLabels(config.config) && constrained.labels.length > 0) {
      await gh.addLabels(pr, constrained.labels)
    }
    if (autoAssignReviewers(config.config)) {
      const logins = (suggestions.suggestedReviewers ?? []).map((r) => r.login)
      if (logins.length > 0) await gh.requestReviewers(pr, logins)
    }

    // PR 설명에 요약을 쓴다 (research/02 §1-1 — 원래 설계에 없던 패리티 항목).
    const summary = result.walkthroughData?.highLevelSummary
    if (summary !== undefined && shouldWriteSummary(config.config, meta.body)) {
      const nextBody = applySummary(meta.body, summary, config.config)
      if (nextBody !== meta.body) await gh.updatePrBody(pr, nextBody)
    }

    // 제목은 **플레이스홀더일 때만** 건드린다 — 사용자가 쓴 제목을 덮어쓰면
    // 되돌리기 번거롭다.
    if (shouldWriteTitle(config.config, meta.title) && summary !== undefined) {
      const firstLine = summary
        .split('\n')
        .find((l) => l.trim() !== '')
        ?.trim()
      if (firstLine !== undefined && gh.updatePrTitle !== undefined) {
        await gh.updatePrTitle(pr, firstLine.replace(/^[-*]\s*/, '').slice(0, 120))
      }
    }

    // `quiet` 은 낮은 심각도를 인라인에서 워크스루의 접힌 섹션으로 **옮긴다**.
    // 버리는 것이 아니므로 인라인 대상만 줄인다 (ADR-0009).
    // CI finding 을 합친다. **같은 줄이면 리뷰 쪽을 남기되 버리지 않는다** —
    // CI 가 독립적으로 같은 곳을 짚었다는 사실을 리뷰 finding 에 적는다.
    const withCi = mergeCiFindings(liveFindings, ci)
    if (withCi.suppressed > 0) {
      io.stderr(`CI 실패 ${withCi.suppressed}건이 리뷰 지적과 같은 줄이라 합쳤다`)
    }
    const { inline } = partitionByProfile(withCi.merged, profileOf(config.config))
    // diff 를 넘겨 **앵커를 미리 검증한다.** 안 넘기면 범위가 diff 밖인 지적
    // 하나가 배치 전체를 422 로 떨어뜨린다.
    const posted = await gh.postInlineComments(pr, inline, diffForChecks)
    io.stderr(`인라인: 신규 ${posted.created}개, 중복 건너뜀 ${posted.skipped}개`)
    for (const a of posted.anchorSkipped) {
      // **조용히 버리지 않는다.** 워크스루에는 남아 있다는 것도 알린다.
      io.stderr(`인라인 생략 ${a.findingId.slice(0, 8)}: ${a.reason} (워크스루에는 남아 있다)`)
    }
    for (const s of posted.suggestionsSkipped) {
      // 왜 제안이 안 붙었는지 말해 준다 — 틀린 제안보다 제안 없음이 낫지만
      // 이유를 숨기면 버그처럼 보인다.
      io.stderr(`제안 생략 ${s.findingId.slice(0, 8)}: ${s.reason}`)
    }

    // **차단 체크가 finding 보다 강하다.** `error` 모드 체크가 실패했는데
    // 상태가 초록이면 request-changes 워크플로가 무의미해진다 (ADR-0017).
    const blocking = blockingChecks(checks)
    const check =
      blocking.length > 0
        ? {
            state: 'failure' as const,
            description: `pre-merge 체크 ${blocking.length}개 실패 — ${blocking
              .map((c) => c.name)
              .join(', ')}`,
          }
        : (skippedCheck(result.skipped, liveFindings.length) ??
          decideCheck(liveFindings, {
            ...(flags.failOn !== undefined ? { failOnSeverity: flags.failOn } : {}),
          }))
    // 붙인 뒤 현재 head 를 다시 본다 — 그 사이 푸시가 들어왔을 수 있다.
    const target = statusTarget({
      reviewed: await headSha(root),
      metaHead: meta.headSha,
      currentHead: (await gh.fetchPrMeta(pr)).headSha,
    })
    // **pending 쓰기가 끝난 뒤에 최종 상태를 쓴다.** 순서가 뒤집히면 늦게
    // 도착한 `pending` 이 결과를 덮어 PR 이 영원히 대기로 남는다.
    await pendingWrite
    await gh.setStatusCheck(pr, target.sha, check)
    if (target.warning !== undefined) io.stderr(target.warning)
    const reviewedSha = target.sha

    // Request Changes Workflow (ADR-0017 Part 2). **기본은 꺼져 있다** —
    // 승인·변경요청을 자동 제출하는 것은 켜 놓고 잊으면 위험하다.
    if (requestChangesEnabled(config.config)) {
      // 승인 판정도 **우리가 리뷰한 SHA** 기준이다. `meta.headSha` 가 낡았으면
      // "이 head 를 리뷰했다"는 전제가 거짓이 된다.
      await runApprovalWorkflow({
        gh,
        pr,
        meta: { headSha: reviewedSha },
        // 이어받은 지적도 아직 살아 있다 — 승인 판정이 그것을 못 보면 안 된다.
        result: { ...result, findings: liveFindings },
        checks,
        io,
      })
    }

    // 결함이 0개일 때 **그 0 이 무엇인지** 말한다. 후보가 없었던 것과
    // 전부 기각·보류된 것은 사용자에게 전혀 다른 정보다 (ADR-0009).
    const dropped = result.rejectedCount + result.held.length
    const why =
      liveFindings.length > 0 || dropped === 0
        ? ''
        : ` — 후보 ${dropped}개가 검증에서 기각되거나 게이트에 보류됐다`
    io.stdout(
      [
        `${liveFindings.length}개 finding 게시 완료 (${check.state})${why}`,
        ...(dropped > 0
          ? [`검증 기각 ${result.verifyRejectedCount}개 · 게이트 보류 ${result.held.length}개`]
          : []),
        ...(checks.length > 0 ? [`pre-merge 체크: ${summarize(checks)}`] : []),
        `리뷰 #${result.reviewId} · $${result.usage.costUsd.toFixed(4)}${sincePush(meta.headPushedAt)}`,
      ].join('\n'),
    )
    return 0
  } catch (e) {
    /**
     * **데몬 종료로 끊긴 리뷰는 PR 에 아무것도 올리지 않는다.**
     *
     * 종료할 때 모델 세션을 끊으므로 진행 중인 리뷰는 실패로 끝난다. 그것을
     * `failure` 로 올리면 재시작 한 번이 열린 PR 전부를 막는다 — 코드에는 아무
     * 문제가 없는데. `pending` 을 그대로 두면 다음 실행이 다시 리뷰해 덮어쓴다.
     */
    if (isShuttingDown()) {
      io.stderr(`데몬 종료로 중단 — 다음 실행이 다시 리뷰한다 (${asMessage(e).slice(0, 120)})`)
      return 1
    }
    /**
     * **사람이 취소한 리뷰는 머지를 막지 않는다.** 통과로 두고 왜 리뷰하지 않았는지
     * 적는다 — 봇 PR 을 건너뛸 때와 같은 방식이다. 다음 푸시나 `@veriqo review`
     * 가 다시 리뷰한다.
     */
    if (e instanceof ReviewError && e.code === 'cancelled') {
      io.stderr('리뷰가 취소됐다')
      if (pendingPosted) {
        await pendingWrite
        await gh
          .setStatusCheck(pr, pendingSha, {
            state: 'success',
            description: '리뷰하지 않았다 — 취소됐다 (@veriqo review 로 다시 요청)',
          })
          .catch((e2) => io.stderr(`취소 상태를 달지 못했다: ${maskCredentials(asMessage(e2))}`))
      }
      return 0
    }
    /**
     * **대기 상태를 남기고 죽지 않는다.**
     *
     * `veriqo/review` 가 필수 체크면 `pending` 하나가 PR 을 영원히 묶는다.
     * 리뷰가 실패했다는 것과 리뷰가 아직 안 끝났다는 것은 다르고, 사람이
     * 구별할 수 있어야 한다.
     */
    const code = e instanceof ReviewError ? e.code : undefined
    /**
     * **한도는 체크를 통과시킨다** (research/04 §rate-limits).
     *
     * 보호된 브랜치의 머지를 막지 않는다 — 코드에는 아무 문제가 없고, PR
     * 작성자가 고칠 수 있는 것도 아니다. 주간 한도에 걸리면 해제가 며칠 뒤일
     * 수 있는데 그동안 조직 전체가 서는 것은 받아들일 수 없다.
     *
     * **대신 조용하지 않다.** 아래에서 코멘트를 올린다 — 체크만 보면 "이상
     * 없음"으로 오해하므로, 그 코멘트가 리뷰가 돌지 않았다는 권위 있는 신호다.
     */
    const limited = code === 'rate-limited'
    const retryAt = e instanceof ReviewError ? e.retryAt : undefined
    /**
     * **"볼 것이 없었다"를 `failure` 로 내지 않는다.**
     *
     * 상태 체크를 필수로 걸면 이 구별이 곧 머지 가능 여부가 된다. diff 가 비었거나
     * 경로 필터가 전부 걷어낸 PR 을 막으면 **아무도 풀 수 없다** — 고칠 결함이 없으니까.
     * 실제로 머지된 PR 에 `리뷰가 실패했다: 변경된 파일이 없다` 가 붙었다.
     *
     * 대신 **왜 통과인지 적는다.** 경로 필터가 전부 걷어낸 것과 진짜로 변경이 없는
     * 것은 다르고, 앞의 것은 리포 설정이 게이트를 비운 상태다.
     */
    const benign: Record<string, string> = {
      'no-changes': '리뷰할 변경이 없다',
      'all-filtered': '경로 필터가 변경을 전부 걷어냈다 — 리뷰한 것이 없다',
    }
    const reason = code === undefined ? undefined : benign[code]

    if (pendingPosted) {
      await pendingWrite
      /**
       *
       * 판정은 `unreviewedCheck` 가 한다 — 셋 다 통과이고 이유만 다르다.
       */
      await gh
        .setStatusCheck(
          pr,
          pendingSha,
          unreviewedCheck({
            limited,
            ...(reason !== undefined ? { benignReason: reason } : {}),
            ...(retryAt !== undefined ? { retryAt } : {}),
          }),
        )
        // 여기서 또 던지면 원래 오류가 가려진다 — 그쪽이 훨씬 중요하다.
        .catch((e2) => io.stderr(`대기 상태를 걷어내지 못했다: ${maskCredentials(asMessage(e2))}`))
    }

    /**
     * 한도 코멘트를 올린다.
     *
     * 체크를 통과시키므로 **이 코멘트가 유일한 신호다.** 렌더러는 예전부터
     * 있었는데 아무도 부르지 않았다 — 한도에 걸린 PR 은 조용히 통과했다는 뜻이다.
     *
     * 워크스루 자리를 쓴다(같은 마커). 리뷰가 나중에 성공하면 그 워크스루가
     * 이 코멘트를 **덮어쓴다** — 한도 안내가 낡은 채로 남지 않는다.
     */
    /**
     * **엔진 오류도 코멘트로 알린다.**
     *
     * 체크를 통과시키므로 이 코멘트가 유일한 신호다. 한도 초과와 같은 처리다 —
     * 다른 것은 "기다리면 풀린다"가 아니라 "다음 푸시에 다시 본다"라는 점이다.
     */
    if (!limited && reason === undefined && pendingPosted) {
      const key = `${repoId}:engine-error:${meta.headSha}`
      await gh
        .upsertWalkthrough(
          pr,
          key,
          renderReviewFailedComment({ reviewKey: key, detail: asMessage(e).slice(0, 500) }),
        )
        .catch((e2) =>
          io.stderr(`엔진 오류 코멘트를 올리지 못했다: ${maskCredentials(asMessage(e2))}`),
        )
    }

    if (limited) {
      /**
       * 마커 키는 **일관성만 있으면 된다.**
       *
       * 진짜 `reviewKey` 는 patchId·configHash 로 만드는데, 여기서는 그것을
       * 재구성할 수 없고 재구성할 이유도 없다. `upsertWalkthrough` 는 마커가
       * **있는지**로 기존 코멘트를 찾고 키는 본문과의 일치만 검사한다 —
       * 나중에 진짜 워크스루가 이 코멘트를 덮어쓴다.
       */
      const key = `${repoId}:rate-limit:${meta.headSha}`
      await gh
        .upsertWalkthrough(
          pr,
          key,
          renderRateLimitComment({
            reviewKey: key,
            detail: asMessage(e),
            ...(retryAt !== undefined
              ? { retryAfter: new Date(retryAt * 1000).toLocaleString('ko-KR') }
              : {}),
          }),
        )
        .catch((e2) => io.stderr(`한도 코멘트를 올리지 못했다: ${maskCredentials(asMessage(e2))}`))
    }
    throw e
  } finally {
    closeDb(db)
  }
}

/**
 * 리뷰하지 못했을 때의 상태 체크. **전부 통과다.**
 *
 * 세 경우가 있고 셋 다 작성자가 고칠 수 없다.
 *
 * - **한도 초과**: 기다리면 풀린다 (research/04 §rate-limits)
 * - **볼 것이 없었다**: 변경이 없거나 경로 필터가 전부 걷어냈다. 막으면 **아무도 풀 수 없다**
 * - **엔진 오류**: 모델이 답을 내지 않았거나 세션이 죽었다. 코드의 결함이 아니다
 *
 * 마지막 경우가 예전에는 `failure` 였다. 실측으로 남의 조직 PR 에 빨간 X 가 올라갔고
 * (rocket-console#468: 26분 돌고 두 번 다 JSON 을 내지 않았다), 작성자가 처음 본
 * Veriqo 신호가 그것이었다. **대신 조용하지 않다** — 엔진 오류도 코멘트를 남긴다.
 */
export function unreviewedCheck(input: {
  limited: boolean
  /** 볼 것이 없었던 이유 (`no-changes`·`all-filtered`) */
  benignReason?: string
  /** 한도 해제 시각 (epoch 초) */
  retryAt?: number
}): { state: 'success'; description: string } {
  if (input.limited) {
    const when =
      input.retryAt === undefined
        ? ''
        : ` (${new Date(input.retryAt * 1000).toLocaleString('ko-KR')} 해제)`
    return { state: 'success', description: `한도 초과로 리뷰하지 못했다 — 코멘트를 보라${when}` }
  }
  if (input.benignReason !== undefined) {
    return { state: 'success', description: input.benignReason.slice(0, 140) }
  }
  return {
    state: 'success',
    description: '리뷰하지 못했다 — 엔진 오류 (코멘트를 보라 · 다음 푸시에 다시 본다)',
  }
}

/**
 * 체크 판정 캐시를 DB 에 붙인다.
 *
 * **실패가 리뷰를 막지 않는다.** 리뷰가 먼저 실패해 DB 가 닫힌 뒤에 저장이 불릴 수
 * 있는데, 거기서 던지면 아무도 받지 않는 거부가 되어 데몬이 죽는다 — 캐시를 못 남길 뿐이다.
 */
function verdictCache(db: ReturnType<typeof openDb>, io: CommandIo): CheckCache {
  return {
    load: (key) => {
      try {
        return loadCheckVerdict(db, key) as CheckResult | undefined
      } catch {
        return undefined
      }
    },
    save: (key, result) => {
      try {
        saveCheckVerdict(db, key, result)
      } catch (e) {
        io.stderr(`체크 판정을 남기지 못했다: ${asMessage(e)}`)
      }
    },
  }
}

/**
 * 푸시부터 지금까지. **이것이 사용자가 겪는 시간이다.**
 *
 * 리뷰 행 기준 시간만 로그에 남기면 자리 대기와 게이팅이 빠져 실제보다 짧게 보인다 —
 * 실측으로 9.2분 대 18분이었고, 그 때문에 "병목이 없다"고 잘못 판단했다.
 */
function sincePush(pushedAt: number | undefined): string {
  if (pushedAt === undefined) return ''
  const mins = (Date.now() / 1000 - pushedAt) / 60
  return ` · 푸시로부터 ${mins.toFixed(1)}분`
}

/** 오류에서 사람이 읽을 한 줄을 뽑는다 */
function asMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/**
 * 승인 요건을 평가하고 제출한다 (ADR-0017 Part 2).
 *
 * **제출 직전에 HEAD 를 다시 확인한다.** 요건을 평가하는 동안 새 커밋이
 * 들어오면 우리가 승인하는 것은 보지 않은 코드다.
 *
 * 보류할 때는 **이유와 다음 행동**을 남긴다. 승인이 안 된 이유를 모르면
 * 사용자는 워크플로를 끈다.
 */
async function runApprovalWorkflow(input: {
  gh: GithubAdapter
  pr: PrRef
  meta: { headSha: string }
  result: { findings: readonly Finding[] }
  checks: readonly CheckResult[]
  io: CommandIo
}): Promise<void> {
  const { gh, pr, io } = input
  const unresolved = (await gh.countUnresolvedThreads?.(pr)) ?? 0

  const decision = evaluateApproval({
    headSha: input.meta.headSha,
    // 방금 이 head 를 리뷰했다.
    reviewedShas: [input.meta.headSha],
    lastRunStatus: 'success',
    unresolvedThreads: unresolved,
    checks: input.checks,
  })

  if (!decision.approve) {
    io.stderr(holdMessage(decision.hold))
    // 실행 가능한 지적이 있으면 변경을 요청한다. 보류 사유만으로는 작성자가
    // 무엇을 고쳐야 할지 모른다.
    if (input.result.findings.length > 0 && gh.requestChanges !== undefined) {
      await gh.requestChanges(
        pr,
        [
          `해결이 필요한 지적 ${input.result.findings.length}개가 있다.`,
          '',
          holdMessage(decision.hold),
        ].join('\n'),
      )
    }
    return
  }

  // **제출 직전 재확인.** 그 사이 새 커밋이 들어왔으면 승인하지 않는다.
  const fresh = await gh.fetchPrMeta(pr)
  const changed = confirmHead(input.meta.headSha, fresh.headSha)
  if (changed !== undefined) {
    io.stderr(holdMessage('head_changed'))
    return
  }

  await gh.approvePr?.(pr, '승인 요건을 전부 충족했다.')
  io.stderr('승인 제출')
}

/** 번호 또는 URL 을 PR 참조로 바꾼다 */
async function resolvePr(target: string, repoId: string): Promise<PrRef> {
  const fromUrl = parsePrUrl(target)
  if (fromUrl !== undefined) return fromUrl

  const num = Number.parseInt(target, 10)
  if (!Number.isInteger(num) || num < 1) {
    throw new ReviewError(`PR 번호나 URL 이어야 한다: ${target}`)
  }
  const or = ownerRepoFrom(repoId)
  if (or === undefined) {
    throw new ReviewError(
      `리포 식별자에서 owner/repo 를 뽑을 수 없다 (${repoId}). PR URL 을 직접 주라`,
    )
  }
  return { ...or, number: num }
}

export type StatusTarget = { sha: string; warning?: string }

/**
 * 상태 체크를 **어느 커밋에 붙일지** 정한다.
 *
 * `meta.headSha` 를 그대로 쓰면 안 된다. 푸시 직후에 돌리면 GitHub 이 아직
 * 이전 SHA 를 돌려주는 일이 있고, 그러면 **새 코드를 리뷰하고 옛 커밋에
 * 라벨을 붙이게 된다.**
 *
 * 실물 검증(acme/veriqo-gate-check#1)에서 정확히 이것이 났다: 고친
 * 코드를 리뷰해 `success` 를 냈는데 그 성공이 **옛 SHA 의 `failure` 를
 * 덮었고**, PR 의 현재 head 에는 체크가 없어 계속 차단됐다. 화면에는 초록이
 * 하나도 없고 머지는 막혀 있는데 CLI 는 "success 게시"라고 말했다.
 *
 * 우리가 본 것은 **로컬 워킹 트리**다. 그러니 로컬 HEAD 가 정답이다.
 * 그것이 PR 의 현재 head 가 아니면 체크는 게이팅하지 못하므로 그렇다고 말한다 —
 * 조용히 두면 사용자는 초록을 보고 머지된다고 믿는다.
 */
/**
 * 워크스루 마커의 키.
 *
 * **건너뛴 리뷰는 `reviewKey` 가 비어 있다** — 리뷰 행을 만들지 않으므로.
 * 빈 키로는 마커가 성립하지 않아 `upsertWalkthrough` 가 던졌고, 문서만 바뀐
 * PR 이 전부 "리뷰 실패"로 막혔다 (실측: auth-api#76, infra#66). 키는
 * **일관성만 있으면 된다** — 한도 코멘트와 같은 방식이다.
 */
export function walkthroughKeyFor(
  result: { reviewKey: string; patchId: string },
  repoId: string,
): string {
  return result.reviewKey !== '' ? result.reviewKey : `${repoId}:skipped:${result.patchId}`
}

/**
 * 건너뛴 리뷰의 상태 체크. **"결함 없음"이라 하지 않는다** — 본 것이 없다.
 *
 * 이어받은 지적이 살아 있으면 건너뛰었어도 그것으로 판정해야 하므로 비운다.
 */
export function skippedCheck(
  skipped: string | undefined,
  liveCount: number,
): { state: 'success'; description: string } | undefined {
  if (skipped === undefined || liveCount > 0) return undefined
  return { state: 'success', description: `리뷰 건너뜀 — ${skipped}`.slice(0, 140) }
}

export function statusTarget(input: {
  /** 우리가 diff 를 뜬 로컬 HEAD */
  reviewed: string | undefined
  /** 리뷰 시작 시점에 읽은 PR head */
  metaHead: string
  /** 게시 직전에 다시 읽은 PR head */
  currentHead: string
}): StatusTarget {
  // git 을 못 읽으면 추측하지 않는다 — 시작 시점 값이 그나마 근거가 있다.
  const sha = input.reviewed ?? input.metaHead
  if (sha === input.currentHead) return { sha }
  return {
    sha,
    warning:
      `⚠️ 상태 체크는 ${sha.slice(0, 8)} 에 붙었는데 PR 의 현재 head 는 ` +
      `${input.currentHead.slice(0, 8)} 다 — 이 체크는 현재 커밋을 게이팅하지 않는다. ` +
      '새 커밋을 다시 리뷰하라.',
  }
}
