import {
  BUILD_CHECK_TOOL_POLICY,
  didNoWork,
  lightProvider,
  type ProviderChoiceLike,
  type ProviderEvent,
  providerFromEnv,
  REVIEW_TOOL_POLICY,
  type ReviewUsage,
  runModel,
  stableHash,
} from '@veriqo/core'
import {
  type AgentVerdict,
  BUILTIN_PROMPTS,
  batchCheckSchema,
  buildBatchCheckPrompt,
  buildCheckPrompt,
  CHECK_SCHEMA,
  type PrContext,
  parseBatchVerdicts,
  toCheckResult,
  validateCustomChecks,
} from './agent.js'
import { docstringsCheck } from './docstrings.js'
import {
  type CheckConfig,
  type CheckResult,
  type CheckStatus,
  modeOf,
  type PreMergeConfig,
} from './types.js'

/**
 * pre-merge 체크를 실제로 돌린다 (ADR-0017).
 *
 * **한 체크의 실패가 나머지를 막지 않는다.** 체크는 서로 독립이고, 하나가
 * 모델 오류로 죽었다고 나머지 판정을 버리면 사용자는 아무것도 못 본다.
 * 실패한 체크는 `inconclusive` 로 남기고 **이유를 쓴다.**
 */

export type RunChecksOptions = {
  cwd: string
  config: PreMergeConfig
  pr: PrContext
  model?: string
  effort?: string
  executable?: string
  /** 동시에 띄울 수. 기본 3 — 체크는 리뷰보다 가볍다 */
  concurrency?: number
  /**
   * 이 리포가 신뢰 목록에 있나 (ADR-0010).
   *
   * **`allow_build` 는 여기에 달려 있다.** 신뢰하지 않는 리포에서 셸을 열면
   * 리뷰가 임의 코드 실행 경로가 된다 — 기본값은 `false` 이고, 주지 않으면
   * `allow_build` 가 조용히 무시되는 것이 아니라 **이유와 함께 거부된다.**
   */
  trusted?: boolean
  /** 모델 제공자. 기본은 환경 설정이다 */
  provider?: ProviderChoiceLike
  /**
   * 판정 캐시 (선택).
   *
   * **체크마다 따로 캐시한다.** 체크가 보는 입력이 다르기 때문이다: 제목 판정은 제목만,
   * 설명 판정은 제목과 본문, 이슈 판정은 거기에 링크된 이슈와 diff 까지 본다. 묶어서
   * 한 키로 캐시하면 푸시 한 번에 세 판정이 전부 무효가 된다 — 실측으로 PR 27개 중
   * 12개가 같은 체크를 2~3번 돌렸다.
   */
  cache?: CheckCache
  onProgress?: (line: string) => void
}

export type CheckCache = {
  load: (key: string) => CheckResult | undefined
  save: (key: string, result: CheckResult) => void
}

/**
 * 이 체크가 **보는 것만** 담은 지문.
 *
 * 제목·설명 판정에 diff 를 넣으면 코드를 한 줄 고칠 때마다 제목 판정을 다시 묻는다.
 * 반대로 이슈 판정은 "이 변경이 그 이슈를 해결하나"이므로 diff 가 들어가야 한다.
 */
export function checkFingerprint(
  name: string,
  opts: Pick<RunChecksOptions, 'config' | 'pr' | 'trusted'>,
  model: string,
): string {
  const { pr } = opts
  const base = { name, model, mode: modeOf(configFor(name, opts.config)) }
  const parts =
    name === 'title'
      ? { ...base, title: pr.title, requirements: opts.config.title?.requirements }
      : name === 'description'
        ? { ...base, title: pr.title, description: pr.description }
        : // 이슈 판정과 커스텀 체크는 변경 내용을 본다.
          {
            ...base,
            title: pr.title,
            description: pr.description,
            linkedIssues: pr.linkedIssues,
            diff: stableHash(pr.files),
            trusted: opts.trusted === true,
            instructions: opts.config.custom_checks?.find((c) => c.name.trim() === name)
              ?.instructions,
          }
  return `check:v2:${stableHash(parts)}`
}

function configFor(name: string, config: PreMergeConfig): CheckConfig | undefined {
  if (name === 'title') return config.title
  if (name === 'description') return config.description
  if (name === 'issue_assessment') return config.issue_assessment
  return config.custom_checks?.find((c) => c.name.trim() === name)
}

