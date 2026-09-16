import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { CodeRabbitConfig } from '@veriqo/config'
import {
  availableRunners,
  type CiFile,
  type Diagnostic,
  dedupeDiagnostics,
  detectCiTools,
  executeTool,
  filterToChangedLines,
  formatSkip,
  hasParser,
  isCiConfigPath,
  type Profile,
  planTools,
  sortDiagnostics,
  TOOLS,
  type ToolPlan,
} from '@veriqo/tools'
import type { FileDiff } from '../diff/parse.js'
import { git } from '../git/run.js'
import { Semaphore } from './pool.js'

/**
 * 정적분석 계층을 리뷰 파이프라인에 붙인다 (ADR-0005 2계층).
 *
 * **값싼 경로를 먼저 쓴다.** 린터가 잡을 수 있는 것을 Opus 6차원에게 시키는 것은
 * 낭비이고, 린터가 이미 잡은 것을 리뷰어가 또 지적하면 순수한 소음이다 —
 * 그래서 진단을 컨텍스트 팩에 넣어 "다시 지적하지 마라"고 알린다 (ADR-0009).
 *
 * 툴 실패는 **리뷰를 막지 않는다.** 린터 하나가 깨져서 리뷰가 안 되면 안 된다.
 */

export type StaticAnalysisResult = {
  /** 변경된 줄에 걸친 진단 */
  diagnostics: Diagnostic[]
  /** 실제로 돌린 툴 id */
  ran: string[]
  /** 건너뛴 툴과 사유 (사람이 읽는 한 줄) */
  skipped: string[]
  /** 실행에 실패한 툴과 오류 */
  failed: Array<{ toolId: string; error: string }>
  durationMs: number
}

/** diff 에서 파일별 변경된(추가·문맥 아님) 줄 번호를 모은다 */
export function changedLineNumbers(files: readonly FileDiff[]): Map<string, Set<number>> {
  const out = new Map<string, Set<number>>()
  for (const f of files) {
    const lines = new Set<number>()
    for (const h of f.hunks) {
      for (const l of h.lines) {
        // 추가된 줄만 본다. 삭제된 줄에는 새 파일의 줄 번호가 없고,
        // 문맥 줄의 위반은 이 변경이 만든 것이 아니다.
        if (l.kind === 'add' && l.newLine !== undefined) lines.add(l.newLine)
      }
    }
    if (lines.size > 0) out.set(f.path, lines)
  }
  return out
}

/** 설정의 profile 을 툴 profile 로 좁힌다. 기본은 chill (ADR-0009 소음 우선) */
export function toolProfile(config: CodeRabbitConfig): Profile {
  return config.reviews?.profile === 'assertive' ? 'assertive' : 'chill'
}

/**
 * 툴 설정·프로젝트 파일을 한 번에 읽는다.
 *
 * 존재 확인과 내용 읽기를 **같이** 한다: `planTool` 의 `readConfig` 가 동기이고
 * (판정을 순수 함수로 두기 위해), 설정 내용은 안전성 검사에 반드시 필요하다.
 * 후보가 툴당 몇 개뿐이라 전부 읽어도 비용이 작다.
 */
async function probeRepoFiles(repoRoot: string): Promise<Map<string, string>> {
  const candidates = new Set<string>()
  for (const t of TOOLS) {
    for (const c of t.configFiles) candidates.add(c)
    for (const r of t.requiredProjectFiles ?? []) candidates.add(r)
  }
  const found = new Map<string, string>()
  await Promise.all(
    [...candidates].map(async (name) => {
      try {
        found.set(name, await readFile(join(repoRoot, name), 'utf8'))
      } catch {
        // 없으면 없는 것이다
      }
    }),
  )
  return found
}

/** CI 설정 파일을 읽는다. `git ls-files` 로 추적 중인 것만 본다 */
async function loadCiFiles(repoRoot: string): Promise<CiFile[]> {
  let listing: string
  try {
    listing = await git(['ls-files', '-z'], { cwd: repoRoot })
  } catch {
    return []
  }
  const paths = listing.split('\0').filter((p) => p !== '' && isCiConfigPath(p))
  const out: CiFile[] = []
  await Promise.all(
    paths.map(async (p) => {
      try {
        out.push({ path: p, content: await readFile(join(repoRoot, p), 'utf8') })
      } catch {
        // 읽을 수 없으면 건너뛴다
      }
    }),
  )
  // 순서를 고정한다 — 감지 결과가 프롬프트에 들어가므로 결정론적이어야 한다.
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}

