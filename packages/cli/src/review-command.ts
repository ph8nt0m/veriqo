import { formatIssue, loadConfig } from '@veriqo/config'
import {
  DIMENSIONS,
  type Dimension,
  type ProgressEvent,
  providerFromEnv,
  ReviewError,
  renderJson,
  renderText,
  repoIdentity,
  repoRoot,
  runReview,
  type ScopeFlags,
  scanRiskyFiles,
  ToolLockError,
  trustWarning,
  validateScope,
} from '@veriqo/core'
import { closeDb, openDb, upsertRepo } from '@veriqo/store'
import { trustStateOf } from './admin-commands.js'
import { delegateReview } from './daemon-command.js'

/**
 * `veriqo review` (ADR-0003 · 0007).
 *
 * 종료 코드는 **실행 성공 여부**만 나타낸다. finding 존재로 실패시키지 않는다 —
 * 게이팅은 P12 의 `--fail-on` 이 담당한다. 그때까지 리뷰는 관측 도구다.
 */

export type ReviewFlags = {
  base?: string
  baseCommit?: string
  committed?: boolean
  uncommitted?: boolean
  includeUntracked?: boolean
  dir?: string
  json?: boolean
  dryRun?: boolean
  force?: boolean
  effort?: string
  model?: string
  color?: boolean
  cwd?: string
  /** 적대적 검증을 끈다. 정밀도를 포기하는 선택이다 */
  noVerify?: boolean
  /** 여섯 관점을 한 세션에서 본다 */
  combined?: boolean
  /** 바뀐 파일의 전문을 프롬프트에 싣는다 */
  fullFiles?: boolean
  /** 정적분석을 끈다 */
  noStaticAnalysis?: boolean
  strictness?: 1 | 2 | 3
  minConfidence?: number
  /** 문서·락파일만 바뀐 변경도 리뷰한다 */
  noSkipRules?: boolean
  concurrency?: number
  dimensions?: string[]
}

/** 차원 이름을 검증한다. 오타를 조용히 무시하면 그 차원이 안 돈 줄 모른다 */
function parseDimensions(raw: readonly string[]): Dimension[] {
  const out: Dimension[] = []
  for (const name of raw) {
    if (!(DIMENSIONS as readonly string[]).includes(name)) {
      throw new ReviewError(`알 수 없는 차원: ${name} (${DIMENSIONS.join(' | ')})`)
    }
    out.push(name as Dimension)
  }
  return out
}

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const
type Effort = (typeof EFFORTS)[number]

function parseEffort(raw: string | undefined): Effort | undefined {
  if (raw === undefined) return undefined
  if ((EFFORTS as readonly string[]).includes(raw)) return raw as Effort
  throw new ReviewError(`--effort 값이 잘못됐다: ${raw} (${EFFORTS.join(' | ')})`)
}

/** 진행 상황을 stderr 로 낸다 — stdout 은 결과 전용이다 (파이프 가능하게) */
function progressLine(e: ProgressEvent): string | undefined {
  switch (e.kind) {
    case 'scope':
      return `파일 ${e.files}개${e.excluded > 0 ? ` (필터 제외 ${e.excluded}개)` : ''}`
    case 'cached':
      return `캐시 재사용 — 리뷰 #${e.reviewId}, finding ${e.findings}개`
    case 'dimension_start':
      return `${e.dimension} 시작 (프리픽스 ${e.prefixHash})`
    case 'dimension_reused':
      return `${e.dimension} 이어 돌리기 — 지난 시도의 출력을 쓴다`
    case 'tool':
      return undefined // 툴 호출은 너무 잦다. 카운트만 마지막에 낸다
    case 'dimension_done':
      return `${e.dimension} 완료 — finding ${e.findings}개${e.rejected > 0 ? `, 스키마 위반 ${e.rejected}개` : ''}`
    case 'masked':
      return e.line
    case 'skipped':
      // 리뷰가 안 돈 것과 결함이 없는 것은 다르다 (ADR-0020).
      return `리뷰를 건너뛴다: ${e.reason}`
    case 'merged':
      return `차원 간 중복 ${e.count}개를 접었다`
    case 'gated':
      return e.held === 0 ? undefined : `게이트: ${e.posted}개 게시, ${e.held}개 보류`
    case 'analysis':
      return `정적분석 ${e.line}`
    case 'analysis_done':
      return e.ran.length === 0 && e.diagnostics === 0
        ? `정적분석: 돌릴 툴이 없다 (건너뜀 ${e.skipped})`
        : `정적분석 완료 — ${e.ran.join(', ') || '없음'} · 진단 ${e.diagnostics}개` +
            `${e.failed > 0 ? `, 실패 ${e.failed}` : ''} (${(e.durationMs / 1000).toFixed(1)}초)`
    case 'verify_start':
      return undefined // 시작만으로는 정보가 없다. 결과에서 한 줄 낸다
    case 'verify_done':
      return `검증 ${e.findingId.slice(0, 8)} → ${e.verdict}${e.verdict === 'REJECTED' ? `: ${e.rebuttal.slice(0, 120)}` : ''}`
    default:
      return undefined
  }
}

