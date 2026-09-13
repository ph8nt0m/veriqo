import type { CodeRabbitConfig, PathInstruction } from '@veriqo/config'
import { filterPaths, instructionsFor } from '@veriqo/config'
import type { Db, NewFinding } from '@veriqo/store'
import {
  activeFindings,
  deleteReview,
  findByKey,
  findReusable,
  finishReview,
  saveFindings,
  saveRejected,
  startReview,
} from '@veriqo/store'
import { patchId, reviewKey, stableHash } from '../diff/normalize.js'
import type { FileDiff } from '../diff/parse.js'
import { collectDiff, type ScopeFlags } from '../diff/scope.js'
import type {
  Category,
  Exploitability,
  Finding,
  FindingType,
  Reachability,
  Severity,
} from '../finding.js'
import { headSha } from '../git/run.js'
import {
  assemblePrompt,
  auditPrefix,
  type ContextPack,
  type Dimension,
  type RuleEntry,
} from '../prompt/assemble.js'
import { REVIEW_TOOL_POLICY, runClaude } from '../provider/claude.js'
import { didNoWork, type ProviderEvent } from '../provider/events.js'
import { parseReviewOutput, REVIEW_OUTPUT_SCHEMA, toFinding } from './schema.js'

/** 엔진 동작이 바뀌면 올린다. reviewKey 에 들어가 캐시를 무효화한다 (ADR-0003) */
export const ENGINE_VERSION = 'p5'

type ResultEvent = Extract<ProviderEvent, { type: 'result' }>

export type ReviewRequest = {
  /** 리뷰 대상 리포 루트 */
  cwd: string
  /** 안정적 리포 식별자. 예: `github.com/acme/app` */
  repoId: string
  scope?: ScopeFlags
  config: CodeRabbitConfig
  dimensions?: readonly Dimension[]
  /** 프롬프트만 만들고 claude 를 호출하지 않는다 */
  dryRun?: boolean
  model?: string
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  /** 캐시를 무시하고 다시 리뷰한다 */
  force?: boolean
  /** 진행 상황. CLI 가 렌더링한다 */
  onProgress?: (e: ProgressEvent) => void
  /** `claude` 대신 쓸 실행 파일. 테스트에서 가짜로 바꿔 쿼터 없이 파이프라인을 검증한다 */
  executable?: string
}

export type ProgressEvent =
  | { kind: 'scope'; files: number; excluded: number }
  | { kind: 'cached'; reviewId: number; findings: number }
  | { kind: 'dimension_start'; dimension: Dimension; prefixHash: string }
  | { kind: 'tool'; dimension: Dimension; name: string }
  | { kind: 'dimension_done'; dimension: Dimension; findings: number; rejected: number }

export type ReviewUsage = {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  costUsd: number
}

export type ReviewResult = {
  reviewId: number
  patchId: string
  reviewKey: string
  /** 캐시에서 그대로 돌려준 결과인가 */
  fromCache: boolean
  files: string[]
  excluded: Array<{ path: string; pattern: string }>
  findings: Finding[]
  /** 스키마를 어겨 버린 후보 수 */
  rejectedCount: number
  usage: ReviewUsage
  /** dryRun 이면 조립된 프롬프트 */
  prompts?: Array<{ dimension: Dimension; prefixHash: string; full: string }>
}

export class ReviewError extends Error {
  /** 실패 시점까지 실제로 쓴 양. 실패해도 돈은 나갔다 */
  usage?: ReviewUsage

  constructor(message: string) {
    super(message)
    this.name = 'ReviewError'
  }
}

