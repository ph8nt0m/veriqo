import { loadConfig } from '@veriqo/config'
import {
  baseRefFor,
  defaultWorkspaceRoot,
  detectPushCluster,
  type GatingConfig,
  GithubAdapter,
  gatingFrom,
  listOrgOpenPrs,
  type OrgPr,
  preparePr,
  shouldReview,
  syncMergeQueue,
  validateOrg,
} from '@veriqo/core'
import { closeDb, dataDir, openDb } from '@veriqo/store'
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
}

export const DEFAULT_MAX_PER_CYCLE = 5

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
export function planCycle(
  prs: readonly OrgPr[],
  state: Map<string, PrState>,
  gating: GatingConfig,
  now: number,
  maxPerCycle: number,
): { review: OrgPr[]; skipped: Array<{ pr: OrgPr; reason: string }> } {
  const review: OrgPr[] = []
  const skipped: Array<{ pr: OrgPr; reason: string }> = []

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
      if (prev === undefined) skipped.push({ pr, reason: decision.reason })
      continue
    }
    if (st.reviewedHead === pr.headSha) continue

    const cluster = detectPushCluster(st.pushTimes, now)
    if (cluster.clustered) {
      skipped.push({ pr, reason: `5분 내 푸시 ${cluster.recentCount}회 — 멈추면 리뷰한다` })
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
        const plan = planCycle(prs, state, baseGating, Date.now(), maxPerCycle)
        for (const s of plan.skipped) io.stderr(`${prKey(s.pr)} 건너뜀: ${s.reason}`)

        for (const pr of plan.review) {
          const key = prKey(pr)
          try {
            const blocked = autoReviewBlocked(db, `github.com/${pr.owner}/${pr.repo}`, pr.number)
            if (blocked !== undefined) {
              io.stderr(`${key} 건너뜀: ${blocked}`)
              continue
            }

            io.stderr(`${key} 준비 (head ${pr.headSha.slice(0, 8)})`)
            const { dir } = await preparePr(
              { root: workspace, onLog: (l) => io.stderr(l) },
              { owner: pr.owner, repo: pr.repo, number: pr.number, baseRef: pr.baseRef },
            )

            // 리포의 자기 설정으로 라벨·브랜치 게이팅을 다시 본다.
            const config = await loadConfig({ repoRoot: dir })
            const full: GatingConfig = { ...gatingFrom(config.config), ...baseGating }
            const decision = shouldReview(pr, full)
            if (!decision.review) {
              io.stderr(`${key} 건너뜀: ${decision.reason}`)
              state.get(key)?.pushTimes.length
              continue
            }

            io.stderr(`${key} 리뷰 시작`)
            await postCommand(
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
              io,
            )
            const st = state.get(key)
            if (st !== undefined) st.reviewedHead = pr.headSha
          } catch (e) {
            // 한 PR 의 실패가 나머지를 막으면 안 된다.
            io.stderr(`${key} 실패: ${e instanceof Error ? e.message : String(e)}`)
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
      const gh = new GithubAdapter({
        // 명령 처리는 `gh api` 만 쓴다. cwd 는 리포와 무관해도 된다.
        repoRoot: process.cwd(),
        ...(deps.dryRun ? { dryRun: true } : {}),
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
