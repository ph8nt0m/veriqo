import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { canBlockMerge, preMergeFrom } from '@veriqo/checks'
import { loadConfig } from '@veriqo/config'
import {
  AppTokens,
  appCredentialsFrom,
  baseRefFor,
  defaultWorkspaceRoot,
  detectPushCluster,
  type GatingConfig,
  GithubAdapter,
  gatingFrom,
  isDraining,
  isLocked,
  listOrgOpenPrs,
  maskCredentials,
  type OrgPr,
  preparePrWorktree,
  prLockKey,
  providerFromEnv,
  prunePrWorktrees,
  ReviewError,
  repoLockKey,
  SEARCH_PAGE,
  Semaphore,
  shouldReview,
  skipReason,
  supersedeReview,
  sweepLeftoversUnder,
  syncMergeQueue,
  validateOrg,
  withQueuePriority,
  withRepoLock,
} from '@veriqo/core'
import {
  activeFindings,
  closeDb,
  dataDir,
  findLastReviewed,
  getPrState,
  openDb,
  setPrState,
} from '@veriqo/store'
import { postCommand, skippedCheck } from './post-command.js'
import { autoReviewBlocked, sweepPrCommands } from './pr-command-runner.js'
import type { CommandIo } from './review-command.js'
import { currentLogin, type PrState } from './watch-command.js'

/**
 * `veriqo watch --org <조직>` — 조직 전체의 PR 을 감시한다 (ADR-0013).
 *
 * 리포 하나짜리 `watch` 와 다른 점 셋:
 * - **발견**: 로컬 원격이 아니라 조직에서 리포·PR 을 찾는다. 새 리포가 생기면
 *   설정을 고치지 않아도 다음 회차에 들어온다
 * - **체크아웃**: 관리 클론에 PR head 를 받아 온다. 사용자가 리포를 미리
 *   클론해 둘 필요가 없다
 * - **설정**: 리포마다 자기 `.coderabbit.yaml` 을 읽는다. 조직 하나의 설정을
 *   전부에 적용하면 리포별 path_instructions 가 무의미해진다
 */

export type OrgWatchFlags = {
  org: string
  /** 클론을 둘 루트. 기본은 데이터 디렉터리 아래 `repos/` */
  workspace?: string
  intervalSeconds?: number
  once?: boolean
  maxIterations?: number
  includeDraft?: boolean
  includeBots?: boolean
  onlyAuthors?: string[]
  /** 이 리포만 본다. 이름 정확 일치 */
  onlyRepos?: string[]
  /** 이 PR 을 회차의 첫 자리에 놓는다. 웹훅이 가리킨 PR 이다 */
  preferPr?: number
  dryRun?: boolean
  failOn?: 'critical' | 'major' | 'minor'
  noCommands?: boolean
  selfLogin?: string
  /** 한 회차에 리뷰할 최대 PR 수. 조직이 크면 한 번에 다 돌리면 안 된다 */
  maxPerCycle?: number
  /** 이 프로세스 전체에서 동시에 리뷰할 PR 수 */
  concurrentReviews?: number
}

export const DEFAULT_MAX_PER_CYCLE = 5

/**
 * 동시에 리뷰할 **PR 수** 상한 — **이 프로세스 전체에서** 하나다.
 *
 * 예전에는 감시 한 회차마다 상한을 새로 만들었다. 데몬은 웹훅 하나마다 회차를 따로
 * 돌리므로 상한이 웹훅 수만큼 늘어났다 — 3으로 적어 두고 실제로는 4개가 동시에 돌았다.
 *
 * `claude` 는 3 이다. **돈과 기계** 때문이다 — 리뷰 하나가 10분에 $10 쯤이고 각
 * 리뷰가 내부적으로 `claude` 를 여러 개 띄운다.
 *
 * Devin 은 8 이다. 무료라 돈이 아니라 **계정의 세션 자리**가 한도인데, 그것은
 * `DEVIN_SLOTS` 가 따로 묶는다. PR 을 더 들여도 세션 자리는 먼저 줄 선 PR 이 먼저
 * 받으므로(`withQueuePriority`) 앞 PR 이 늦어지지 않고, 뒤 PR 은 그동안 작업 트리
 * 준비·정적분석처럼 모델이 필요 없는 일을 먼저 끝내 둔다.
 *
 * ## 6 → 8 인 근거 (실측, 2026-09-22 21:50~22:14 · 30초 간격 표본 49개)
 *
 * - PR 자리가 6/6 으로 찬 시간: **53%**
 * - 그중 **Devin 자리는 남아 있던 시간: 37%** — PR 상한만 막고 모델은 놀았다
 * - Devin 대기열: 평균 0.0 · 최대 1 — 세션 자리는 병목이 아니었다
 * - 리뷰 한 건이 쓰는 Devin 세션: **1.18개** → 8자리는 PR 6.8건을 감당한다
 *
 * 그 24분 동안 1분 넘게 기다린 15건의 중앙값이 14.5분·최대 27.1분이었고, 전부
 * **PR 자리** 때문이었다 (앞 리뷰 대기는 3건뿐).
 *
 * **요청량은 늘지 않는다.** 모델을 부르는 수는 `DEVIN_SLOTS`(8)가 그대로 막는다.
 * 늘어나는 것은 모델을 기다리는 동안 준비를 마쳐 두는 PR 수뿐이다.
 */
export function defaultConcurrentReviews(env: Record<string, string | undefined>): number {
  try {
    return providerFromEnv(env).kind === 'devin' ? 8 : 3
  } catch {
    // 설정이 깨졌으면 리뷰가 어차피 실패한다. 상한은 보수적인 쪽으로 둔다.
    return 3
  }
}

const reviewPools = new Map<number, Semaphore>()