/** `reviews.path_instructions` 를 변경 파일에 매칭해 룰로 만든다 */
function rulesFromConfig(config: CodeRabbitConfig, files: readonly string[]): RuleEntry[] {
  const declared = (config.reviews?.path_instructions ?? []) as PathInstruction[]
  const out: RuleEntry[] = []
  const seen = new Set<string>()
  for (const f of files) {
    for (const pi of instructionsFor(f, declared)) {
      // 여러 파일이 같은 패턴에 걸리면 룰은 한 번만 넣는다 — 프리픽스가 파일
      // 순서나 개수에 따라 달라지면 캐시가 깨진다.
      const key = `${pi.path} ${pi.instructions}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ source: `path_instructions:${pi.path}`, text: pi.instructions, scope: pi.path })
    }
  }
  return out
}

/** 설정 중 리뷰 결과에 영향을 주는 부분만 해시한다 (ADR-0003) */
export function configHash(config: CodeRabbitConfig): string {
  return stableHash({
    pathInstructions: config.reviews?.path_instructions ?? [],
    pathFilters: config.reviews?.path_filters ?? [],
    profile: config.reviews?.profile ?? null,
    tone: config.tone_instructions ?? null,
    language: config.language ?? null,
  })
}

const SYSTEM_PROMPT = [
  '너는 코드 리뷰어다. 변경된 diff 에서 실제 결함을 찾는다.',
  '',
  '규칙:',
  '- 모든 finding 은 **구체적인 실패 시나리오**를 포함해야 한다.',
  '  어떤 입력·상태에서 어떤 잘못된 출력·크래시가 나오는지 써라.',
  '  그걸 쓸 수 없으면 그 finding 을 내지 마라. 이게 소음을 막는 유일한 장치다.',
  '- `snippet` 에는 문제가 되는 코드를 **원문 그대로** 넣어라. 재작성하지 마라.',
  '- 변경된 줄과 그 변경이 깨뜨리는 것만 본다. 기존 코드의 일반적 개선은 대상이 아니다.',
  '- 결함이 없으면 빈 배열을 반환한다. 채우려고 억지로 만들지 마라.',
  '- 판단에 파일을 더 봐야 하면 Read·Grep·Glob 으로 읽어라. 추측하지 마라.',
].join('\n')

/**
 * 리뷰를 1회 실행한다 (ADR-0003 · 0004).
 *
 * 멱등성: 같은 `reviewKey` 의 성공한 리뷰가 있으면 **claude 를 호출하지 않고**
 * 저장된 findings 를 돌려준다. `force` 로만 우회한다.
 */
export async function runReview(db: Db | undefined, req: ReviewRequest): Promise<ReviewResult> {
  // dryRun 은 DB 를 쓰지 않으므로 열지 않아도 된다. 가짜 객체를 넘기는 대신
  // 계약을 타입에 드러내고 여기서 한 번 확인한다.
  if (db === undefined && req.dryRun !== true) {
    throw new ReviewError('dryRun 이 아니면 DB 핸들이 필요하다')
  }
  const dimensions = req.dimensions ?? (['correctness'] as const)
  const all = await collectDiff(req.cwd, req.scope ?? {})
  if (all.length === 0) throw new ReviewError('변경된 파일이 없다')

  // 경로 필터를 patchId 계산 **전에** 적용한다. 걸러낸 파일이 patchId 에 들어가면
  // 필터를 고쳐도 캐시가 무효화되지 않는다.
  const decision = filterPaths(
    all.map((f) => f.path),
    (req.config.reviews?.path_filters ?? []) as string[],
  )
  const keep = new Set(decision.included)
  const files: FileDiff[] = all.filter((f) => keep.has(f.path))
  const excluded = decision.excluded.map((e) => ({ path: e.path, pattern: e.rule.pattern }))
  req.onProgress?.({ kind: 'scope', files: files.length, excluded: excluded.length })
  if (files.length === 0) {
    const patterns = [...new Set(excluded.map((e) => e.pattern))].join(', ')
    throw new ReviewError(`변경된 파일 ${all.length}개가 모두 경로 필터에 걸렸다: ${patterns}`)
  }

  const pid = patchId(files)
  const rules = rulesFromConfig(
    req.config,
    files.map((f) => f.path),
  )
  const key = reviewKey({
    repoId: req.repoId,
    patchId: pid,
    configHash: configHash(req.config),
    rulesHash: stableHash(rules),
    // 차원 집합이 바뀌면 결과도 달라진다 — 캐시 키에 들어가야 한다.
    engineVersion: `${ENGINE_VERSION}:${[...dimensions].sort().join('+')}`,
  })

  const pack: ContextPack = { files, rules, referenceDocs: [], linterDiagnostics: [] }

  // dryRun 은 DB 를 건드리지 않는다 — 프롬프트만 보여주는 모드다.
  if (req.dryRun === true) {
    return {
      reviewId: 0,
      patchId: pid,
      reviewKey: key,
      fromCache: false,
      files: files.map((f) => f.path),
      excluded,
      findings: [],
      rejectedCount: 0,
      usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0 },
      prompts: dimensions.map((d) => {
        const a = assemblePrompt({ systemPrompt: SYSTEM_PROMPT, pack, dimension: d })
        return { dimension: d, prefixHash: a.prefixHash, full: a.full }
      }),
    }
  }

  // dryRun 분기를 지났으므로 db 가 존재한다 (위 가드가 보장한다).
  if (db === undefined) throw new ReviewError('dryRun 이 아니면 DB 핸들이 필요하다')

  if (req.force !== true) {
    const reusable = findReusable(db, key)
    if (reusable !== undefined) {
      const rows = activeFindings(db, reusable.id)
      req.onProgress?.({ kind: 'cached', reviewId: reusable.id, findings: rows.length })
      return {
        reviewId: reusable.id,
        patchId: pid,
        reviewKey: key,
        fromCache: true,
        files: files.map((f) => f.path),
        excluded,
        findings: rows.map(rowToFinding),
        rejectedCount: 0,
        usage: {
          inputTokens: reusable.inputTokens ?? 0,
          outputTokens: reusable.outputTokens ?? 0,
          cacheReadTokens: reusable.cacheReadTokens ?? 0,
          costUsd: (reusable.costUsd ?? 0) / 1_000_000,
        },
      }
    }
  }

  // 실제로 리뷰를 돌리기로 결정한 지점이다. 여기 왔다면 force 이거나 이전 행이
  // success 가 아니다. 어느 쪽이든 **이전 행을 지우고 새로 시작한다** —
  // 같은 행에 덮어쓰면 이번에 보고되지 않은 옛 finding 이 남아서 다음 캐시
  // 조회에서 부활하고, 실패하면 멀쩡한 캐시 결과가 error 로 덮어씌워진다.
  const prior = findByKey(db, key)
  if (prior !== undefined) {
    if (prior.status === 'running') {
      throw new ReviewError(
        `같은 리뷰가 이미 실행 중이다 (리뷰 #${prior.id}). 중단된 런이면 잠시 후 다시 시도하라`,
      )
    }
    deleteReview(db, prior.id)
  }

  const sha = await headSha(req.cwd).catch(() => undefined)
  const { review } = startReview(db, {
    reviewKey: key,
    repoId: req.repoId,
    patchId: pid,
    trigger: 'cli',
    provider: 'local-claude-code',
    ...(sha !== undefined ? { headSha: sha } : {}),
  })

  const started = Date.now()
  const usage: ReviewUsage = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    costUsd: 0,
  }
  const collected: Finding[] = []
  /** id 중복 제거용. 첫 번째를 남긴다 */
  const byId = new Map<string, Finding>()
  let rejectedCount = 0

  try {
    for (const dimension of dimensions) {
      const assembled = assemblePrompt({ systemPrompt: SYSTEM_PROMPT, pack, dimension })
      // 프리픽스가 비결정론적이면 차원마다 캐시가 깨진다. 호출 전에 막는다.
      // **auditable 만 본다** — 프리픽스 전체를 보면 리뷰 대상 코드의 UUID·/tmp
      // 경로에 걸려 흔한 코드를 리뷰할 수 없게 된다.
      const issues = auditPrefix(assembled.auditable)
      if (issues.length > 0) {
        const detail = issues.map((i) => `${i.pattern} — ${i.sample}`).join('; ')
        throw new ReviewError(`프롬프트 프리픽스에 비결정론적 내용이 있다: ${detail}`)
      }
      req.onProgress?.({ kind: 'dimension_start', dimension, prefixHash: assembled.prefixHash })

      const handle = runClaude(assembled.full, {
        cwd: req.cwd,
        ...REVIEW_TOOL_POLICY,
        jsonSchema: REVIEW_OUTPUT_SCHEMA,
        ...(req.model !== undefined ? { model: req.model } : {}),
        ...(req.effort !== undefined ? { effort: req.effort } : {}),
        ...(req.executable !== undefined ? { executable: req.executable } : {}),
      })

      let result: ResultEvent | undefined
      for await (const ev of handle.events) {
        if (ev.type === 'tool_use') req.onProgress?.({ kind: 'tool', dimension, name: ev.name })
        if (ev.type === 'result') result = ev
      }
      if (result === undefined) throw new ReviewError(`${dimension}: result 이벤트 없이 끝났다`)

      // **결과 판정보다 먼저 회계한다.** 오류로 끝난 호출도 돈은 나갔다.
      // 판정 뒤에 두면 실패한 차원의 지출이 통째로 사라진다.
      usage.inputTokens += result.usage?.inputTokens ?? 0
      usage.outputTokens += result.usage?.outputTokens ?? 0
      usage.cacheReadTokens += result.usage?.cacheReadInputTokens ?? 0
      usage.costUsd += result.costUsd ?? 0

      if (result.isError) {
        throw new ReviewError(`${dimension}: claude 가 오류로 끝났다 (${result.subtype})`)
      }
      // exit 0 · is_error false 인데도 아무 작업이 없는 경우가 있다 (ADR-0001).
      if (didNoWork(result)) {
        throw new ReviewError(
          `${dimension}: claude 가 아무 작업도 하지 않았다 (턴 ${result.numTurns ?? '?'}).` +
            ' 프롬프트가 거부되었거나 슬래시 커맨드로 해석되었다',
        )
      }

      const parsed = parseReviewOutput(result.structuredOutput)
      rejectedCount += parsed.rejected.length
      if (parsed.rejected.length > 0) {
        // 버리지 않고 기록한다 — 스키마 위반율이 프롬프트 품질의 지표다 (ADR-0009).
        saveRejected(
          db,
          review.id,
          parsed.rejected.map((r) => ({
            file: '(스키마 위반)',
            dimension,
            summary: JSON.stringify(r.raw).slice(0, 500),
            rebuttal: r.reason,
          })),
        )
      }
      // id 는 라인 번호를 쓰지 않으므로(ADR-0007) 같은 파일의 동일 스니펫을 두 번
      // 지적하거나 두 차원이 같은 category 로 같은 코드를 짚으면 id 가 겹친다.
      // 여기서 접지 않으면 출력에는 2개, DB(upsert)에는 1개가 되어 개수가 갈린다.
      let kept = 0
      for (const c of parsed.candidates) {
        const f = toFinding(c, { patchId: pid, dimension })
        if (byId.has(f.id)) continue
        byId.set(f.id, f)
        collected.push(f)
        kept += 1
      }
      req.onProgress?.({
        kind: 'dimension_done',
        dimension,
        findings: kept,
        rejected: parsed.rejected.length,
      })
    }

    saveFindings(
      db,
      collected.map((f) => findingToRow(f, review.id)),
    )
    finishReview(db, review.id, {
      status: 'success',
      costUsdMicros: Math.round(usage.costUsd * 1_000_000),
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      cacheReadTokens: usage.cacheReadTokens,
      durationMs: Date.now() - started,
    })
  } catch (e) {
    // 실패한 리뷰는 `findReusable` 이 돌려주지 않으므로 재시도 대상으로 남는다.
    // **실패해도 usage 는 기록한다** — 실패 전에 완료된 차원은 실제로 돈을 썼다.
    // 비우면 DB 기반 비용 집계가 실제 지출을 0 으로 본다.
    finishReview(db, review.id, {
      status: 'error',
      statusDetail: e instanceof Error ? e.message : String(e),
      costUsdMicros: Math.round(usage.costUsd * 1_000_000),
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      cacheReadTokens: usage.cacheReadTokens,
      durationMs: Date.now() - started,
    })
    // 호출자도 지출을 알아야 한다. 예외에 usage 를 실어 보낸다.
    if (e instanceof ReviewError) e.usage = { ...usage }
    throw e
  }

  return {
    reviewId: review.id,
    patchId: pid,
    reviewKey: key,
    fromCache: false,
    files: files.map((f) => f.path),
    excluded,
    findings: collected,
    rejectedCount,
    usage,
  }
}