/**
 * 체크를 돌릴 프로바이더 — **가벼운 모델**로 돈다 (Devin 경로).
 *
 * 제목·설명·이슈 판정은 코드를 깊이 파고드는 일이 아니다. 그런데 리뷰와 같은
 * SWE-2 Max 로 돌려 PR 마다 세션 하나가 2~12분씩 계정의 동시 세션 자리를 잡았다.
 * 시간은 모델이 생성하는 추론 토큰에 비례하므로 모델을 낮추면 자리를 빨리 비운다.
 */
function checkProvider(opts: RunChecksOptions): ProviderChoiceLike {
  return lightProvider(opts.provider ?? providerFromEnv(process.env))
}

/** 판정에 쓰는 모델 이름. 모델이 바뀌면 판정도 달라질 수 있으므로 캐시 키에 넣는다 */
function modelKey(opts: RunChecksOptions): string {
  if (opts.model !== undefined) return opts.model
  try {
    const p = checkProvider(opts)
    return p.kind === 'claude' ? 'claude' : `${p.kind}:${p.model}`
  } catch {
    return 'unknown'
  }
}

export type RunChecksResult = {
  results: CheckResult[]
  usage: ReviewUsage
  /** 설정이 잘못돼 돌리지 못한 것 */
  configIssues: string[]
}

const DEFAULT_CONCURRENCY = 3

export type CheckJob = {
  name: string
  objective: string
  instructions: string
  allowBuild?: boolean
}

/**
 * 무엇을 어떻게 판정할지 정한다 — **모델을 부르기 전에.**
 *
 * 리뷰 세션에 체크를 함께 싣는 경로(`foldedChecks*`)와 따로 세션을 띄우는
 * 경로(`runPreMergeChecks`)가 **같은 계획**을 써야 한다. 갈라지면 한쪽만 고쳐진다.
 */
export function planChecks(opts: Pick<RunChecksOptions, 'config' | 'pr' | 'trusted'>): {
  jobs: CheckJob[]
  /** 표에 나갈 순서 */
  order: string[]
  /** 모델을 쓰지 않고 이미 정해진 결과 (docstrings·판정 대상 없음) */
  preset: Map<string, CheckResult>
  configIssues: string[]
} {
  const onProgress = (opts as RunChecksOptions).onProgress
  const configIssues: string[] = []
  const jobs: CheckJob[] = []
  const order: string[] = []
  const preset = new Map<string, CheckResult>()

  // docstrings 는 모델을 쓰지 않는다. **먼저 판정한다** — 값싸고, 실패해도
  // 모델 호출을 낭비하지 않는다 (ADR-0005 의 값싼 경로 우선).
  if (modeOf(opts.config.docstrings) !== 'off') {
    order.push('docstrings')
    preset.set('docstrings', docstringsCheck(opts.pr.files, opts.config.docstrings ?? {}))
    onProgress?.('docstrings 체크 완료')
  }
  for (const key of ['title', 'description', 'issue_assessment'] as const) {
    const cfg = opts.config[key]
    if (modeOf(cfg) === 'off') continue
    const p = BUILTIN_PROMPTS[key]
    /**
     * **판정할 대상이 없으면 모델에게 묻지 않는다.**
     *
     * 이 팀은 Jira(`ACME-186`·`ACME-2941`)를 쓰고 GitHub 이슈 링크가 없는 PR 이 많다.
     * 그런 PR 에 "링크된 이슈를 해결하나"를 물으면 모델은 근거 없이 `inconclusive` 를
     * 돌려준다 — 실측으로 37건 중 8건이 그랬다. 답이 정해진 질문에 세션과 요청을
     * 쓰는 것이고, 요청 수가 곧 계정 한도다.
     *
     * **결과를 지우지는 않는다.** 판정하지 못했다는 사실과 이유를 그대로 남긴다.
     */
    if (key === 'issue_assessment' && opts.pr.linkedIssues.length === 0) {
      order.push(key)
      preset.set(key, {
        name: key,
        objective: p.objective,
        status: 'inconclusive' as CheckStatus,
        explanation: '링크된 이슈가 없다 — 판정할 대상이 없어 모델에게 묻지 않았다.',
        resolution: 'PR 본문에 `Closes #123` 처럼 이슈를 링크하면 다음 리뷰에서 판정한다.',
      })
      onProgress?.(`${key} 체크: 건너뜀 — 링크된 이슈가 없다`)
      continue
    }
    const extra =
      key === 'title' && opts.config.title?.requirements !== undefined
        ? `\n\n추가 요건:\n${opts.config.title.requirements}`
        : ''
    order.push(key)
    jobs.push({ name: key, objective: p.objective, instructions: p.instructions + extra })
  }

  const custom = opts.config.custom_checks ?? []
  // **설정 오류를 조용히 넘기지 않는다.** 돌리지 않았다는 사실과 이유를 남긴다.
  for (const issue of validateCustomChecks(custom)) {
    configIssues.push(`커스텀 체크 \`${issue.name}\`: ${issue.problem}`)
  }
  const badNames = new Set(validateCustomChecks(custom).map((i) => i.name))
  for (const c of custom) {
    if (modeOf(c) === 'off') continue
    if (badNames.has(c.name.trim())) continue
    order.push(c.name.trim())
    jobs.push({
      name: c.name.trim(),
      objective: c.instructions.split('\n')[0] ?? c.name,
      instructions: c.instructions,
      ...(c.allowBuild === true ? { allowBuild: true } : {}),
    })
  }

  // `allow_build` 는 신뢰 목록을 요구한다. **조용히 무시하지 않는다** —
  // 사용자가 켰는데 안 돌면 왜 안 되는지 알아야 한다.
  if (opts.trusted !== true) {
    for (const job of jobs) {
      if (job.allowBuild !== true) continue
      job.allowBuild = false
      configIssues.push(
        `커스텀 체크 \`${job.name}\`: \`allow_build\` 는 신뢰한 리포에서만 열린다 — ` +
          '`veriqo trust` 로 등록한 뒤 다시 돌리라. 지금은 읽기 전용으로 돈다.',
      )
    }
  }

  return { jobs, order, preset, configIssues }
}

