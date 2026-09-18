import {
  applySkip,
  type CheckResult,
  postMergeFrom,
  preMergeFrom,
  runPreMergeChecks,
  summarize,
} from '@veriqo/checks'
import {
  buildHandlers,
  type CheckboxOutcome,
  type CommandServices,
  type CommentLike,
  DEFAULT_HANDLE,
  dispatch,
  type ProcessedIds,
  parseCommand,
  planCheckboxRun,
  pollCommands,
  runCheckboxes,
} from '@veriqo/commands'
import { formatWithProvenance, loadConfig } from '@veriqo/config'
import {
  baseRefFor,
  collectDiff,
  GithubAdapter,
  type PrRef,
  ReviewError,
  repoIdentity,
  repoRoot,
} from '@veriqo/core'
import {
  closeDb,
  firedKeys,
  forgetFired,
  getPrState,
  isTrusted,
  markFired,
  markProcessed,
  openDb,
  processedIds,
  recentReviews,
  recordFeedback,
  setPrState,
} from '@veriqo/store'
import { buildChatService, buildImportService } from './learning-service.js'
import { buildPlanService } from './plan-service.js'
import { ownerRepoFrom } from './post-command.js'
import type { CommandIo } from './review-command.js'
import { generateDeferredStack, stackDiagrams } from './stack-service.js'
import { buildTouchService } from './touch-service.js'
import { buildProposalService, buildVocabularyService } from './vocab-service.js'

/**
 * `@veriqo` 명령을 실제 서비스에 연결한다 (ADR-0016).
 *
 * **CLI 와 데몬이 같은 것을 쓴다.** 명령 핸들러는 진입 경로에 독립적이어야
 * 하므로(ADR-0003), 서비스 조립만 여기서 하고 판단은 전부 `@veriqo/commands`
 * 에 있다.
 */

export type ServiceDeps = {
  gh: GithubAdapter
  pr: PrRef
  repoId: string
  repoRoot: string
  db: ReturnType<typeof openDb>
  /** 리뷰를 돌린다. 호출자가 `postCommand` 를 감싸 넣는다 */
  review?: CommandServices['review']
  /** Finishing Touches 실행기. 주지 않으면 `buildTouchService` 로 만든다 */
  touch?: CommandServices['touch']
  /** learnings 임포트. 주지 않으면 `buildImportService` 로 만든다 */
  importLearnings?: CommandServices['importLearnings']
  /** 계획 생성기. 주지 않으면 `buildPlanService` 로 만든다 */
  plan?: CommandServices['plan']
  vocabulary?: CommandServices['vocabulary']
  pathProposals?: CommandServices['pathProposals']
  /** PR 이 아직 열려 있나. 소스 PR 스코핑이 본다 */
  prOpen?: boolean
  /** 현재 스냅샷(`patchId`). 다이어그램 명령이 읽는다 */
  snapshotId?: string
  /** 관리 클론은 detached HEAD 다. PR 의 진짜 head 브랜치 이름 */
  prBranch?: string
  dryRun?: boolean
  model?: string
  onLog?: (line: string) => void
}

