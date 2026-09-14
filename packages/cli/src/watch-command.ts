import { loadConfig } from '@veriqo/config'
import {
  detectPushCluster,
  type GatingConfig,
  GithubAdapter,
  gatingFrom,
  type PrSnapshot,
  ReviewError,
  repoIdentity,
  repoRoot,
  shouldReview,
} from '@veriqo/core'
import { closeDb, openDb } from '@veriqo/store'
import { ownerRepoFrom, postCommand } from './post-command.js'
import { autoReviewBlocked, buildServices, sweepPrCommands } from './pr-command-runner.js'
import type { CommandIo } from './review-command.js'

/**
 * `veriqo watch` — 열린 PR 을 폴링해 자동 리뷰한다 (ADR-0003 경로 2).
 *
 * 릴레이·웹훅 없이 폴링으로 한다 (ADR-0002). 1인 사용에서 고정 URL 과 GitHub App
 * 을 세우는 비용이 폴링 지연보다 크다.
 *
 * **같은 head 를 두 번 리뷰하지 않는다.** `patchId` 멱등성이 rebase·force-push 가
 * 같은 diff 면 재리뷰를 막지만, 그 전에 head 비교로 API 호출 자체를 줄인다.
 */

export const DEFAULT_POLL_SECONDS = 60

export type WatchFlags = {
  cwd?: string
  /** 폴링 간격(초). 기본 60 */
  intervalSeconds?: number
  /**
   * 명령 감지를 끈다.
   *
   * 기본은 켜져 있다 — `watch` 를 켰다는 것은 이 PR 들을 돌보겠다는 뜻이고,
   * 리뷰만 하고 `@veriqo resolve` 에 답하지 않으면 반쪽이다.
   */
  noCommands?: boolean
  /** 우리 봇 계정 로그인. 우리 코멘트에 반응하지 않으려면 필요하다 */
  selfLogin?: string
  /** 한 번만 돌고 끝낸다. cron 에서 쓴다 */
  once?: boolean
  includeDraft?: boolean
  includeBots?: boolean
  onlyAuthors?: string[]
  dryRun?: boolean
  failOn?: 'critical' | 'major' | 'minor'
  /** 최대 폴링 횟수. 테스트용 */
  maxIterations?: number
}