/**
 * 리뷰 세션에 체크를 **함께 싣기** 위한 조각들.
 *
 * 실측 (2026-09-21): 계정 요청의 37% 가 체크 세션, 23% 가 워크스루 세션이었다 —
 * 본 리뷰는 41% 였다. 요청 수가 곧 무료 모델의 한도이므로, 보조 세션을 없애면 같은
 * 한도에서 리뷰를 더 돌릴 수 있다. 체크는 코드를 탐색할 필요가 없는 판정이고 리뷰
 * 세션은 이미 diff 와 PR 맥락을 들고 있다.
 *
 * **줄이 없을 때는 쓰지 않는다** — 따로 띄우면 본 세션과 동시에 끝나 PR 하나가 더 빠르다.
 * 자리가 밀릴 때만 합친다(호출자가 정한다).
 */
export type FoldOptions = Pick<
  RunChecksOptions,
  'config' | 'pr' | 'trusted' | 'cache' | 'model' | 'provider' | 'executable'
>

export function foldedChecks(
  opts: FoldOptions,
):
  | { key: string; instructions: string; schema: unknown; plan: ReturnType<typeof planChecks> }
  | undefined {
  const plan = planChecks(opts)
  // **이미 판정한 것은 싣지 않는다.** 캐시는 세션을 합칠 때도 그대로 쓴다.
  if (opts.cache !== undefined) {
    const model = modelKey(opts as RunChecksOptions)
    plan.jobs = plan.jobs.filter((j) => {
      const hit = opts.cache?.load(checkFingerprint(j.name, opts, model))
      if (hit === undefined) return true
      plan.preset.set(j.name, hit)
      return false
    })
  }
  // 모델에게 물을 것이 없으면 실을 것도 없다.
  const readOnly = plan.jobs.filter((j) => j.allowBuild !== true)
  if (readOnly.length === 0) return undefined
  return {
    key: 'checks',
    plan,
    schema: batchCheckSchema(readOnly.map((j) => j.name)),
    instructions: [
      '---',
      '',
      '# 추가 산출물: pre-merge 체크',
      '',
      '리뷰와 **별개로** 아래 기준을 각각 판정한다. 결함을 찾는 것이 아니라 기준 하나하나에',
      '답하는 것이다. 판정은 최종 JSON 의 `checks` 키에 담는다.',
      '',
      buildBatchCheckPrompt({ checks: readOnly, pr: opts.pr, omitDiff: true }),
    ].join('\n'),
  }
}