/** `Finding` → DB 행. confidence 는 permille 정수로 저장된다 */
export function findingToRow(f: Finding, reviewId: number): NewFinding {
  return {
    id: f.id,
    reviewId,
    file: f.file,
    lineStart: f.lineStart,
    lineEnd: f.lineEnd,
    type: f.type,
    severity: f.severity,
    category: f.category,
    effortEffort: f.effort.effort,
    effortReward: f.effort.reward,
    confidence: Math.round(f.confidence * 1000),
    verdict: f.verdict,
    shortSummary: f.shortSummary,
    summary: f.summary,
    failureScenario: f.failureScenario,
    agentPrompt: f.agentPrompt,
    provenance: f.provenance,
    suggestedPatch: f.suggestedPatch ?? null,
    comment: f.comment ?? null,
    estimatedReviewMinutes: f.estimatedReviewMinutes ?? null,
    reachability: f.reachability ?? null,
    exploitability: f.exploitability ?? null,
  }
}

/** DB 행에서 필요한 컬럼만. drizzle 행 타입에 core 를 묶지 않는다 */
export type FindingRowLike = {
  id: string
  file: string
  lineStart: number
  lineEnd: number
  type: string
  severity: string
  category: string
  effortEffort: string
  effortReward: string
  confidence: number
  verdict: string
  shortSummary: string
  summary: string
  failureScenario: string
  agentPrompt: string
  provenance: unknown
  suggestedPatch: string | null
  comment: string | null
  estimatedReviewMinutes: number | null
  reachability: string | null
  exploitability: string | null
}

