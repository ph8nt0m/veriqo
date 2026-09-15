import { didNoWork, type ProviderEvent, type ReviewUsage, runClaude } from '@veriqo/core'
import {
  commitChanges,
  createStackedPr,
  currentBranch,
  ensureCleanStart,
  planBranch,
  workingTree,
} from './deliver.js'
import { type BuildResult, buildNote, type Delivery, decideDelivery } from './pipeline.js'
import { canOpenWriteSession, MAX_DIRECT_COMMITS, WRITE_SESSION_POLICY } from './policy.js'
import { buildTouchPrompt, commitMessage, type TouchPromptInput } from './prompt.js'
import { detectBuildCommand, verifyBuild } from './verify.js'

/**
 * Finishing Touches 실행 (ADR-0018 Part 3).
 *
 * 파이프라인 6단계를 순서대로 밟되, **각 단계가 왜 멈췄는지 이유를 남긴다.**
 * 수정 세션은 되돌리기 어려우므로 "아무 일도 안 일어났다"를 사용자가 해석할
 * 수 있어야 한다.
 */

export type TouchOutcome = {
  /** 실제로 무언가 바꿨나 */
  changed: boolean
  /** 사용자에게 돌려줄 보고 */
  report: string
  /** 전달 방식 (실행했을 때만) */
  delivery?: Delivery
  branch?: string
  sha?: string
  url?: string
  usage: ReviewUsage
  build?: BuildResult
}

export type ExecuteInput = {
  repoRoot: string
  owner: string
  repo: string
  defaultBranch: string
  prompt: TouchPromptInput
  /** 고치는 대상 수. 커밋 메시지에 쓴다 */
  count?: number
  /** 전달 방식. 없으면 액션 기본값 */
  requestedDelivery?: Delivery
  actionDefaultDelivery: Delivery
  commitsThisBranch: number
  /**
   * PR 의 실제 head 브랜치.
   *
   * **조직 모드의 관리 클론은 detached HEAD 다** — PR head 를 그렇게
   * 체크아웃한다. `git rev-parse --abbrev-ref HEAD` 가 `HEAD` 를 돌려주므로
   * 그것을 base 로 쓰면 `--base HEAD` 인 PR 을 만들게 된다. 호출자가 아는
   * 진짜 이름을 넘긴다.
   */
  prBranch?: string
  /** 네 관문 (ADR-0018 Part 5) */
  explicitTrigger: boolean
  trusted: boolean
  actionEnabled: boolean
  dryRun?: boolean
  model?: string
  executable?: string
  onLog?: (line: string) => void
}

type ResultEvent = Extract<ProviderEvent, { type: 'result' }>