export function buildServices(deps: ServiceDeps): CommandServices {
  const services: CommandServices = {
    setPaused: async ({ paused }) => {
      setPrState(deps.db, deps.repoId, deps.pr.number, { paused })
    },
    setIgnored: async ({ ignored }) => {
      // `ignore` 는 설명에 있고 그것이 정본이다. 여기서는 **본 것을 기록만**
      // 한다 — 설명을 우리가 고치면 사용자가 지울 수 없게 된다.
      const meta = await deps.gh.fetchPrMeta(deps.pr)
      setPrState(deps.db, deps.repoId, deps.pr.number, {
        ignored,
        ignoreHeadSha: meta.headSha,
      })
    },
    resolveAll: async () => {
      const n = await (deps.gh.resolveAllThreads?.(deps.pr) ?? Promise.resolve(0))
      // **`resolve` 는 수락이 아니다** (ADR-0008). 그 사실을 기록해 두어야
      // 다음 리뷰에서 코드가 안 바뀐 것을 보고 "무시"로 세지 않고 "resolve
      // 명령으로 닫혔다"고 정확히 말할 수 있다.
      if (n > 0) {
        recordFeedback(deps.db, {
          repoId: deps.repoId,
          kind: 'resolved_command',
          note: `PR #${deps.pr.number} 에서 스레드 ${n}개를 resolve 했다`,
        })
      }
      return n
    },
    approve: async () => {
      await deps.gh.approvePr?.(deps.pr)
    },
    quota: async () => ({
      // 구독제에서는 남은 리뷰 수가 수치로 노출되지 않는다. **모른다고 쓴다** —
      // `0` 도 `무제한` 도 거짓이다.
      note: 'Claude 구독 한도는 수치로 노출되지 않는다. `claude` CLI 가 한도에 걸리면 리뷰가 `rate_limited` 로 끝나고 그 사실이 런 목록에 남는다.',
    }),
    runChecks: async () => {
      const meta = await deps.gh.fetchPrMeta(deps.pr)
      const config = await loadConfig({ repoRoot: deps.repoRoot })
      const preMerge = preMergeFrom(config.config)
      if (Object.keys(preMerge).length === 0) {
        return { summary: '설정된 pre-merge 체크가 없다', blocking: 0 }
      }
      const run = await runPreMergeChecks({
        cwd: deps.repoRoot,
        trusted: isTrusted(deps.db, deps.repoId),
        config: preMerge,
        pr: {
          title: meta.title,
          description: meta.body,
          linkedIssues: meta.linkedIssues,
          files: await collectDiff(deps.repoRoot, { base: baseRefFor(meta.baseRef) }),
        },
      })
      // 무시 상태를 결과에 반영한다 — 무시했는데 다시 막으면 언블록이 무의미하다.
      const state = getPrState(deps.db, deps.repoId, deps.pr.number)
      const results: CheckResult[] = run.results.map((r) =>
        state?.checksIgnored === true && r.status === 'error' ? { ...r, ignored: true } : r,
      )
      return {
        summary: summarize(results),
        blocking: results.filter((r) => r.status === 'error' && r.ignored !== true).length,
      }
    },

    evaluateCheck: async ({ name, instructions, mode }) => {
      const meta = await deps.gh.fetchPrMeta(deps.pr)
      // **저장하지 않는다.** 이 한 번의 시험을 위해 임시 설정을 만든다.
      const run = await runPreMergeChecks({
        cwd: deps.repoRoot,
        trusted: isTrusted(deps.db, deps.repoId),
        config: {
          custom_checks: [{ name, instructions, ...(mode !== undefined ? { mode } : {}) }],
        },
        pr: {
          title: meta.title,
          description: meta.body,
          linkedIssues: meta.linkedIssues,
          files: await collectDiff(deps.repoRoot, { base: baseRefFor(meta.baseRef) }),
        },
      })
      const r = run.results[0]
      if (r === undefined) {
        return {
          status: 'inconclusive',
          explanation: run.configIssues.join('; ') || '돌지 않았다',
        }
      }
      return { status: r.status, explanation: r.explanation }
    },

    ignoreChecks: async ({ by }) => {
      const meta = await deps.gh.fetchPrMeta(deps.pr)
      const config = await loadConfig({ repoRoot: deps.repoRoot })
      const preMerge = preMergeFrom(config.config)
      if (Object.keys(preMerge).length === 0) return { ignored: 0 }

      const run = await runPreMergeChecks({
        cwd: deps.repoRoot,
        trusted: isTrusted(deps.db, deps.repoId),
        config: preMerge,
        pr: {
          title: meta.title,
          description: meta.body,
          linkedIssues: meta.linkedIssues,
          files: await collectDiff(deps.repoRoot, { base: baseRefFor(meta.baseRef) }),
        },
      })
      const failing = run.results.filter((r) => r.status === 'error').length
      if (failing === 0) return { ignored: 0 }
      setPrState(deps.db, deps.repoId, deps.pr.number, {
        checksIgnored: true,
        checksIgnoredBy: by,
      })
      return { ignored: failing }
    },

    skipPostMerge: async ({ names }) => {
      const config = await loadConfig({ repoRoot: deps.repoRoot })
      const actions = postMergeFrom(config.config)
      // 이름 정확 일치를 **설정된 액션에 대해** 확인한다. 상태에만 적어 두면
      // 오타를 영영 못 잡는다.
      const selections = actions.map((a) => ({ name: a.name, applicable: true, reason: '' }))
      const applied = applySkip(selections, names)
      const skipped = applied.selections.filter((s) => s.skipped === true).map((s) => s.name)
      setPrState(deps.db, deps.repoId, deps.pr.number, {
        skippedActions: skipped,
        skipAllActions: names.length === 0,
      })
      return { skipped: skipped.length, unmatched: applied.unmatched }
    },

    configurationText: async () => {
      const config = await loadConfig({ repoRoot: deps.repoRoot })
      return ['```yaml', formatWithProvenance(config.config, config.provenance), '```'].join('\n')
    },
  }
  if (deps.review !== undefined) services.review = deps.review
  // Finishing Touches 는 **쓰기 세션**이다. 관문 네 개는 `executeTouch` 안에
  // 있고, 여기서는 조립만 한다 (ADR-0018 Part 5).
  services.importLearnings = deps.importLearnings ?? buildImportService(learningDeps(deps))
  services.vocabulary = deps.vocabulary ?? buildVocabularyService(vocabDeps(deps))
  services.pathProposals = deps.pathProposals ?? buildProposalService(vocabDeps(deps))
  // 계획은 **읽기 전용 세션**이다 (ADR-0019). 계획을 세우려고 연 세션이
  // 코드를 고치면 안 된다.
  services.plan =
    deps.plan ??
    buildPlanService({
      gh: deps.gh,
      pr: deps.pr,
      repoId: deps.repoId,
      repoRoot: deps.repoRoot,
      db: deps.db,
      ...(deps.model !== undefined ? { model: deps.model } : {}),
      ...(deps.onLog !== undefined ? { onLog: deps.onLog } : {}),
    })
  // 다이어그램은 **이미 만든 레이어에서 읽는다.** 명령마다 다시 생성하면
  // 같은 스냅샷에 다른 그림이 나와 사용자가 무엇을 믿을지 알 수 없다.
  services.diagrams = async () => {
    // **호출자가 스냅샷을 넘기게 하지 않는다.** 명령은 리뷰와 다른 경로로
    // 들어오므로 호출자가 patchId 를 들고 있으리라 기대할 수 없다. 이 PR 의
    // 마지막 성공 리뷰가 곧 현재 스냅샷이다.
    const snapshot = deps.snapshotId ?? latestSnapshot(deps)
    if (snapshot === undefined) {
      return { diagrams: [], reason: '이 PR 을 아직 리뷰하지 않았다 — 리뷰를 먼저 돌려라.' }
    }
    // 레이어를 PR 마다 미리 만들지 않는다 — 아직이면 지금 만든다.
    await generateDeferredStack(deps.db, snapshot, { repoRoot: deps.repoRoot })
    return stackDiagrams(deps.db, snapshot)
  }
  services.touch =
    deps.touch ??
    buildTouchService({
      gh: deps.gh,
      pr: deps.pr,
      repoId: deps.repoId,
      repoRoot: deps.repoRoot,
      db: deps.db,
      ...(deps.prBranch !== undefined ? { prBranch: deps.prBranch } : {}),
      ...(deps.dryRun === true ? { dryRun: true } : {}),
      ...(deps.model !== undefined ? { model: deps.model } : {}),
      ...(deps.onLog !== undefined ? { onLog: deps.onLog } : {}),
    })
  return services
}