export type PrState = {
  /** 마지막으로 리뷰한 head */
  reviewedHead?: string
  /** head 가 바뀐 시각들. 푸시 클러스터 감지에 쓴다 */
  pushTimes: number[]
  /** 직전에 본 head */
  lastSeenHead: string
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/**
 * 우리 봇 계정 로그인.
 *
 * **이것을 모르면 우리 코멘트에 우리가 반응한다.** 설정으로 받지 않고 `gh` 에
 * 물어본다 — 사용자가 직접 적게 하면 틀리게 적고, 틀리면 무한 루프가 된다.
 */
export async function currentLogin(repoRoot: string): Promise<string | undefined> {
  try {
    const { execFile } = await import('node:child_process')
    const { promisify } = await import('node:util')
    const run = promisify(execFile)
    const { stdout } = await run('gh', ['api', 'user', '--jq', '.login'], { cwd: repoRoot })
    const login = stdout.trim()
    return login === '' ? undefined : login
  } catch {
    return undefined
  }
}

/**
 * 폴링 1회. 상태를 받아 갱신하고, 리뷰한 PR 번호를 돌려준다.
 *
 * 상태를 인자로 받는 이유: 테스트에서 여러 회차를 돌려 superseded·클러스터
 * 동작을 확인할 수 있어야 한다.
 */
export async function watchOnce(
  prs: readonly PrSnapshot[],
  state: Map<number, PrState>,
  gating: GatingConfig,
  io: CommandIo,
  review: (pr: PrSnapshot) => Promise<void>,
  now = Date.now(),
): Promise<number[]> {
  const reviewed: number[] = []

  for (const pr of prs) {
    const prev = state.get(pr.number)
    const st: PrState = prev ?? { pushTimes: [], lastSeenHead: pr.headSha }

    // head 가 바뀌었으면 푸시로 본다. **첫 관측은 푸시로 세지 않는다** —
    // watch 를 켠 시점에 이미 있던 PR 이 클러스터로 오인되면 안 된다.
    if (prev !== undefined && prev.lastSeenHead !== pr.headSha) {
      st.pushTimes = [...st.pushTimes, now]
    }
    st.lastSeenHead = pr.headSha
    state.set(pr.number, st)

    const decision = shouldReview(pr, gating)
    if (!decision.review) {
      // 매 회차마다 같은 이유를 반복하지 않는다 — 처음 볼 때만 알린다.
      if (prev === undefined) io.stderr(`#${pr.number} 건너뜀: ${decision.reason}`)
      continue
    }

    if (st.reviewedHead === pr.headSha) continue // 이미 이 head 를 리뷰했다

    const cluster = detectPushCluster(st.pushTimes, now)
    if (cluster.clustered) {
      // 연속 푸시 중이다. 매번 리뷰하면 쿼터를 태우고 코멘트가 쌓인다 (ADR-0003).
      io.stderr(`#${pr.number} 5분 내 푸시 ${cluster.recentCount}회 — 멈추면 리뷰한다`)
      continue
    }

    io.stderr(`#${pr.number} 리뷰 시작 (head ${pr.headSha.slice(0, 8)})`)
    try {
      await review(pr)
      st.reviewedHead = pr.headSha
      reviewed.push(pr.number)
    } catch (e) {
      // 한 PR 의 실패가 watch 루프를 멈추면 안 된다.
      io.stderr(`#${pr.number} 리뷰 실패: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  return reviewed
}

export async function watchCommand(flags: WatchFlags, io: CommandIo): Promise<number> {
  const root = await repoRoot(flags.cwd ?? process.cwd())
  if (root === undefined) throw new ReviewError(`git 리포가 아니다: ${flags.cwd ?? process.cwd()}`)

  const repoId = await repoIdentity(root)
  const or = ownerRepoFrom(repoId)
  if (or === undefined) {
    throw new ReviewError(`GitHub 리포가 아니다 (${repoId}). watch 는 원격이 있어야 한다`)
  }

  const config = await loadConfig({ repoRoot: root })
  const gating: GatingConfig = {
    ...gatingFrom(config.config),
    ...(flags.includeDraft === true ? { includeDraft: true } : {}),
    ...(flags.includeBots === true ? { includeBots: true } : {}),
    ...(flags.onlyAuthors !== undefined ? { onlyAuthors: flags.onlyAuthors } : {}),
  }

  const gh = new GithubAdapter({
    repoRoot: root,
    ...(flags.dryRun === true ? { dryRun: true } : {}),
  })

  const intervalMs = (flags.intervalSeconds ?? DEFAULT_POLL_SECONDS) * 1000
  const state = new Map<number, PrState>()
  io.stderr(
    `${or.owner}/${or.repo} 감시 시작 — ${intervalMs / 1000}초 간격${
      flags.dryRun === true ? ' (dry-run)' : ''
    }`,
  )

  const commandsOn = flags.noCommands !== true
  const selfLogin = flags.selfLogin ?? (commandsOn ? await currentLogin(root) : undefined)
  if (commandsOn && selfLogin === undefined) {
    // 우리 로그인을 모르면 **우리 코멘트에 우리가 반응한다** — 무한 루프다.
    io.stderr('gh 로그인 이름을 알 수 없어 명령 감지를 끈다 (`gh auth status` 를 확인하라)')
  }
  const db = openDb()

  let iterations = 0
  try {
    for (;;) {
      iterations += 1
      try {
        const prs = await gh.listOpenPrs(or.owner, or.repo)

        // **명령을 먼저 본다.** 같은 회차에서 `pause` 가 들어왔는데 리뷰를
        // 먼저 돌리면 사용자가 멈추라고 한 뒤에 한 번 더 돈다.
        if (commandsOn && selfLogin !== undefined) {
          for (const pr of prs) {
            try {
              const r = await sweepPrCommands({
                gh,
                pr: { owner: or.owner, repo: or.repo, number: pr.number },
                repoId,
                repoRoot: root,
                db,
                selfLogin,
              })
              if (r.handled > 0) io.stderr(`#${pr.number} 명령 ${r.handled}개 처리`)
            } catch (e) {
              // 한 PR 의 명령 실패가 나머지를 막으면 안 된다.
              io.stderr(
                `#${pr.number} 명령 처리 실패: ${e instanceof Error ? e.message : String(e)}`,
              )
            }
          }
        }

        await watchOnce(prs, state, gating, io, async (pr) => {
          // `pause`·`ignore` 는 게이팅보다 **강하다** — 사용자가 명시적으로 껐다.
          const blocked = autoReviewBlocked(db, repoId, pr.number)
          if (blocked !== undefined) {
            io.stderr(`#${pr.number} 건너뜀: ${blocked}`)
            return
          }
          await postCommand(
            {
              target: String(pr.number),
              ...(flags.dryRun === true ? { dryRun: true } : {}),
              ...(flags.failOn !== undefined ? { failOn: flags.failOn } : {}),
              ...(flags.cwd !== undefined ? { cwd: flags.cwd } : {}),
            },
            io,
          )
        })
      } catch (e) {
        // 네트워크·API 실패로 감시가 죽으면 안 된다. 다음 회차에 다시 시도한다.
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