/** 리뷰 세션이 함께 낸 체크 판정을 읽는다. 빠진 기준은 `inconclusive` 다 */
export function readFoldedChecks(
  raw: unknown,
  plan: ReturnType<typeof planChecks>,
  opts: FoldOptions,
  onProgress?: (line: string) => void,
): CheckResult[] {
  const config = opts.config
  const readOnly = plan.jobs.filter((j) => j.allowBuild !== true)
  const verdicts = parseBatchVerdicts(
    raw,
    readOnly.map((j) => j.name),
    parseVerdict,
  )
  const byName = new Map<string, CheckResult>(plan.preset)
  for (const job of readOnly) {
    const v = verdicts.get(job.name)
    const mode = modeFor(job.name, config)
    if (v === undefined) {
      onProgress?.(`${job.name} 체크: 판정 못 함 — 리뷰 세션의 답에 이 기준이 없었다`)
      byName.set(job.name, failed(job, mode, '리뷰 세션의 답에 이 기준이 없었다'))
      continue
    }
    onProgress?.(`${job.name} 체크: ${v.status}`)
    byName.set(job.name, toCheckResult(job.name, job.objective, v, mode))
  }
  const out: CheckResult[] = []
  for (const name of plan.order) {
    const r = byName.get(name)
    if (r !== undefined) out.push(r)
  }
  // 판정한 것만 남긴다 — `inconclusive` 는 판정이 아니라 실패다.
  if (opts.cache !== undefined) {
    const model = modelKey(opts as RunChecksOptions)
    for (const r of out) {
      if (r.status === 'inconclusive' || plan.preset.has(r.name)) continue
      opts.cache.save(checkFingerprint(r.name, opts, model), r)
    }
  }
  return out
}

export async function runPreMergeChecks(opts: RunChecksOptions): Promise<RunChecksResult> {
  const usage: ReviewUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0 }
  const results: CheckResult[] = []
  const { jobs, order, preset, configIssues } = planChecks(opts)

  /**
   * **읽기 전용 체크는 한 세션에서 판정한다.**
   *
   * 체크마다 세션을 띄우면 제목·설명·이슈에 세션이 셋 뜬다. 셋 다 코드를 탐색할
   * 필요가 없는 질문인데 Devin 경로에서는 각각 에이전트 세션이라, 계정 전체의
   * 동시 세션 자리를 나눠 쓰며 PR 마다 몇 분씩 먹었다.
   *
   * `allow_build` 체크는 셸이 필요해 툴 정책이 다르므로 따로 돈다.
   */
  /**
   * **이미 판정한 것은 다시 묻지 않는다.** 남은 것만 세션에 싣는다 — 전부 캐시에
   * 있으면 세션이 아예 뜨지 않는다.
   */
  const model = modelKey(opts)
  const fromCache = new Map<string, CheckResult>()
  const todo: CheckJob[] = []
  for (const job of jobs) {
    const hit = opts.cache?.load(checkFingerprint(job.name, opts, model))
    if (hit === undefined) {
      todo.push(job)
      continue
    }
    fromCache.set(job.name, hit)
    opts.onProgress?.(`${job.name} 체크: 같은 입력의 판정을 다시 쓴다 (${hit.status})`)
  }

  const readOnly = todo.filter((j) => j.allowBuild !== true)
  const building = todo.filter((j) => j.allowBuild === true)
  const byName = new Map<string, CheckResult>([...preset, ...fromCache])
  if (readOnly.length >= 2) {
    for (const r of await runBatch(readOnly, opts, usage)) byName.set(r.name, r)
  } else {
    for (const job of readOnly) byName.set(job.name, await runOne(job, opts, usage))
  }
  const limit = Math.max(1, opts.concurrency ?? DEFAULT_CONCURRENCY)
  for (let i = 0; i < building.length; i += limit) {
    const batch = building.slice(i, i + limit)
    for (const r of await Promise.all(batch.map(async (job) => await runOne(job, opts, usage)))) {
      byName.set(r.name, r)
    }
  }
  // 설정에 적힌 순서를 지킨다 — 표의 순서가 매번 바뀌면 안 된다.
  for (const name of order) {
    const r = byName.get(name)
    if (r !== undefined) results.push(r)
  }

  /**
   * **판정한 것만 남긴다.** `inconclusive` 는 판정이 아니라 실패다 — 저장하면 일시적인
   * 모델 오류가 그 입력에 굳어 다음 실행이 다시 시도할 기회를 잃는다.
   */
  for (const r of results) {
    if (r.status === 'inconclusive' || fromCache.has(r.name) || preset.has(r.name)) continue
    opts.cache?.save(checkFingerprint(r.name, opts, model), r)
  }

  return { results, usage, configIssues }
}