/** DB 행 → `Finding` */
export function rowToFinding(r: FindingRowLike): Finding {
  const out: Finding = {
    id: r.id,
    file: r.file,
    lineStart: r.lineStart,
    lineEnd: r.lineEnd,
    type: r.type as FindingType,
    severity: r.severity as Severity,
    category: r.category as Category,
    effort: {
      effort: r.effortEffort as 'low' | 'high',
      reward: r.effortReward as 'low' | 'high',
    },
    confidence: r.confidence / 1000,
    verdict: r.verdict as Finding['verdict'],
    shortSummary: r.shortSummary,
    summary: r.summary,
    failureScenario: r.failureScenario,
    agentPrompt: r.agentPrompt,
    provenance: (r.provenance ?? { dimension: 'unknown' }) as Finding['provenance'],
  }
  if (r.suggestedPatch !== null) out.suggestedPatch = r.suggestedPatch
  if (r.comment !== null) out.comment = r.comment
  if (r.estimatedReviewMinutes !== null) out.estimatedReviewMinutes = r.estimatedReviewMinutes
  // exactOptionalPropertyTypes: Finding['reachability'] 는 undefined 를 포함하므로
  // 그 타입으로 캐스팅하면 대입이 거부된다. 옵셔널이 아닌 유니온으로 좁힌다.
  if (r.reachability !== null) out.reachability = r.reachability as Reachability
  if (r.exploitability !== null) out.exploitability = r.exploitability as Exploitability
  return out
}