/** 용어집·제안이 같은 의존성을 쓴다 */
function vocabDeps(deps: ServiceDeps): Parameters<typeof buildVocabularyService>[0] {
  return {
    repoId: deps.repoId,
    repoRoot: deps.repoRoot,
    db: deps.db,
    ...(deps.model !== undefined ? { model: deps.model } : {}),
    ...(deps.onLog !== undefined ? { onLog: deps.onLog } : {}),
  }
}

/** 이 PR 의 마지막 성공 리뷰의 스냅샷 */
function latestSnapshot(deps: ServiceDeps): string | undefined {
  return recentReviews(deps.db, deps.repoId, 50).find(
    (r) => r.prNumber === deps.pr.number && r.status === 'success',
  )?.patchId
}

/** 세 learnings 경로가 같은 의존성을 쓴다 */
function learningDeps(deps: ServiceDeps): Parameters<typeof buildImportService>[0] {
  return {
    gh: deps.gh,
    pr: deps.pr,
    repoId: deps.repoId,
    repoRoot: deps.repoRoot,
    db: deps.db,
    ...(deps.prOpen !== undefined ? { prOpen: deps.prOpen } : {}),
    ...(deps.model !== undefined ? { model: deps.model } : {}),
    ...(deps.onLog !== undefined ? { onLog: deps.onLog } : {}),
  }
}