export async function executeTouch(input: ExecuteInput): Promise<TouchOutcome> {
  const usage: ReviewUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0 }
  const log = (l: string): void => input.onLog?.(l)

  // 관문. **명시적 트리거가 없으면 세션 자체를 열지 않는다.**
  const gate = canOpenWriteSession({
    explicitTrigger: input.explicitTrigger,
    trusted: input.trusted,
    actionEnabled: input.actionEnabled,
    commitsThisBranch: input.commitsThisBranch,
  })
  if (!gate.allow) return { changed: false, report: gate.reason, usage }

  // 2단계 — 충돌·오염 선검사. 수정 전에 본다.
  const clean = await ensureCleanStart({ repoRoot: input.repoRoot })
  if (!clean.clean) {
    return {
      changed: false,
      report: `${clean.reason} (${clean.files.slice(0, 5).join(', ')}). 정리한 뒤 다시 요청하라.`,
      usage,
    }
  }

  const detected = await currentBranch({ repoRoot: input.repoRoot })

  // 4단계 — 수정.
  log('쓰기 세션 시작')
  let result: ResultEvent | undefined
  try {
    result = await runWriteSession(input, usage)
  } catch (e) {
    // **세션을 못 띄운 것과 수정이 실패한 것은 다르다.** 예외로 새어 나가면
    // 호출자(폴링 루프)가 죽고 다른 PR 의 요청까지 멈춘다.
    return {
      changed: false,
      report: `수정 세션을 시작하지 못했다: ${e instanceof Error ? e.message : String(e)}`,
      usage,
    }
  }
  if (result === undefined) {
    return { changed: false, report: '수정 세션이 result 없이 끝났다', usage }
  }
  if (result.isError) {
    return { changed: false, report: `수정 세션이 오류로 끝났다 (${result.subtype})`, usage }
  }
  if (didNoWork(result)) {
    return { changed: false, report: '수정 세션이 아무 작업도 하지 않았다', usage }
  }

  const tree = await workingTree({ repoRoot: input.repoRoot })
  if (tree.changed.length === 0) {
    // **조용히 성공으로 두지 않는다.** 모델이 "고칠 것이 없다"고 판단했을 수도
    // 있고, 그것은 사용자가 알아야 할 결과다.
    return {
      changed: false,
      report: '수정 세션이 파일을 바꾸지 않았다 — 고칠 것이 없었거나 지시문이 불충분했다.',
      usage,
    }
  }
  log(`파일 ${tree.changed.length}개 변경`)

  // 5단계 — 빌드 검증. **실패해도 계속 간다.**
  const cmd = await detectBuildCommand(input.repoRoot)
  const build = await verifyBuild({ repoRoot: input.repoRoot, onLog: log }, cmd)
  const note = buildNote(build)

  // 6단계 — 전달.
  const decision = decideDelivery({
    ...(input.requestedDelivery !== undefined ? { requested: input.requestedDelivery } : {}),
    actionDefault: input.actionDefaultDelivery,
    commitsThisBranch: input.commitsThisBranch,
    maxCommits: MAX_DIRECT_COMMITS,
  })
  if (decision.reason !== undefined) log(decision.reason)

  // **전달 전에** 브랜치를 정한다. detached 클론에서 base 가 `HEAD` 인 PR 을
  // 만들면 지운 뒤 다시 만들어야 한다.
  const plan = planBranch({
    detected,
    ...(input.prBranch !== undefined ? { prBranch: input.prBranch } : {}),
    mode: decision.mode,
  })
  if (!plan.ok) return { changed: false, report: plan.reason, usage, build }
  const branch = plan.branch

  const message = commitMessage(input.prompt, input.count)
  const git = {
    repoRoot: input.repoRoot,
    ...(input.dryRun === true ? { dryRun: true } : {}),
    onLog: log,
  }

  if (decision.mode === 'commit') {
    const c = await commitChanges({ ...git, message, defaultBranch: input.defaultBranch })
    if (!c.committed) {
      return { changed: false, report: c.reason ?? '커밋하지 못했다', usage, build }
    }
    return {
      changed: true,
      delivery: 'commit',
      branch,
      ...(c.sha !== undefined ? { sha: c.sha } : {}),
      report: joinReport(
        `${branch} 에 커밋했다 (파일 ${tree.changed.length}개).`,
        decision.reason,
        note,
      ),
      usage,
      build,
    }
  }

  const pr = await createStackedPr({
    ...git,
    owner: input.owner,
    repo: input.repo,
    baseBranch: branch,
    action: input.prompt.action,
    title: message.split('\n')[0] ?? 'Veriqo Finishing Touches',
    body: joinReport(`\`${branch}\` 위에 만든 변경이다.`, decision.reason, note),
    message,
  })
  if (!pr.created) {
    return { changed: false, report: pr.reason ?? 'PR 을 만들지 못했다', usage, build }
  }
  return {
    changed: true,
    delivery: 'stacked_pr',
    branch: pr.branch,
    ...(pr.url !== undefined ? { url: pr.url } : {}),
    report: joinReport(
      `스택 PR 을 만들었다${pr.url === undefined ? '' : `: ${pr.url}`}`,
      decision.reason,
      note,
    ),
    usage,
    build,
  }
}

function joinReport(...parts: Array<string | undefined>): string {
  return parts.filter((p): p is string => p !== undefined && p !== '').join('\n\n')
}

async function runWriteSession(
  input: ExecuteInput,
  usage: ReviewUsage,
): Promise<ResultEvent | undefined> {
  const prompt = buildTouchPrompt(input.prompt)
  const handle = runClaude(prompt, {
    cwd: input.repoRoot,
    // **쓰기 세션 정책.** 리뷰의 읽기 전용 락과 별개다 (ADR-0018 Part 5).
    ...WRITE_SESSION_POLICY,
    ...(input.model !== undefined ? { model: input.model } : {}),
    ...(input.executable !== undefined ? { executable: input.executable } : {}),
  })

  let result: ResultEvent | undefined
  for await (const ev of handle.events) {
    if (ev.type === 'result') result = ev
  }
  // **판정보다 먼저 회계한다.** 오류로 끝난 호출도 돈은 나갔다.
  usage.inputTokens += result?.usage?.inputTokens ?? 0
  usage.outputTokens += result?.usage?.outputTokens ?? 0
  usage.cacheReadTokens += result?.usage?.cacheReadInputTokens ?? 0
  usage.costUsd += result?.costUsd ?? 0
  return result
}