export type CommandIo = {
  stdout: (s: string) => void
  stderr: (s: string) => void
}

export async function reviewCommand(flags: ReviewFlags, io: CommandIo): Promise<number> {
  const cwd = flags.cwd ?? process.cwd()

  const scope: ScopeFlags = {}
  if (flags.committed === true) scope.committed = true
  if (flags.uncommitted === true) scope.uncommitted = true
  if (flags.includeUntracked === true) scope.includeUntracked = true
  if (flags.base !== undefined) scope.base = flags.base
  if (flags.baseCommit !== undefined) scope.baseCommit = flags.baseCommit
  if (flags.dir !== undefined) scope.dir = flags.dir
  // 충돌하는 플래그는 git 을 돌리기 전에 거른다 (ADR-0003).
  validateScope(scope)

  const root = await repoRoot(cwd)
  if (root === undefined) {
    throw new ReviewError(`git 리포가 아니다: ${cwd}`)
  }
  const config = await loadConfig({ repoRoot: root })
  for (const issue of config.issues) io.stderr(`설정: ${formatIssue(issue)}`)

  const repoId = await repoIdentity(root)

  // 신뢰 목록에 없는 리포에 실행 가능 설정이 있으면 알린다 (ADR-0010).
  // **거부하지 않는다** — 격리가 실제로 동작하므로 거부는 과잉이고, 거부하면
  // 사용자가 신뢰 목록을 형식적으로 채우게 된다.
  const risky = await scanRiskyFiles(root)
  if (risky.length > 0) {
    const warn = trustWarning({ files: risky, trusted: trustStateOf(repoId).trusted }, repoId)
    if (warn !== undefined) io.stderr(warn)
  }

  const toolCounts = new Map<string, number>()

  // 데몬이 떠 있으면 위임한다. **사용자에게 데몬 존재 여부가 보이지 않아야 한다**
  // (ADR-0012) — 위임에 실패하면 조용히 인프로세스로 떨어진다.
  // dryRun·JSON 출력은 위임하지 않는다: 부작용 없는 모드이고 출력 형식이 다르다.
  if (flags.dryRun !== true && flags.json !== true) {
    const delegated = await delegateReview(
      {
        cwd: root,
        scope,
        ...(flags.force === true ? { force: true } : {}),
        ...(flags.noVerify === true ? { verify: false } : {}),
        ...(flags.combined === true ? { combined: true } : {}),
        ...(flags.fullFiles === true ? { fullFiles: true } : {}),
        ...(flags.noStaticAnalysis === true ? { staticAnalysis: false } : {}),
        ...(flags.noSkipRules === true ? { noSkipRules: true } : {}),
        ...(flags.concurrency !== undefined ? { concurrency: flags.concurrency } : {}),
        ...(flags.dimensions !== undefined
          ? { dimensions: parseDimensions(flags.dimensions) }
          : {}),
        ...(flags.model !== undefined ? { model: flags.model } : {}),
        ...(parseEffort(flags.effort) !== undefined ? { effort: parseEffort(flags.effort) } : {}),
        ...(flags.strictness !== undefined || flags.minConfidence !== undefined
          ? {
              gate: {
                ...(flags.strictness !== undefined ? { strictness: flags.strictness } : {}),
                ...(flags.minConfidence !== undefined
                  ? { minConfidence: flags.minConfidence }
                  : {}),
              },
            }
          : {}),
      },
      (l) => io.stderr(l),
    )
    if (delegated.delegated) {
      const b = delegated.body as { findings?: number; held?: number; skipped?: string }
      io.stdout(
        b.skipped !== undefined
          ? `리뷰를 건너뛰었다: ${b.skipped}`
          : `finding ${b.findings ?? 0}개 (보류 ${b.held ?? 0}개) — 데몬에서 실행했다`,
      )
      return 0
    }
  }

  // dryRun 은 DB 를 열지 않는다 — 부작용 없이 프롬프트만 보려는 모드다.
  const db = flags.dryRun === true ? undefined : openDb()
  // 리포를 등록해 둔다 — 신뢰 상태와 리뷰 이력이 붙을 대상이다.
  if (db !== undefined) upsertRepo(db, { repoId, path: root })
  try {
    const result = await runReview(db, {
      cwd: root,
      repoId,
      scope,
      config: config.config,
      /**
       * **`pr` 경로와 같은 프로바이더를 쓴다.**
       *
       * 여기 빠뜨렸더니 `VERIQO_PROVIDER=openrouter` 로 돌린 비교 리뷰가
       * 조용히 `claude` 로 갔다 — 아끼려던 한도를 그대로 태우면서, 결과는
       * 새 모델이 낸 것처럼 보였다. 진입점이 둘인데 한쪽만 배선하면
       * 덜 쓰이는 쪽이 아니라 **먼저 시험하는 쪽**이 틀린다.
       */
      provider: providerFromEnv(process.env),
      ...(flags.dryRun === true ? { dryRun: true } : {}),
      ...(flags.force === true ? { force: true } : {}),
      ...(flags.noVerify === true ? { verify: false } : {}),
      ...(flags.combined === true ? { combined: true } : {}),
      ...(flags.fullFiles === true ? { fullFiles: true } : {}),
      ...(flags.noStaticAnalysis === true ? { staticAnalysis: false } : {}),
      ...(flags.noSkipRules === true ? { noSkipRules: true } : {}),
      ...(flags.strictness !== undefined || flags.minConfidence !== undefined
        ? {
            gate: {
              ...(flags.strictness !== undefined ? { strictness: flags.strictness } : {}),
              ...(flags.minConfidence !== undefined ? { minConfidence: flags.minConfidence } : {}),
            },
          }
        : {}),
      ...(flags.concurrency !== undefined ? { concurrency: flags.concurrency } : {}),
      ...(flags.dimensions !== undefined ? { dimensions: parseDimensions(flags.dimensions) } : {}),
      ...(flags.model !== undefined ? { model: flags.model } : {}),
      ...(parseEffort(flags.effort) !== undefined
        ? { effort: parseEffort(flags.effort) as Effort }
        : {}),
      onProgress: (e: ProgressEvent) => {
        if (e.kind === 'tool') toolCounts.set(e.name, (toolCounts.get(e.name) ?? 0) + 1)
        const line = progressLine(e)
        if (line !== undefined) io.stderr(line)
      },
    })

    if (toolCounts.size > 0) {
      const detail = [...toolCounts.entries()].map(([n, c]) => `${n}×${c}`).join(' ')
      io.stderr(`툴 호출: ${detail}`)
    }

    io.stdout(
      flags.json === true
        ? renderJson(result)
        : renderText(result, { color: flags.color ?? false }),
    )

    // 실행이 성공했으면 0. finding 이 있어도 0 이다 — 게이팅은 P12 의 --fail-on 이다.
    return 0
  } finally {
    if (db !== undefined) closeDb(db)
  }
}

/** 사용자에게 보여줄 오류 메시지. 스택 트레이스를 내지 않는다 */
export function formatError(e: unknown): string {
  if (e instanceof ToolLockError) {
    return [
      e.message,
      '',
      'Veriqo 는 리뷰를 읽기 전용으로 실행한다. 이 락이 깨지면 리뷰 대상 리포의',
      '코드가 실행될 수 있으므로 진행하지 않는다.',
    ].join('\n')
  }
  if (e instanceof ReviewError && e.usage !== undefined) {
    // 실패해도 그때까지 쓴 돈은 알려준다.
    return `${e.message}\n(실패 전 지출: $${e.usage.costUsd.toFixed(4)}, 출력 ${e.usage.outputTokens} 토큰)`
  }
  if (e instanceof Error) return e.message
  return String(e)
}