/**
 * 명령 하나를 CLI 에서 실행한다 — `veriqo pr <n> <command>`.
 *
 * PR 코멘트 경로와 **같은 핸들러**를 쓴다. 응답은 터미널에 쓰고 SCM 에 달지
 * 않는다 — 사용자가 이미 보고 있는데 코멘트를 남기면 노이즈다.
 */
export async function runPrCommand(
  input: { target: string; command: string; cwd?: string; dryRun?: boolean },
  io: CommandIo,
): Promise<number> {
  const cwd = input.cwd ?? process.cwd()
  const root = await repoRoot(cwd)
  if (root === undefined) throw new ReviewError(`git 리포가 아니다: ${cwd}`)

  const repoId = await repoIdentity(root)
  const or = ownerRepoFrom(repoId)
  if (or === undefined) throw new ReviewError(`GitHub 리포가 아니다 (${repoId})`)

  const number = Number.parseInt(input.target.replace(/^#/, ''), 10)
  if (!Number.isInteger(number) || number <= 0) {
    throw new ReviewError(`PR 번호가 잘못됐다: ${input.target}`)
  }

  const pr: PrRef = { owner: or.owner, repo: or.repo, number }
  const gh = new GithubAdapter({
    repoRoot: root,
    ...(input.dryRun === true ? { dryRun: true } : {}),
  })
  const db = openDb()
  try {
    const services = buildServices({ gh, pr, repoId, repoRoot: root, db })
    // CLI 에서는 **PR 코멘트 자리**로 본다. 설명 전용 명령은 그래서 거부되고,
    // 그 거부가 맞다 — `ignore` 는 설명에 남아 있어야 의미가 있다.
    const parsed = parseCommand(`${DEFAULT_HANDLE} ${input.command}`, { site: 'pr_comment' })
    const result = await dispatch(
      parsed,
      { site: 'pr_comment', commentId: 0, prNumber: number, author: 'cli', raw: input.command },
      { handlers: buildHandlers(services) },
    )
    if (result === undefined) {
      io.stderr(`명령으로 읽히지 않았다: ${input.command}`)
      return 2
    }

    // **종료 코드는 "썼는가"가 아니라 "명령이 통했는가"다.** `help` 는 부수효과가
    // 없지만 성공이고, 자리가 틀린 명령은 사용법 오류다.
    if (parsed.kind === 'wrong_site' || parsed.kind === 'missing_args') {
      io.stderr(result.reply ?? '명령을 쓸 수 없다')
      return 2
    }
    if (result.reply !== undefined) io.stdout(result.reply)
    // 아직 없는 기능은 성공이 아니다 — 스크립트가 그것을 성공으로 읽으면 안 된다.
    const pending = parsed.kind === 'command' && parsed.command.spec.needs !== undefined
    return pending ? 1 : 0
  } finally {
    closeDb(db)
  }
}

/**
 * PR 하나의 명령을 한 번 훑는다. 데몬의 감시 루프가 부른다.
 *
 * 자동 리뷰가 꺼져 있어도 **명령은 계속 동작한다** — `ignore` 는 리뷰를 끈
 * 것이지 봇을 끈 것이 아니다 (ADR-0016).
 */
export async function sweepPrCommands(
  deps: ServiceDeps & {
    handle?: string
    selfLogin: string
    /** 채팅 응답기. 주지 않으면 `buildChatService` 로 만든다 */
    chat?: ReturnType<typeof buildChatService>
  },
  io?: CommandIo,
): Promise<{ handled: number; acted: number }> {
  const comments = await deps.gh.fetchExistingComments(deps.pr)
  const known: ProcessedIds = processedIds(deps.db, deps.repoId, deps.pr.number)
  const services = buildServices(deps)
  const chat = deps.chat ?? buildChatService(learningDeps(deps))

  const out = await pollCommands(
    {
      repoId: deps.repoId,
      prNumber: deps.pr.number,
      comments: comments as CommentLike[],
    },
    {
      selfLogin: deps.selfLogin,
      ...(deps.handle !== undefined ? { handle: deps.handle } : {}),
      processed: known,
      handlers: buildHandlers(services),
      // 명령이 아닌 자연어는 채팅으로 간다 (ADR-0016). **읽기 전용 세션**이고,
      // 규약을 말하면 learning 이 된다 (ADR-0008 생성 경로 ①).
      onNatural: async (text, ctx) =>
        await chat(text, { prNumber: ctx.prNumber, author: ctx.author }),
      reply: async ({ body, inReplyToId }) => {
        if (inReplyToId === undefined) await deps.gh.postComment?.(deps.pr, body)
        else await deps.gh.replyToReviewComment?.(deps.pr, inReplyToId, body)
      },
      markProcessed: async ({ comment, command, acted }) => {
        markProcessed(deps.db, {
          commentId: comment.id,
          kind: comment.kind,
          repoId: deps.repoId,
          prNumber: deps.pr.number,
          acted,
          ...(command !== undefined ? { command } : {}),
        })
      },
      ...(io !== undefined ? { onLog: (l: string) => io.stderr(l) } : {}),
    },
  )
  // ✨ 체크박스 트리거 (ADR-0018 Part 4). 명령과 **같은 훑기에서** 본다 —
  // 사용자에게는 둘 다 "봇에게 시킨 것"이고, 주기가 다르면 하나만 늦게 돈다.
  const boxes = await sweepCheckboxes(deps, services, io)

  return { handled: out.handled + boxes.fired, acted: out.acted + boxes.changed }
}

/**
 * 워크스루의 체크박스를 한 번 훑는다.
 *
 * 명령 폴링과 분리한 이유는 **멱등성 모양이 다르기 때문**이다. 명령 코멘트는
 * 한 번 읽고 끝이지만 체크박스는 체크된 채로 남는다 — `fired_triggers` 가
 * 그 차이를 흡수한다.
 */
async function sweepCheckboxes(
  deps: ServiceDeps & { selfLogin: string },
  services: CommandServices,
  io?: CommandIo,
): Promise<CheckboxOutcome> {
  const empty: CheckboxOutcome = { fired: 0, changed: 0, conflicts: 0, forgotten: 0, skipped: 0 }
  const touch = services.touch
  if (touch === undefined) return empty

  const comments = await deps.gh.fetchExistingComments(deps.pr)
  const plan = planCheckboxRun({
    comments: comments.map((c) => ({
      id: c.id,
      body: c.body,
      ...(c.author !== undefined ? { author: c.author } : {}),
    })),
    selfLogin: deps.selfLogin,
    fired: firedKeys(deps.db, deps.repoId, deps.pr.number),
  })
  if (plan.fire.length === 0 && plan.conflicts.length === 0 && plan.forget.length === 0) {
    return empty
  }

  return await runCheckboxes(
    { repoId: deps.repoId, prNumber: deps.pr.number, plan },
    {
      touch,
      reply: async ({ inReplyToId, body }) => {
        // 체크박스는 우리 워크스루(issue 코멘트)에 있다. 스레드 답글이 아니라
        // PR 대화에 답한다 — issue 코멘트에는 답글 스레드가 없다.
        void inReplyToId
        await deps.gh.postComment?.(deps.pr, body)
      },
      markFired: async ({ commentId, key }) => {
        markFired(deps.db, {
          repoId: deps.repoId,
          prNumber: deps.pr.number,
          commentId,
          triggerKey: key,
        })
      },
      forget: async ({ commentId, keys }) => {
        forgetFired(deps.db, commentId, keys)
      },
      ...(io !== undefined ? { onLog: (l: string) => io.stderr(l) } : {}),
    },
  )
}

/** 이 PR 의 자동 리뷰 상태. `watch` 가 리뷰 전에 확인한다 */
export function autoReviewBlocked(
  db: ReturnType<typeof openDb>,
  repoId: string,
  prNumber: number,
): string | undefined {
  const s = getPrState(db, repoId, prNumber)
  if (s === undefined) return undefined
  if (s.ignored) return '설명에 `@veriqo ignore` 가 있다'
  if (s.paused) return '`@veriqo pause` 로 멈춰 있다'
  return undefined
}