/** 읽기 전용 체크 여럿을 한 세션에서 판정한다. 빠진 기준은 `inconclusive` 다 */
async function runBatch(
  jobs: readonly JobLike[],
  opts: RunChecksOptions,
  usage: ReviewUsage,
): Promise<CheckResult[]> {
  const names = jobs.map((j) => j.name)
  const prompt = buildBatchCheckPrompt({ checks: jobs, pr: opts.pr })
  try {
    const handle = runModel(
      prompt,
      {
        cwd: opts.cwd,
        ...REVIEW_TOOL_POLICY,
        jsonSchema: batchCheckSchema(names),
        ...(opts.model !== undefined ? { model: opts.model } : {}),
        ...(opts.effort !== undefined ? { effort: opts.effort as never } : {}),
        ...(opts.executable !== undefined ? { executable: opts.executable } : {}),
      },
      checkProvider(opts),
    )
    const result = await collectOne(handle)

    // **판정보다 먼저 회계한다.** 오류로 끝난 호출도 돈은 나갔다.
    usage.inputTokens += result?.usage?.inputTokens ?? 0
    usage.outputTokens += result?.usage?.outputTokens ?? 0
    usage.cacheReadTokens += result?.usage?.cacheReadInputTokens ?? 0
    usage.costUsd += result?.costUsd ?? 0

    const whole = (reason: string): CheckResult[] =>
      jobs.map((j) => failLogged(opts, j, modeFor(j.name, opts.config), reason))
    if (result === undefined) return whole('result 이벤트 없이 끝났다')
    if (result.isError) return whole(`모델이 오류로 끝났다 (${result.subtype})`)
    if (didNoWork(result)) return whole('모델이 아무 작업도 하지 않았다')

    const verdicts = parseBatchVerdicts(result.structuredOutput, names, parseVerdict)
    return jobs.map((job) => {
      const mode = modeFor(job.name, opts.config)
      const v = verdicts.get(job.name)
      if (v === undefined) return failLogged(opts, job, mode, '묶음 판정에 이 기준의 답이 없었다')
      opts.onProgress?.(`${job.name} 체크: ${v.status}`)
      return toCheckResult(job.name, job.objective, v, mode)
    })
  } catch (e) {
    // 세션 하나가 실패하면 그 안의 체크가 전부 판정되지 않은 것이다.
    const reason = e instanceof Error ? e.message : String(e)
    return jobs.map((j) => failLogged(opts, j, modeFor(j.name, opts.config), reason))
  }
}

type JobLike = { name: string; objective: string; instructions: string; allowBuild?: boolean }