export type AnalyzeOptions = {
  repoRoot: string
  files: readonly FileDiff[]
  config: CodeRabbitConfig
  /** 동시 실행 한도. 리뷰어와 예산을 나눠 쓴다 */
  concurrency?: number
  /**
   * 프로비저닝 캐시 경로 (ADR-0005 2계층).
   *
   * **없으면 캐시를 보지 않는다** — 사용자가 `veriqo tools --install --yes`
   * 를 치지 않았으면 우리도 없는 것처럼 동작해야 한다.
   */
  toolsCacheDir?: string
  onProgress?: (line: string) => void
}

/**
 * 변경 파일에 대해 정적분석을 돌린다.
 *
 * 순서가 중요하다: **판정 → 실행 → 필터**. 판정에서 대부분이 걸러지므로
 * (확장자 불일치·CI 중복·설정 위험) 실제로 도는 툴은 몇 개 안 된다.
 */
export async function runStaticAnalysis(opts: AnalyzeOptions): Promise<StaticAnalysisResult> {
  const started = Date.now()
  const changedPaths = opts.files.filter((f) => !f.binary).map((f) => f.path)
  const result: StaticAnalysisResult = {
    diagnostics: [],
    ran: [],
    skipped: [],
    failed: [],
    durationMs: 0,
  }
  if (changedPaths.length === 0) {
    result.durationMs = Date.now() - started
    return result
  }

  const [configs, ciFiles, runners] = await Promise.all([
    probeRepoFiles(opts.repoRoot),
    loadCiFiles(opts.repoRoot),
    availableRunners(
      TOOLS.map((t) => t.id),
      opts.repoRoot,
      // 프로비저닝 캐시를 **마지막 순위로** 본다 (ADR-0005 2계층).
      // 사용자가 `veriqo tools --install --yes` 로 받아 둔 것만 여기 있다 —
      // 우리가 리뷰 중에 받는 일은 없다.
      opts.toolsCacheDir,
    ),
  ])

  const plans = planTools(TOOLS, {
    changedPaths,
    repoFiles: new Set(configs.keys()),
    profile: toolProfile(opts.config),
    ciTools: detectCiTools(ciFiles),
    availableRunners: runners,
    readConfig: (name) => configs.get(name),
  })

  const runnable: Array<Extract<ToolPlan, { run: true }>> = []
  for (const p of plans) {
    if (p.run) {
      // 파서가 없으면 돌려도 결과를 읽을 수 없다.
      if (hasParser(p.tool.id)) runnable.push(p)
      else result.skipped.push(`${p.tool.displayName}: 출력 파서가 아직 없다`)
    } else {
      result.skipped.push(formatSkip(p))
    }
  }

  const sem = new Semaphore(opts.concurrency ?? 4)
  const collected: Diagnostic[] = []
  await Promise.all(
    runnable.map((p) =>
      sem.run(async () => {
        const r = await executeTool(p, { repoRoot: opts.repoRoot })
        if (!r.ok) {
          // 툴 실패가 리뷰를 막지 않는다.
          result.failed.push({ toolId: r.toolId, error: r.error })
          opts.onProgress?.(`${p.tool.displayName}: 실패 — ${r.error}`)
          return
        }
        result.ran.push(r.toolId)
        collected.push(...r.diagnostics)
        // **왜 조용한지 같이 말한다.** 진단 0개가 "깨끗해서"인지 "chill 이
        // 걸러서"인지 "출력을 못 읽어서"인지 구별되지 않으면, 사용자는 툴이
        // 안 도는 줄 안다.
        const why = [
          r.profileDropped !== undefined
            ? `${p.profile} 가 ${r.profileDropped}개 걸렀다`
            : undefined,
          r.unparsed === true ? '출력을 읽지 못했다 — 형식이 바뀌었을 수 있다' : undefined,
        ].filter((x) => x !== undefined)
        opts.onProgress?.(
          `${p.tool.displayName}: 진단 ${r.diagnostics.length}개 (${r.durationMs}ms)${
            why.length > 0 ? ` · ${why.join(' · ')}` : ''
          }`,
        )
      }),
    ),
  )

  // 변경된 줄만 남긴다. 기존 위반을 들고 오면 변경 하나에 수백 개가 붙는다.
  const changed = changedLineNumbers(opts.files)
  // 중복 제거는 열까지 본다 — 같은 줄의 서로 다른 위반을 합치면 지적을 잃는다.
  result.diagnostics = sortDiagnostics(dedupeDiagnostics(filterToChangedLines(collected, changed)))
  result.ran.sort()
  result.skipped.sort()
  result.durationMs = Date.now() - started
  return result
}
