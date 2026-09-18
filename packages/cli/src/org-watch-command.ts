import { loadConfig } from '@veriqo/config'
import {
  AppTokenSource,
  appCredentialsFrom,
  baseRefFor,
  defaultWorkspaceRoot,
  detectPushCluster,
  type GatingConfig,
  GithubAdapter,
  gatingFrom,
  isDraining,
  listOrgOpenPrs,
  maskCredentials,
  type OrgPr,
  preparePr,
  ReviewError,
  repoLockKey,
  Semaphore,
  shouldReview,
  syncMergeQueue,
  validateOrg,
  withRepoLock,
} from '@veriqo/core'
import { closeDb, dataDir, getPrState, openDb, setPrState } from '@veriqo/store'
import { postCommand } from './post-command.js'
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
  dryRun?: boolean
  failOn?: 'critical' | 'major' | 'minor'
  noCommands?: boolean
  selfLogin?: string
  /** 한 회차에 리뷰할 최대 PR 수. 조직이 크면 한 번에 다 돌리면 안 된다 */
  maxPerCycle?: number
  /** 동시에 리뷰할 리포 수. 같은 리포는 어차피 순차다 */
  concurrentRepos?: number
}

export const DEFAULT_MAX_PER_CYCLE = 5

/**
 * 동시에 리뷰할 **리포 수** 상한.
 *
 * 같은 리포는 클론이 하나라 어차피 순차다(`withRepoLock`). 이 값이 정하는
 * 것은 서로 다른 리포를 몇 개까지 한꺼번에 도느냐다.
 *
 * 3 인 이유는 **돈과 기계**다. 리뷰 하나가 10분에 $10 쯤이고 각 리뷰가
 * 내부적으로 `claude` 를 4-way 로 돌리므로, 3이면 최대 12개 프로세스가
 * 동시에 뜬다. 더 올리면 노트북이 먼저 지치고 비용이 한꺼번에 나간다.
 */
export const DEFAULT_CONCURRENT_REPOS = 3

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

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
    const appCreds = appCredentialsFrom(process.env)
    const gh = new GithubAdapter({
      // 상태 체크는 `gh api` 만 쓴다. cwd 는 리포와 무관해도 된다.
      repoRoot: process.cwd(),
      ...(dryRun ? { dryRun: true } : {}),
      ...(appCreds !== undefined ? { appToken: () => new AppTokenSource(appCreds).token() } : {}),
      onLog: (l) => io.stderr(`게시: ${l}`),
    })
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
): { review: OrgPr[]; skipped: Array<{ pr: OrgPr; reason: string; permanent: boolean }> } {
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

  // **한 회차 한도를 둔다.** 조직이 크면 첫 회차에 25개가 한꺼번에 돌아
  // 쿼터를 다 태운다. 나머지는 다음 회차로 넘어간다.
  return { review: review.slice(0, maxPerCycle), skipped }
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
  const concurrentRepos = flags.concurrentRepos ?? DEFAULT_CONCURRENT_REPOS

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
        const plan = planCycle(prs, state, baseGating, Date.now(), maxPerCycle)
        for (const s of plan.skipped) {
          io.stderr(`${prKey(s.pr)} 건너뜀: ${s.reason}`)
          if (s.permanent) await reportSkipped(s.pr, s.reason, io, flags.dryRun === true)
        }

        /**
         * PR 을 **리포끼리는 병렬로, 같은 리포 안에서는 순차로** 돈다.
         *
         * 예전에는 `for` 안에서 `await` 해 전부 순차였다. 리포가 12개인데
         * 한 번에 하나만 도니 큐가 밀렸고, 게이트를 켠 뒤로는 **밀린 PR =
         * 머지 불가**가 됐다.
         *
         * 그렇다고 전부 병렬로 풀 수는 없다. 리포마다 관리 클론이 하나라
         * 같은 리포의 두 리뷰가 겹치면 한쪽이 다른 쪽이 읽는 파일을
         * 갈아치운다 — `withRepoLock` 이 그것을 막는다.
         *
         * 상한을 두는 이유는 돈이다. 리뷰 하나가 10분에 $10 쯤이므로, 조직에
         * PR 이 쏟아지는 날 전부 동시에 돌면 그만큼이 한꺼번에 나간다.
         */
        const reviewOne = async (pr: OrgPr): Promise<void> => {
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
            const { dir } = await preparePr(
              { root: workspace, onLog: (l) => prIo.stderr(l) },
              { owner: pr.owner, repo: pr.repo, number: pr.number, baseRef: pr.baseRef },
            )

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
                // 관리 클론의 로컬 브랜치는 낡는다. 원격 추적 ref 를 쓴다.
                baseOverride: baseRefFor(pr.baseRef),
                // 폴링이 시작한 리뷰다. 사람이 친 `veriqo pr` 과 구별해야
                // 나중에 "자동 리뷰가 얼마나 돌았나"를 물을 수 있다.
                trigger: 'watch',
                ...(flags.dryRun === true ? { dryRun: true } : {}),
                ...(flags.failOn !== undefined ? { failOn: flags.failOn } : {}),
              },
              prIo,
            )
            // **끝까지 처리했을 때만** 적는다. 0 이 아니면 데몬 종료로 끊긴 것이고,
            // 적으면 재시작 뒤 그 PR 이 다시는 리뷰되지 않는다.
            if (code === 0) {
              const st = state.get(key)
              if (st !== undefined) st.reviewedHead = pr.headSha
              setPrState(db, `github.com/${pr.owner}/${pr.repo}`, pr.number, {
                watchedHeadSha: pr.headSha,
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

        const pool = new Semaphore(concurrentRepos)
        // **거부가 뜨지 않게 `reviewOne` 이 스스로 삼킨다** — 위 `catch` 가
        // 그 일을 한다. 그래서 여기서는 `Promise.all` 로 충분하다.
        await Promise.all(
          plan.review.map(async (pr) =>
            pool.run(async () => {
              // 이미 한도에 걸렸으면 **시작조차 하지 않는다.** 시작하면 그
              // PR 도 `pending` 으로 표시됐다가 즉시 실패한다.
              if (limitedUntil !== undefined) return
              await withRepoLock(repoLockKey(pr.owner, pr.repo), async () => {
                await reviewOne(pr)
              })
            }),
          ),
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
        ...(appCreds !== undefined ? { appToken: () => new AppTokenSource(appCreds).token() } : {}),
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