async function runOne(
  job: JobLike,
  opts: RunChecksOptions,
  usage: ReviewUsage,
): Promise<CheckResult> {
  const mode = modeFor(job.name, opts.config)
  const prompt = buildCheckPrompt({
    objective: job.objective,
    instructions: job.instructions,
    pr: opts.pr,
    ...(job.allowBuild === true ? { allowBuild: true } : {}),
  })

  try {
    const handle = runModel(
      prompt,
      {
        cwd: opts.cwd,
        // 체크도 **읽기 전용**이다. 리뷰와 같은 툴 락을 쓴다 (ADR-0010).
        // `allow_build` 를 켠 체크만 `Bash` 가 더해진다 — 쓰기 툴은 그때도 없다.
        ...(job.allowBuild === true ? BUILD_CHECK_TOOL_POLICY : REVIEW_TOOL_POLICY),
        jsonSchema: CHECK_SCHEMA,
        ...(opts.model !== undefined ? { model: opts.model } : {}),
        ...(opts.effort !== undefined ? { effort: opts.effort as never } : {}),
        ...(opts.executable !== undefined ? { executable: opts.executable } : {}),
      },
      checkProvider(opts),
    )

    const result = await collectOne(handle)

    // **판정보다 먼저 회계한다.** 오류로 끝난 호출도 돈은 나갔다.
    usage.inputTokens += result?.usage?.inputTokens ?? 0
    usage.outputTokens += result?.usage?.outputTokens ?? 0
    usage.cacheReadTokens += result?.usage?.cacheReadInputTokens ?? 0
    usage.costUsd += result?.costUsd ?? 0

    if (result === undefined) return failLogged(opts, job, mode, 'result 이벤트 없이 끝났다')
    if (result.isError)
      return failLogged(opts, job, mode, `claude 가 오류로 끝났다 (${result.subtype})`)
    if (didNoWork(result)) return failLogged(opts, job, mode, 'claude 가 아무 작업도 하지 않았다')

    const parsed = parseVerdict(result.structuredOutput)
    if (parsed === undefined) return failLogged(opts, job, mode, '구조화 출력을 읽지 못했다')

    opts.onProgress?.(`${job.name} 체크: ${parsed.status}`)
    return toCheckResult(job.name, job.objective, parsed, mode)
  } catch (e) {
    // 한 체크의 실패가 나머지를 막지 않는다.
    return failLogged(opts, job, mode, e instanceof Error ? e.message : String(e))
  }
}

/**
 * 돌리지 못한 체크는 **`inconclusive`** 다.
 *
 * `error` 로 하면 모델 오류가 머지를 막고, `passed` 로 하면 검사하지 않은 것을
 * 통과로 만든다. 둘 다 거짓이다.
 */
/**
 * 판정하지 못한 체크. **이유를 로그에도 남긴다.**
 *
 * 이유가 PR 코멘트에만 있으면 운영 중에 원인을 찾을 수 없다 — 로그에는
 * `pre-merge 체크: ❓ Inconclusive 4` 만 남아 세션 DB 를 뒤져야 했다.
 */
function failLogged(
  opts: RunChecksOptions,
  job: JobLike,
  mode: string,
  reason: string,
): CheckResult {
  opts.onProgress?.(`${job.name} 체크: 판정 못 함 — ${reason.slice(0, 200)}`)
  return failed(job, mode, reason)
}

function failed(job: JobLike, _mode: string, reason: string): CheckResult {
  return {
    name: job.name,
    objective: job.objective,
    status: 'inconclusive' as CheckStatus,
    explanation: `체크를 돌리지 못했다: ${reason}`,
    resolution: '`@veriqo run pre-merge checks` 로 다시 돌릴 수 있다.',
  }
}

function modeFor(name: string, config: PreMergeConfig) {
  if (name === 'title') return modeOf(config.title)
  if (name === 'description') return modeOf(config.description)
  if (name === 'issue_assessment') return modeOf(config.issue_assessment)
  const c = config.custom_checks?.find((x) => x.name.trim() === name)
  return modeOf(c)
}

type ResultEvent = Extract<ProviderEvent, { type: 'result' }>

async function collectOne(handle: ReturnType<typeof runModel>): Promise<ResultEvent | undefined> {
  let result: ResultEvent | undefined
  for await (const ev of handle.events) {
    if (ev.type === 'result') result = ev
  }
  return result
}

/**
 * 구조화 출력을 판정으로 읽는다.
 *
 * **스키마를 믿지 않고 다시 본다.** `--json-schema` 가 대부분 지켜지지만,
 * 어긋난 출력을 그대로 쓰면 `status` 가 undefined 인 체크 결과가 표에 뜬다.
 */
export function parseVerdict(raw: unknown): AgentVerdict | undefined {
  if (raw === null || typeof raw !== 'object') return undefined
  const o = raw as Record<string, unknown>
  const status = o.status
  if (status !== 'passed' && status !== 'violated' && status !== 'inconclusive') return undefined
  if (typeof o.explanation !== 'string' || o.explanation.trim() === '') return undefined
  return {
    status,
    explanation: o.explanation,
    ...(typeof o.resolution === 'string' && o.resolution !== ''
      ? { resolution: o.resolution }
      : {}),
  }
}