/** 한도별로 하나 — 웹훅 회차와 폴링 회차가 **같은 자리**를 나눠 쓴다 */
function reviewPool(limit: number): Semaphore {
  let pool = reviewPools.get(limit)
  if (pool === undefined) {
    pool = new Semaphore(limit)
    reviewPools.set(limit, pool)
  }
  return pool
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/**
 * 이보다 오래 기다렸으면 로그에 남긴다.
 *
 * 매번 찍으면 소음이고, 안 찍으면 **대기 병목이 안 보인다.** 실측으로 푸시부터
 * 게시까지 p90 이 55분인데 그 대부분이 대기였고, 로그에 단서가 하나도 없어서
 * DB 를 추론해 찾아야 했다 (2026-09-22).
 */
export const WAIT_LOG_MS = 60_000

/**
 * PR 별로 **줄에 선 회차 수** — 이 프로세스 전체에서 하나다.
 *
 * 데몬은 웹훅 하나마다 회차를 따로 돌린다. 같은 PR 에 웹훅이 여러 번 오면 회차가
 * 겹쳐 쌓여 전부 PR 락 뒤에 줄을 서는데, 뒤에 선 것들은 아무것도 더 하지 않는다 —
 * `preparePrWorktree` 가 매번 최신 head 를 fetch 하므로 먼저 선 회차가 새 푸시까지
 * 본다. 실측으로 acme-chat#124 가 그렇게 32분을 기다렸다 (2026-09-22).
 */
const pendingRounds = new Map<string, number>()

/** `owner/repo#number` — 로그와 상태 키에 쓴다 */
export function prKey(pr: OrgPr): string {
  return `${pr.owner}/${pr.repo}#${pr.number}`
}

/**
 * 이 PR 을 이번 회차에 리뷰할 것인가.
 *
 * 순서는 **싼 것부터**다. 게이팅이 거르는 것을 위해 클론하지 않는다.
 */
/**
 * 영영 리뷰하지 않을 PR 에 **통과를 보고한다.**
 *
 * `veriqo/review` 를 필수 체크로 걸어 두면, 보고하지 않은 PR 은 GitHub 이
 * 무한정 기다린다. 그런데 우리가 안 보기로 한 PR 은 **리뷰가 올 리가 없다** —
 * 아무도 그것을 풀 수 없고, 고칠 결함도 없다. 게이트를 켜자 dependabot PR 이
 * 실제로 그렇게 묶였다.
 *
 * 남는 선택지는 둘뿐이다: 통과를 보고하거나, 사람이 매번 우회하거나.
 * **후자는 게이트를 무시하는 습관을 만든다** — 우회가 일상이 되면 진짜 차단도
 * 같이 우회된다. 그래서 통과를 보고하되 **왜 통과인지 적는다.** "지적할 결함을
 * 찾지 못했다"와 "리뷰하지 않았다"가 화면에서 구별되어야 한다.
 *
 * 실패해도 던지지 않는다. 상태 하나를 못 달았다고 감시 루프가 멈추면, 그
 * 회차의 다른 PR 들이 통째로 리뷰되지 않는다.
 */
async function reportSkipped(
  pr: OrgPr,
  reason: string,
  io: CommandIo,
  dryRun: boolean,
): Promise<void> {
  try {
    const gh = statusWriter(pr, io, dryRun)
    await gh.setStatusCheck({ owner: pr.owner, repo: pr.repo, number: pr.number }, pr.headSha, {
      state: 'success',
      description: `리뷰하지 않았다 — ${reason}`,
    })
  } catch (e) {
    io.stderr(
      `${prKey(pr)} 건너뜀 상태를 달지 못했다: ${maskCredentials(
        e instanceof Error ? e.message : String(e),
      )}`,
    )
  }
}

/** 상태 체크를 **리뷰 없이** 다는 어댑터. App 자격증명이 있으면 App 명의다 */
function statusWriter(pr: OrgPr, io: CommandIo, dryRun: boolean): GithubAdapter {
  const appCreds = appCredentialsFrom(process.env)
  return new GithubAdapter({
    // 상태 체크는 `gh api` 만 쓴다. cwd 는 리포와 무관해도 된다.
    repoRoot: process.cwd(),
    ...(dryRun ? { dryRun: true } : {}),
    ...(appCreds !== undefined
      ? { appToken: () => new AppTokens(appCreds).for(pr.owner).token() }
      : {}),
    onLog: (l) => io.stderr(`게시: ${l}`),
  })
}

/**
 * 리뷰 자리를 기다리지 않고 통과를 먼저 보고할 이유. 없으면 undefined.
 *
 * 리뷰가 모델을 부르기 전에 건너뛸 PR(`skipReason` — 문서·락파일만 바뀐 것)만
 * 해당한다. 판정을 리뷰와 **같은 함수**로 해야 둘이 갈라지지 않는다.
 */
export function earlyPassReason(pr: OrgPr): string | undefined {
  if (pr.changedPaths === undefined || pr.changedPaths.length === 0) return undefined
  return skipReason(pr.changedPaths)
}

export type EarlyPassDeps = {
  /** 사람이 이 PR 의 리뷰를 멈췄나. 멈췄으면 그 이유 */
  paused: (pr: OrgPr) => string | undefined
  /** 이 PR 이 바꾼 파일에 이전 리뷰의 지적이 살아 있나 */
  carried: (pr: OrgPr) => boolean
  /** head 에 이미 달린 우리 상태 */
  ourStatus: (pr: OrgPr) => Promise<'success' | 'failure' | 'pending' | undefined>
  /** head 커밋의 설정에 머지를 막는 체크가 있나 */
  configBlocks: (pr: OrgPr) => Promise<boolean>
  post: (pr: OrgPr, check: { state: 'success'; description: string }) => Promise<void>
  log: (line: string) => void
}

/**
 * 문서만 바뀐 PR 에 **리뷰 자리를 기다리지 않고** 통과를 먼저 보고한다.
 *
 * 그런 PR 의 판정은 리뷰 전에 이미 정해져 있다 — `runReview` 가 모델을 부르기 전에
 * 건너뛰고 `리뷰 건너뜀 — 문서만 변경되었다` 를 단다. 그런데 그 한 줄이 **리뷰 자리가
 * 난 뒤에야** 나갔다. 자리는 수십 분짜리 리뷰들이 쥐고 있고, 웹훅 회차는 리포에서
 * 번호가 가장 작은 PR 하나만 고르므로 새 PR 은 뒤로 밀린다. 실측(acme-handbook 문서
 * 전용 PR 30건, 2026-09-21): 게시까지 중앙값 13분·최대 91분이었고 18건은 그 전에
 * 관리자 우회로 머지됐다. `veriqo/review` 가 필수 체크면 그동안 PR 이 막혀 있다.
 *
 * 워크스루와 pre-merge 체크는 그대로 제 차례에 돈다. 앞당기는 것은 **이미 정해진 상태
 * 한 줄**뿐이고, 리뷰가 다는 것과 같은 `skippedCheck` 로 만든다. 리뷰가 끝나면 그쪽
 * 상태가 이것을 덮는다.
 *
 * **판정이 달라질 수 있으면 앞당기지 않는다:**
 * - 변경 파일을 전부 모른다 (`changedPaths` 가 없다)
 * - 사람이 리뷰를 멈췄다
 * - 이 파일들에 이전 리뷰의 지적이 살아 있다 — 리뷰는 그 지적으로 판정한다
 * - 우리 상태가 이미 달려 있다 — 덮지 않는다
 * - 그 커밋의 설정에 머지를 막는 체크(`error` 모드)가 있다 — 체크 판정이 먼저다
 *
 * 한 PR 의 실패가 나머지를 막지 않는다. 못 달면 리뷰 차례에 달린다.
 */
export async function passDocsOnlyEarly(prs: readonly OrgPr[], deps: EarlyPassDeps): Promise<void> {
  for (const pr of prs) {
    const reason = earlyPassReason(pr)
    if (reason === undefined) continue
    const key = prKey(pr)
    try {
      if (deps.paused(pr) !== undefined) continue
      if (deps.carried(pr)) {
        deps.log(`${key} ${reason} — 이전 지적이 살아 있어 리뷰 차례에 판정한다`)
        continue
      }
      if ((await deps.ourStatus(pr)) !== undefined) continue
      if (await deps.configBlocks(pr)) {
        deps.log(`${key} ${reason} — 머지를 막는 체크가 설정돼 있어 리뷰 차례에 판정한다`)
        continue
      }
      const check = skippedCheck(reason, 0)
      if (check === undefined) continue
      await deps.post(pr, check)
      deps.log(`${key} ${reason} — 리뷰 자리를 기다리지 않고 통과를 먼저 보고했다`)
    } catch (e) {
      deps.log(
        `${key} 통과를 먼저 보고하지 못했다 — 리뷰 차례에 단다: ${maskCredentials(
          e instanceof Error ? e.message : String(e),
        )}`,
      )
    }
  }
}

/** `passDocsOnlyEarly` 의 실제 의존성 */
function earlyPassDeps(deps: {
  db: ReturnType<typeof openDb>
  workspace: string
  io: CommandIo
  dryRun: boolean
}): EarlyPassDeps {
  const repoId = (pr: OrgPr) => `github.com/${pr.owner}/${pr.repo}`
  // 읽기는 목록 조회와 같은 `gh` 인증으로 한다. 쓰기만 App 명의다 — 필수 체크가
  // App 을 지정해 두면 다른 명의의 상태는 체크를 채우지 못한다.
  const reader = new GithubAdapter({ repoRoot: process.cwd() })
  return {
    paused: (pr) => autoReviewBlocked(deps.db, repoId(pr), pr.number),
    carried: (pr) => {
      const last = findLastReviewed(deps.db, repoId(pr), pr.number)
      if (last === undefined) return false
      const paths = new Set(pr.changedPaths ?? [])
      return activeFindings(deps.db, last.id).some((f) => paths.has(f.file))
    },
    ourStatus: (pr) => reader.fetchOurStatus(pr.owner, pr.repo, pr.headSha),
    configBlocks: async (pr) => {
      const repoFile = await reader.fetchConfigFileAt(pr.owner, pr.repo, pr.headSha)
      const config = await loadConfig({ repoRoot: deps.workspace, repoFile })
      return canBlockMerge(preMergeFrom(config.config))
    },
    post: (pr, check) =>
      statusWriter(pr, deps.io, deps.dryRun).setStatusCheck(
        { owner: pr.owner, repo: pr.repo, number: pr.number },
        pr.headSha,
        check,
      ),
    log: (l) => deps.io.stderr(l),
  }
}

/**
 * DB 에 적힌 "끝낸 head" 를 메모리 상태에 채운다.
 *
 * 메모리에 이미 있거나 head 가 달라졌으면 건드리지 않는다 — 새 푸시는 리뷰해야
 * 한다. 처음 보는 PR 에만 채우므로 건너뜀 알림(`prev === undefined`)도 그대로다:
 * 끝낸 적이 있는 PR 은 게이팅에 걸린 적이 없다.
 */
export function seedWatchedHeads(
  prs: readonly OrgPr[],
  state: Map<string, PrState>,
  saved: (pr: OrgPr) => string | null | undefined,
): void {
  for (const pr of prs) {
    const key = prKey(pr)
    if (state.has(key)) continue
    if (saved(pr) !== pr.headSha) continue
    state.set(key, { pushTimes: [], lastSeenHead: pr.headSha, reviewedHead: pr.headSha })
  }
}

export function planCycle(
  prs: readonly OrgPr[],
  state: Map<string, PrState>,
  gating: GatingConfig,
  now: number,
  maxPerCycle: number,
  /**
   * 이 PR 번호를 **먼저** 집는다. 웹훅이 가리킨 PR 이다.
   *
   * 웹훅은 회차 한도 1로 돈다 — 한 번의 푸시가 여러 리뷰를 유발하지 않게 하려는
   * 것이다. 그런데 같은 리포에 리뷰할 PR 이 여럿이면 **웹훅이 가리킨 PR 이 아닌
   * 다른 PR** 이 그 한 자리를 가져간다. 그러면 방금 푸시한 PR 은 다음 폴링
   * (900초)까지 밀린다. 실측으로 오늘 27건이 그렇게 밀렸다 (2026-09-22).
   */
  preferPr?: number,
): {
  review: OrgPr[]
  /** 리뷰할 차례가 된 PR 전부 — 한 회차 한도로 자르기 전이다 */
  due: OrgPr[]
  skipped: Array<{ pr: OrgPr; reason: string; permanent: boolean }>
} {
  const review: OrgPr[] = []
  const skipped: Array<{ pr: OrgPr; reason: string; permanent: boolean }> = []

  for (const pr of prs) {
    const key = prKey(pr)
    const prev = state.get(key)
    const st: PrState = prev ?? { pushTimes: [], lastSeenHead: pr.headSha }

    // **첫 관측은 푸시로 세지 않는다.** watch 를 켠 시점에 이미 있던 PR 이
    // 클러스터로 오인되면 안 된다.
    if (prev !== undefined && prev.lastSeenHead !== pr.headSha) {
      st.pushTimes = [...st.pushTimes, now]
    }
    st.lastSeenHead = pr.headSha
    state.set(key, st)

    const decision = shouldReview(pr, gating)
    if (!decision.review) {
      // 매 회차 같은 이유를 반복하지 않는다 — 처음 볼 때만 알린다.
      if (prev === undefined) {
        skipped.push({ pr, reason: decision.reason, permanent: decision.permanent })
      }
      continue
    }
    if (st.reviewedHead === pr.headSha) continue

    const cluster = detectPushCluster(st.pushTimes, now)
    if (cluster.clustered) {
      // **일시적이다.** 푸시가 멈추면 리뷰한다 — 통과를 보고하면 안 된다.
      skipped.push({
        pr,
        reason: `5분 내 푸시 ${cluster.recentCount}회 — 멈추면 리뷰한다`,
        permanent: false,
      })
      continue
    }
    review.push(pr)
  }

  // 웹훅이 가리킨 PR 을 앞으로 옮긴다. 나머지 순서는 그대로 둔다.
  if (preferPr !== undefined) {
    const at = review.findIndex((pr) => pr.number === preferPr)
    if (at > 0) review.unshift(...review.splice(at, 1))
  }

  // **한 회차 한도를 둔다.** 조직이 크면 첫 회차에 25개가 한꺼번에 돌아
  // 쿼터를 다 태운다. 나머지는 다음 회차로 넘어간다.
  return { review: review.slice(0, maxPerCycle), due: review, skipped }
}

export async function orgWatchCommand(flags: OrgWatchFlags, io: CommandIo): Promise<number> {
  const invalid = validateOrg(flags.org)
  if (invalid !== undefined) {
    io.stderr(invalid)
    return 2
  }
  const org = flags.org.trim()
  const workspace = flags.workspace ?? defaultWorkspaceRoot(dataDir())
  const intervalMs = (flags.intervalSeconds ?? 60) * 1000
  const maxPerCycle = flags.maxPerCycle ?? DEFAULT_MAX_PER_CYCLE
  const concurrentReviews = flags.concurrentReviews ?? defaultConcurrentReviews(process.env)
  // 이 클론들에서 일한 모델 세션이 버리고 간 프로세스를 세션이 끝날 때 정리한다.
  await sweepLeftoversUnder(workspace)

  const commandsOn = flags.noCommands !== true
  const selfLogin = flags.selfLogin ?? (commandsOn ? await currentLogin(process.cwd()) : undefined)
  if (commandsOn && selfLogin === undefined) {
    io.stderr('gh 로그인 이름을 알 수 없어 명령 감지를 끈다 (`gh auth status` 를 확인하라)')
  }

  const onlyRepos = new Set(flags.onlyRepos ?? [])
  const state = new Map<string, PrState>()
  const db = openDb()

  /**
   * **`once` 면 간격을 말하지 않는다.**
   *
   * 데몬은 이 명령을 `once: true` 로 부르고 주기는 자기가 잡는다 (DB 의
   * `intervalSeconds`). 그런데 여기서 쓰지도 않는 기본값 60초를 찍고 있어서,
   * 대시보드에서 120초로 설정해도 로그가 "60초 간격"이라고 말했다 — 설정이
   * 안 먹은 것처럼 보인다. 실제로 그렇게 오해했다.
   */
  io.stderr(
    startLine({
      org,
      ...(flags.once === true ? { once: true } : {}),
      maxPerCycle,
      intervalSeconds: intervalMs / 1000,
      ...(flags.failOn !== undefined ? { failOn: flags.failOn } : {}),
      ...(flags.dryRun === true ? { dryRun: true } : {}),
    }),
  )
  io.stderr(`클론 위치: ${workspace}`)

  let iterations = 0
  try {
    for (;;) {
      iterations += 1
      try {
        const all = await listOrgOpenPrs(org)
        const prs = onlyRepos.size === 0 ? all : all.filter((p) => onlyRepos.has(p.repo))
        io.stderr(`열린 PR ${prs.length}개 (리포 ${new Set(prs.map((p) => p.repo)).size}개)`)

        // 닫힌 PR 의 작업 트리를 치운다. **조직 전체를 본 회차에서만** 한다 — 웹훅
        // 회차는 리포 하나만 보므로 나머지 PR 이 닫힌 것처럼 보인다.
        // 목록이 한 페이지를 꽉 채웠으면 잘렸을 수 있다 — 열린 PR 을 닫힌 것으로 보지 않게 건너뛴다.
        if (onlyRepos.size === 0 && flags.dryRun !== true && all.length < SEARCH_PAGE) {
          await pruneClosedWorktrees(workspace, org, all, io)
        }

        // 명령을 **리뷰보다 먼저** 본다. 같은 회차에 pause 가 들어왔는데 리뷰를
        // 먼저 돌리면 사용자가 멈추라고 한 뒤에 한 번 더 돈다.
        if (commandsOn && selfLogin !== undefined) {
          await sweepAll(prs, { db, selfLogin, workspace, io, dryRun: flags.dryRun === true })
        }

        // 머지 큐를 **리뷰보다 먼저** 본다 (ADR-0013). 큐에 선 합성 커밋은
        // 우리 체크가 없으면 영원히 막힌다 — 리뷰 한 회차를 기다리게 하면
        // 그만큼 큐가 선다. 리뷰를 다시 돌리지는 않는다.
        await sweepMergeQueues(prs, { io, dryRun: flags.dryRun === true })

        // 게이팅은 **리포별 설정**으로 판단해야 하는데, 설정을 읽으려면 클론이
        // 있어야 한다. 클론 없이 판단 가능한 것(draft·봇·작성자)을 먼저 걸러
        // 불필요한 클론을 막고, 라벨·브랜치 게이팅은 클론 뒤에 다시 본다.
        const baseGating: GatingConfig = {
          ...(flags.includeDraft === true ? { includeDraft: true } : {}),
          ...(flags.includeBots === true ? { includeBots: true } : {}),
          ...(flags.onlyAuthors !== undefined ? { onlyAuthors: flags.onlyAuthors } : {}),
        }
        // **재시작해도 끝낸 head 를 다시 처리하지 않는다.** 기록은 DB 에 있다.
        seedWatchedHeads(
          prs,
          state,
          (pr) => getPrState(db, `github.com/${pr.owner}/${pr.repo}`, pr.number)?.watchedHeadSha,
        )
        const plan = planCycle(prs, state, baseGating, Date.now(), maxPerCycle, flags.preferPr)
        for (const s of plan.skipped) {
          io.stderr(`${prKey(s.pr)} 건너뜀: ${s.reason}`)
          if (s.permanent) await reportSkipped(s.pr, s.reason, io, flags.dryRun === true)
        }
        // 한 회차 한도로 자르기 **전의** 목록을 본다 — 밀린 PR 도 자리를 기다리지 않는다.
        await passDocsOnlyEarly(
          plan.due,
          earlyPassDeps({ db, workspace, io, dryRun: flags.dryRun === true }),
        )

        /**
         * PR 을 **병렬로** 돈다 — 같은 리포의 PR 끼리도.
         *
         * 예전에는 `for` 안에서 `await` 해 전부 순차였고, 그다음에는 리포끼리만
         * 병렬이었다. 리포마다 관리 클론이 하나라 같은 리포의 두 리뷰가 겹치면 한쪽이
         * 다른 쪽이 읽는 파일을 갈아치웠기 때문이다. 이제 PR 마다 작업 트리가 따로
         * 있어서(`preparePrWorktree`) 같은 PR 의 두 실행만 막으면 된다.
         *
         * 상한(`concurrentReviews`)은 프로세스 전체에서 하나다.
         */
        const reviewOne = async (pr: OrgPr, queuedAt: number): Promise<void> => {
          const key = prKey(pr)
          /**
           * **이 PR 의 로그 줄에는 PR 을 붙인다.** 여러 PR 이 동시에 돌면 줄이
           * 뒤섞이는데, 게시 단계의 줄(`pre-merge 체크: ❓ Inconclusive 4`)에는 어느
           * PR 의 것인지가 없어서 원인을 찾으려면 세션 DB 를 뒤져야 했다.
           */
          const prIo: CommandIo = {
            ...io,
            stderr: (l) => io.stderr(`[${pr.repo}#${pr.number}] ${l}`),
          }
          // 재시작을 기다리는 중이다 — 도는 리뷰만 끝내고 새로 시작하지 않는다.
          if (isDraining()) {
            prIo.stderr('재시작 대기 중이라 시작하지 않는다 — 재시작 뒤 다시 본다')
            return
          }
          try {
            const blocked = autoReviewBlocked(db, `github.com/${pr.owner}/${pr.repo}`, pr.number)
            if (blocked !== undefined) {
              io.stderr(`${key} 건너뜀: ${blocked}`)
              return
            }

            io.stderr(`${key} 준비 (head ${pr.headSha.slice(0, 8)})`)
            // 공유 저장소를 건드리는 동안만 리포 락을 잡는다 — 리뷰 내내 잡지 않는다.
            const prepared = await withRepoLock(repoLockKey(pr.owner, pr.repo), () =>
              preparePrWorktree(
                { root: workspace, onLog: (l) => prIo.stderr(l) },
                { owner: pr.owner, repo: pr.repo, number: pr.number, baseRef: pr.baseRef },
              ),
            )
            const dir = prepared.dir

            /**
             * **줄을 서는 사이 이미 처리된 head 면 건너뛴다.**
             *
             * 계획은 PR 목록을 뜬 시각에 세운다. 같은 PR 의 웹훅 두 개가 겹치면 둘 다
             * 같은 head 를 계획하고, 뒤의 것은 앞의 리뷰가 끝날 때까지 기다렸다가 같은
             * head 를 다시 처리했다 — 리뷰는 캐시로 넘어가도 체크 세션이 다시 뜨고
             * 코멘트·상태가 다시 올라갔다 (실측: acme-chat#71). 비교는 **실제로
             * 체크아웃한 커밋**으로 한다.
             */
            const done =
              state.get(key)?.reviewedHead ??
              getPrState(db, `github.com/${pr.owner}/${pr.repo}`, pr.number)?.watchedHeadSha
            if (done === prepared.headSha) {
              io.stderr(`${key} 건너뜀: head ${prepared.headSha.slice(0, 8)} 는 이미 처리했다`)
              return
            }

            // 리포의 자기 설정으로 라벨·브랜치 게이팅을 다시 본다.
            const config = await loadConfig({ repoRoot: dir })
            const full: GatingConfig = { ...gatingFrom(config.config), ...baseGating }
            const decision = shouldReview(pr, full)
            if (!decision.review) {
              io.stderr(`${key} 건너뜀: ${decision.reason}`)
              if (decision.permanent) {
                await reportSkipped(pr, decision.reason, io, flags.dryRun === true)
              }
              return
            }

            io.stderr(`${key} 리뷰 시작`)
            const code = await postCommand(
              {
                target: String(pr.number),
                cwd: dir,
                // 작업 트리는 PR 이 닫히면 지운다. 대시보드가 쓸 경로는 관리 클론이다.
                repoPath: prepared.repoDir,
                // 관리 클론의 로컬 브랜치는 낡는다. 원격 추적 ref 를 쓴다.
                baseOverride: baseRefFor(pr.baseRef),
                // 폴링이 시작한 리뷰다. 사람이 친 `veriqo pr` 과 구별해야
                // 나중에 "자동 리뷰가 얼마나 돌았나"를 물을 수 있다.
                trigger: 'watch',
                /**
                 * **우리 대기만 재는 기준점.** 커밋 시각으로 재면 draft 로 있던
                 * 시간까지 대기로 세어, 실측으로 draft 였던 PR 이 521분 대기로
                 * 찍혔다 (2026-09-23, acme-infra#186).
                 */
                queuedAt,
                ...(flags.dryRun === true ? { dryRun: true } : {}),
                ...(flags.failOn !== undefined ? { failOn: flags.failOn } : {}),
              },
              prIo,
            )
            // **끝까지 처리했을 때만** 적는다. 0 이 아니면 데몬 종료로 끊긴 것이고,
            // 적으면 재시작 뒤 그 PR 이 다시는 리뷰되지 않는다.
            // 적는 것은 **실제로 리뷰한 커밋**이다. 목록의 head 는 낡았을 수 있다.
            if (code === 0) {
              const st = state.get(key)
              if (st !== undefined) st.reviewedHead = prepared.headSha
              setPrState(db, `github.com/${pr.owner}/${pr.repo}`, pr.number, {
                watchedHeadSha: prepared.headSha,
              })
            }
          } catch (e) {
            if (e instanceof ReviewError && e.code === 'rate-limited') {
              // **남은 PR 을 시도하지 않는다.** 어차피 전부 같은 이유로 죽는다.
              limitedUntil = e.retryAt ?? Math.floor(Date.now() / 1000) + 300
              io.stderr(`${key} 보류: ${e.message}`)
              return
            }
            // 한 PR 의 실패가 나머지를 막으면 안 된다.
            io.stderr(`${key} 실패: ${e instanceof Error ? e.message : String(e)}`)
          }
        }

        /**
         * 한도에 걸리면 **그 회차를 접는다.**
         *
         * 없으면 남은 PR 을 전부 시도하면서 각각 즉시 실패한다 — 큐를
         * 훑어 내려가며 아무것도 리뷰하지 못하고, 계정만 계속 두드린다.
         * 실제로 하루에 8건이 그렇게 탔다.
         *
         * 값은 `resetsAt` 이다. **추측하지 않는다** — CLI 가 정확한 시각을 준다.
         */
        let limitedUntil: number | undefined

        const pool = reviewPool(concurrentReviews)
        // **거부가 뜨지 않게 `reviewOne` 이 스스로 삼킨다** — 위 `catch` 가
        // 그 일을 한다. 그래서 여기서는 `Promise.all` 로 충분하다.
        await Promise.all(
          plan.review.map(async (pr) => {
            // 이 PR 이 줄에 선 시각. PR 자리도 모델 세션 자리도 이 순서로 받는다.
            const queuedAt = Date.now()
            const key = prKey(pr)
            const lockKey = prLockKey(pr.owner, pr.repo, pr.number)

            /**
             * **재시작을 기다리는 중이면 아무것도 하지 않는다.**
             *
             * 이 검사가 **가장 먼저**다. 자리를 잡은 뒤에도 `reviewOne` 이 드레인을
             * 확인해 그냥 돌아가므로, 줄에 서는 것은 어차피 못 할 일을 기다리는 것이다.
             * 실측 (2026-09-22 22:21, acme-library-governance#28): 27.4분을 기다려
             * 자리를 받은 바로 그 줄에 `재시작 대기 중이라 시작하지 않는다` 가 찍혔다.
             *
             * **아래 `supersedeReview` 보다 앞에 두어야 한다.** 뒤에 두면 드레인 중에
             * 도는 리뷰를 끊어 놓고 대신 돌 리뷰를 띄우지 않는다 — 드레인은 도는 리뷰를
             * 끝까지 돌리려는 것인데 그 반대가 된다.
             *
             * 기다리는 **중에** 드레인이 시작되는 경우는 여전히 그 대기를 버린다. 세마포어
             * 줄은 중간에 깨울 수 없고, 재시작은 드물기 때문에 거기까지 복잡하게 만들지
             * 않는다. 여기서 막는 것은 **이미 드레인 중인데 새로 줄 서는 것**이다.
             */
            if (isDraining()) {
              io.stderr(`${key} 재시작 대기 중이라 줄에 서지 않는다 — 재시작 뒤 다시 본다`)
              return
            }

            /**
             * **낡은 head 를 보고 있는 리뷰를 끊는다.**
             *
             * 아래 PR 락은 앞 리뷰가 끝나기를 기다린다. 그 앞 리뷰가 **이미 폐기된
             * 커밋**을 보고 있으면 그 기다림은 순전한 손해다 — 실측으로
             * acme-app#131 이 30분을 그렇게 기다렸고, 기다리는 동안 돌던 리뷰의
             * 결과는 아무도 볼 커밋이 아니었다.
             */
            const killed = supersedeReview(
              `github.com/${pr.owner}/${pr.repo}`,
              pr.number,
              pr.headSha,
            )
            if (killed.length > 0) {
              io.stderr(`${key} 새 푸시 — 낡은 head 를 보던 리뷰 ${killed.join(', ')} 를 끊는다`)
            }

            /**
             * **한 PR 에 줄 서는 회차는 하나면 된다.**
             *
             * 웹훅과 폴링이 같은 PR 을 각각 집어서 회차가 겹쳐 쌓인다. 그것들이
             * 전부 PR 락 뒤에 줄을 서고, 앞 리뷰가 끝나면 한꺼번에 풀린다. 실측
             * (2026-09-22, acme-chat#124):
             *
             *     22:52  앞 리뷰가 끝나기를 기다린다
             *     22:53  앞 리뷰가 끝나기를 기다린다
             *     23:08  앞 리뷰가 끝나기를 기다린다
             *     23:25  31.9분 기다린 뒤 자리를 받았다
             *     23:25  17.1분 기다린 뒤 자리를 받았다
             *
             * 그 32분 동안 PR 자리는 평균 4.7/8, Devin 은 5.2/8 로 **비어 있었다.**
             * 자리가 없어서가 아니라 같은 PR 의 회차들이 서로를 기다린 것이다.
             *
             * 뒤에 선 회차는 아무것도 더 하지 않는다 — `preparePrWorktree` 가 매번
             * `pull/N/head` 를 새로 fetch 하므로, **먼저 줄 선 회차가 최신 head 를
             * 본다.** 그래서 둘째부터는 버린다.
             *
             * 하나는 남긴다. 지금 도는 리뷰가 낡은 head 를 보고 있을 때 그 하나가
             * 새 head 를 이어서 본다 — 버리면 다음 폴링(900초)까지 밀린다.
             */
            const waiting = pendingRounds.get(key) ?? 0
            if (waiting >= 1) {
              io.stderr(`${key} 이미 줄에 선 회차가 있다 — 이 회차는 버린다`)
              return
            }
            pendingRounds.set(key, waiting + 1)
            let queueing = true
            const leaveQueue = (): void => {
              if (!queueing) return
              queueing = false
              const n = (pendingRounds.get(key) ?? 1) - 1
              if (n <= 0) pendingRounds.delete(key)
              else pendingRounds.set(key, n)
            }

            /**
             * 기다리면 **왜 기다리는지 남긴다.** 이것이 없어서 대기 병목을 DB 추론으로
             * 찾아야 했다 (2026-09-22). 기다리지 않을 때는 아무것도 찍지 않는다.
             *
             * **두 대기를 구별해서 적는다.** 처방이 정반대다: 자리 대기는 용량을
             * 늘려야 하고, 앞 리뷰 대기는 아무것도 하지 않아도 된다(같은 PR 을 동시에
             * 두 개 리뷰할 수는 없다). 실측으로 `acme-chat#124` 의 25.4분이 앞
             * 리뷰 대기였는데 끝 줄이 `자리를 받았다` 여서 내가 자리 부족으로 오진했다.
             */
            const waitKind = isLocked(lockKey)
              ? '앞 리뷰'
              : pool.inFlight >= pool.limit
                ? '자리'
                : undefined
            if (waitKind === '앞 리뷰') io.stderr(`${key} 앞 리뷰가 끝나기를 기다린다`)
            else if (waitKind === '자리') {
              io.stderr(
                `${key} 리뷰 자리를 기다린다 (${pool.inFlight}/${pool.limit} · 줄 ${pool.queued})`,
              )
            }

            await withQueuePriority(queuedAt, () =>
              // 같은 PR 의 두 실행이 한 작업 트리를 갈아치우지 않게 한다. **자리를 잡기
              // 전에** 줄을 선다 — 앞 실행을 기다리는 동안 남의 PR 자리를 막지 않게.
              withRepoLock(lockKey, () =>
                pool.run(async () => {
                  // 자리를 받았다 — 이제 줄에 선 회차가 아니다. 다음 푸시는 줄을 설 수 있다.
                  leaveQueue()
                  // 이미 한도에 걸렸으면 **시작조차 하지 않는다.** 시작하면 그
                  // PR 도 `pending` 으로 표시됐다가 즉시 실패한다.
                  if (limitedUntil !== undefined) return
                  const waited = Date.now() - queuedAt
                  if (waited >= WAIT_LOG_MS) {
                    // 무엇을 기다렸는지 함께 적는다 — 이 줄만 보고 판단하는 일이 많다.
                    const why = waitKind === undefined ? '' : `${waitKind} 대기로 `
                    io.stderr(`${key} ${why}${(waited / 60000).toFixed(1)}분 기다린 뒤 시작한다`)
                  }
                  await reviewOne(pr, queuedAt)
                }, queuedAt),
              ),
            ).finally(leaveQueue)
          }),
        )

        if (limitedUntil !== undefined) {
          const waitMs = Math.max(0, limitedUntil * 1000 - Date.now())
          io.stderr(
            `계정 사용 한도 — ${new Date(limitedUntil * 1000).toLocaleString('ko-KR')} 까지` +
              ` 새 리뷰를 시작하지 않는다 (${Math.ceil(waitMs / 60000)}분)`,
          )
          // **폴링 주기보다 길면 그만큼 더 잔다.** 짧으면 평소 주기를 쓴다 —
          // 한도가 곧 풀리는데 굳이 더 기다릴 이유가 없다.
          if (waitMs > intervalMs) {
            if (flags.once === true) return 0
            await sleep(waitMs)
            continue
          }
        }
      } catch (e) {
        // 네트워크·API 실패로 감시가 죽으면 안 된다.
        io.stderr(`폴링 실패: ${e instanceof Error ? e.message : String(e)}`)
      }

      if (flags.once === true) return 0
      if (flags.maxIterations !== undefined && iterations >= flags.maxIterations) return 0
      await sleep(intervalMs)
    }
  } finally {
    closeDb(db)
  }
}

/**
 * 닫힌 PR 의 작업 트리를 지운다. 실패해도 감시를 멈추지 않는다.
 *
 * 열린 PR 목록은 **조직 전체**여야 한다. 리포 하나만 본 목록을 넘기면 다른 리포의
 * 열린 PR 까지 닫힌 것으로 보고 지운다.
 */
async function pruneClosedWorktrees(
  workspace: string,
  org: string,
  open: readonly OrgPr[],
  io: CommandIo,
): Promise<void> {
  const byRepo = new Map<string, Set<number>>()
  for (const p of open) {
    const k = `${p.owner}/${p.repo}`.toLowerCase()
    byRepo.set(k, (byRepo.get(k) ?? new Set()).add(p.number))
  }
  try {
    const base = join(workspace, '.worktrees')
    const owners = (await readdir(base).catch(() => [] as string[])).filter(
      (o) => o.toLowerCase() === org.toLowerCase(),
    )
    for (const owner of owners) {
      for (const repo of await readdir(join(base, owner))) {
        const openHere = byRepo.get(`${owner}/${repo}`.toLowerCase()) ?? new Set<number>()
        const removed = await prunePrWorktrees({ root: workspace }, owner, repo, openHere)
        if (removed.length > 0) {
          io.stderr(`${owner}/${repo} 닫힌 PR 의 작업 트리 ${removed.length}개를 지웠다`)
        }
      }
    }
  } catch (e) {
    io.stderr(`작업 트리 정리 실패: ${e instanceof Error ? e.message : String(e)}`)
  }
}

/**
 * 조직 전체의 명령을 훑는다.
 *
 * **클론하지 않는다.** 명령 처리는 GitHub API 만 쓰므로 코드가 필요 없고,
 * 명령 하나 때문에 리포를 클론하면 첫 회차가 몇 분 걸린다.
 */
async function sweepAll(
  prs: readonly OrgPr[],
  deps: {
    db: ReturnType<typeof openDb>
    selfLogin: string
    workspace: string
    io: CommandIo
    dryRun: boolean
  },
): Promise<void> {
  for (const pr of prs) {
    try {
      /**
       * **명령 응답도 App 명의로 올린다.**
       *
       * 이 경로만 App 토큰 배선이 빠져 있어서, 워크스루·인라인은 봇인데
       * `@veriqo` 에 대한 답만 사용자 계정으로 올라갔다. 한 PR 안에서 같은
       * 도구가 두 사람인 것처럼 보인다.
       */
      const appCreds = appCredentialsFrom(process.env)
      const gh = new GithubAdapter({
        // 명령 처리는 `gh api` 만 쓴다. cwd 는 리포와 무관해도 된다.
        repoRoot: process.cwd(),
        ...(deps.dryRun ? { dryRun: true } : {}),
        ...(appCreds !== undefined
          ? { appToken: () => new AppTokens(appCreds).for(pr.owner).token() }
          : {}),
      })
      const r = await sweepPrCommands({
        gh,
        pr: { owner: pr.owner, repo: pr.repo, number: pr.number },
        repoId: `github.com/${pr.owner}/${pr.repo}`,
        repoRoot: deps.workspace,
        db: deps.db,
        selfLogin: deps.selfLogin,
      })
      if (r.handled > 0) deps.io.stderr(`${prKey(pr)} 명령 ${r.handled}개 처리`)
    } catch (e) {
      deps.io.stderr(`${prKey(pr)} 명령 처리 실패: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
}

/**
 * 이 회차에 본 리포들의 머지 큐를 훑는다.
 *
 * 큐가 없는 리포가 대부분이므로 **리포당 호출 한 번**으로 끝난다
 * (`matching-refs`). 큐가 있을 때만 PR 별 조회로 들어간다.
 */
async function sweepMergeQueues(
  prs: readonly { owner: string; repo: string }[],
  deps: { io: CommandIo; dryRun: boolean },
): Promise<void> {
  const repos = new Map(prs.map((p) => [`${p.owner}/${p.repo}`, p]))
  for (const { owner, repo } of repos.values()) {
    try {
      const gh = new GithubAdapter({
        repoRoot: process.cwd(),
        ...(deps.dryRun ? { dryRun: true } : {}),
      })
      const r = await syncMergeQueue(owner, repo, {
        listQueuedGroups: (o, rp) => gh.listQueuedGroups(o, rp),
        prHeadSha: async (o, rp, number) => {
          try {
            return (await gh.fetchPrMeta({ owner: o, repo: rp, number })).headSha
          } catch {
            // 큐에 있는데 PR 을 못 읽는 경우가 있다 (권한·삭제). **추측하지 않는다.**
            return undefined
          }
        },
        fetchOurStatus: (o, rp, sha) => gh.fetchOurStatus(o, rp, sha),
        setStatus: (o, rp, sha, d) =>
          gh.setStatusCheck({ owner: o, repo: rp, number: 0 }, sha, {
            state: d.state,
            description: d.description,
          }),
        onLog: (l) => deps.io.stderr(l),
      })
      if (r.groups > 0) {
        deps.io.stderr(
          `${owner}/${repo} 머지 큐 ${r.groups}개 (게시 ${r.posted} · 유지 ${r.skipped})`,
        )
      }
    } catch (e) {
      deps.io.stderr(
        `${owner}/${repo} 머지 큐 처리 실패: ${e instanceof Error ? e.message : String(e)}`,
      )
    }
  }
}

/**
 * 감시 시작 줄.
 *
 * **`once` 면 간격을 말하지 않는다.** 데몬은 이 명령을 `once: true` 로 부르고
 * 주기는 자기가 잡으므로(DB 의 `intervalSeconds`), 여기서 기본값을 찍으면
 * 대시보드 설정과 어긋난 숫자가 로그에 남는다 — 설정이 안 먹은 것처럼 보인다.
 */
export function startLine(input: {
  org: string
  once?: boolean
  intervalSeconds?: number
  maxPerCycle: number
  dryRun?: boolean
  failOn?: 'critical' | 'major' | 'minor'
}): string {
  const how = input.once === true ? '1회' : `시작 — ${input.intervalSeconds ?? 60}초 간격`
  return (
    `${input.org} 조직 감시 ${how} · 회차당 최대 ${input.maxPerCycle}개` +
    // **게이트를 로그에 적는다.** 이 값은 DB 에서 와서 여러 겹을 지나 리뷰까지
    // 간다. 어디서 끊겨도 조용하므로, 매 회차 무엇으로 도는지 눈에 보여야 한다.
    ` · 머지 차단 ${input.failOn ?? '안 함'}` +
    `${input.dryRun === true ? ' (dry-run)' : ''}`
  )
}
