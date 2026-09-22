import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { loadConfig } from '@veriqo/config'
import {
  ENGINE_VERSION,
  type Finding,
  git,
  providerFromEnv,
  REVIEW_EFFORT,
  REVIEW_MODEL,
  runReview,
} from '@veriqo/core'
import { openDb } from '@veriqo/store'
import { CASES, CLEAN_CASES, DEFECT_CASES, RUNNABLE, type SeedCase } from './cases.ts'
import { scoreCase, type Verdict } from './score.ts'

/**
 * 차분 하네스 (P6).
 *
 * 시드 버그 스위트를 돌려 **기준선 수치**를 만든다. 프롬프트를 바꿀 때마다
 * 이걸 돌려 회귀를 본다 — 측정 없이 품질 작업을 하면 회귀가 조용하다.
 *
 *   pnpm bench                 전체 (쿼터를 쓴다)
 *   pnpm bench -- --case <id>  한 케이스만
 *   pnpm bench -- --dimension correctness
 *
 * CodeRabbit 대조는 `cr` CLI 가 필요하다 — 아직 연결하지 않았다.
 */

/** 검증을 켜고 돌린다. 끄면 무엇이 달라지는지 보려면 이 값을 바꿔 비교한다 */
const VERIFY_ON = true

type CaseResult = {
  case: SeedCase
  verdict: Verdict
  findings: Finding[]
  /** 시드 결함과 무관한 finding 수 — 소음 지표 */
  unrelated: number
  rejectedCount: number
  durationMs: number
  costUsd: number
  cacheReadTokens: number
  error?: string
}

/** 케이스를 임시 git 리포로 만든다. before 를 커밋하고 after 를 워킹 트리에 둔다 */
async function materialize(c: SeedCase): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), `veriqo-bench-${c.id}-`))
  await git(['init', '-q', '.'], { cwd: dir })
  await git(['config', 'user.email', 'bench@veriqo'], { cwd: dir })
  await git(['config', 'user.name', 'bench'], { cwd: dir })

  const write = async (rel: string, content: string): Promise<void> => {
    const abs = join(dir, rel)
    await mkdir(dirname(abs), { recursive: true })
    await writeFile(abs, content)
  }

  // 설정은 baseline 에 커밋한다 — 워킹 트리에만 두면 설정 자체가 리뷰 대상이 된다.
  if (c.config !== undefined) await write('.coderabbit.yaml', c.config)
  for (const [rel, f] of Object.entries(c.files)) {
    if (f.before !== undefined) await write(rel, f.before)
  }
  // baseline 커밋은 **항상** 만든다. HEAD 가 없으면 `git diff HEAD` 가 실패하므로
  // 새 파일만 추가하는 케이스(마이그레이션 등)도 커밋할 것이 필요하다.
  await write('.gitkeep', '')
  await git(['add', '-A'], { cwd: dir })
  await git(['commit', '-qm', 'baseline'], { cwd: dir })

  for (const [rel, f] of Object.entries(c.files)) await write(rel, f.after)
  return dir
}

async function runCase(c: SeedCase, executable?: string): Promise<CaseResult> {
  const started = Date.now()
  const base: CaseResult = {
    case: c,
    verdict: c.expect.kind === 'clean' ? 'clean-pass' : 'missed',
    findings: [],
    unrelated: 0,
    rejectedCount: 0,
    durationMs: 0,
    costUsd: 0,
    cacheReadTokens: 0,
  }
  try {
    const dir = await materialize(c)
    // 리포에 쓴 `.coderabbit.yaml` 을 실제 로더로 읽는다 — 설정 경로도 함께 검증된다.
    const cfg = await loadConfig({ repoRoot: dir })
    if (cfg.issues.length > 0) {
      throw new Error(
        `케이스 설정이 스키마를 어긴다: ${cfg.issues.map((i) => i.message).join('; ')}`,
      )
    }
    // 출력 언어를 고정한다. 실행마다 언어가 바뀌면 키워드 채점이 흔들리고
    // 실행 간 비교(P6 의 목적) 자체가 무의미해진다.
    const config = { ...cfg.config, language: 'ko-KR' as const }
    // 케이스별 DB. 케이스 간 캐시가 섞이면 측정이 오염된다.
    const db = openDb({ path: ':memory:' })
    try {
      const r = await runReview(db, {
        cwd: dir,
        repoId: `bench/${c.id}`,
        scope: { uncommitted: true, includeUntracked: true },
        config,
        dimensions: [c.dimension],
        verify: VERIFY_ON,
        /**
         * **프로덕션과 같은 프로바이더로 돈다.**
         *
         * 예전에는 프로바이더를 주지 않아 언제나 `claude`(Opus) 로 돌았다. 그런데
         * 실제 리뷰는 Devin SWE-2 가 한다 — 다른 모델을 재면 기준선이 프로덕션의
         * 품질을 말해 주지 않고, 52 케이스를 Opus 로 돌리는 값도 크다.
         *
         * `executable` 을 준 테스트는 그대로 `claude` 경로다 (가짜 CLI 통로).
         */
        ...(executable === undefined ? { provider: providerFromEnv(process.env) } : {}),
        ...(executable !== undefined ? { executable } : {}),
      })
      const score = scoreCase(r.findings, c.expect)
      return {
        ...base,
        findings: r.findings,
        verdict: score.verdict,
        unrelated: score.unrelated,
        rejectedCount: r.rejectedCount,
        durationMs: Date.now() - started,
        costUsd: r.usage.costUsd,
        cacheReadTokens: r.usage.cacheReadTokens,
      }
    } finally {
      db.$client.close()
    }
  } catch (e) {
    return {
      ...base,
      durationMs: Date.now() - started,
      error: e instanceof Error ? e.message : String(e),
    }
  }
}

/**
 * 케이스별 원시 결과. 채점과 수집을 분리하기 위한 것이다.
 *
 * 채점 기준을 고칠 때마다 Opus 를 29번 다시 돌리면 한 번에 $2 가 나가고 15분이
 * 걸린다. 원시 finding 을 남겨 두면 재채점이 공짜다 — 프롬프트 변경 전후 비교
 * (P6 의 목적)도 저장된 결과끼리 하면 된다.
 */
type RunConditions = {
  engine: string
  model: string
  effort: string
  verify: boolean
  language: string
}

type RawRun = {
  createdAt: string
  /**
   * 수집 당시 조건. **원시 결과와 함께 저장해야 한다** — 재채점 시 현재 설정을
   * 찍으면 리포트가 거짓말을 한다 (검증 없이 모은 데이터에 "검증: 켬" 이 붙는다).
   */
  conditions?: RunConditions
  cases: Array<{
    id: string
    findings: Finding[]
    rejectedCount: number
    durationMs: number
    costUsd: number
    cacheReadTokens: number
    error?: string
  }>
}

/**
 * 실제로 부른 모델을 적는다.
 *
 * 예전에는 `REVIEW_MODEL`(= Opus) 을 그대로 찍었다. 프로바이더를 프로덕션과 맞춘 뒤
 * 그 줄이 **거짓말이 됐다** — Devin SWE-2 로 돌린 결과에 `claude-opus-5 · xhigh` 가
 * 붙었고 비용이 $0.00 인 것만이 단서였다. 기준선의 조건이 틀리면 다음 실행과 비교할
 * 수 없다.
 */
function conditionsNow(): RunConditions {
  const p = providerFromEnv(process.env)
  return {
    engine: ENGINE_VERSION,
    model: p.kind === 'claude' ? REVIEW_MODEL : p.model,
    // effort 는 `claude` 경로의 개념이다 (ADR-0014). 다른 경로에는 없다.
    effort: p.kind === 'claude' ? REVIEW_EFFORT : `(${p.kind})`,
    verify: VERIFY_ON,
    language: 'ko-KR',
  }
}

const CONDITIONS: RunConditions = conditionsNow()

function toRaw(results: CaseResult[]): RawRun {
  return {
    createdAt: new Date().toISOString(),
    conditions: CONDITIONS,
    cases: results.map((r) => ({
      id: r.case.id,
      findings: r.findings,
      rejectedCount: r.rejectedCount,
      durationMs: r.durationMs,
      costUsd: r.costUsd,
      cacheReadTokens: r.cacheReadTokens,
      ...(r.error !== undefined ? { error: r.error } : {}),
    })),
  }
}

/** 저장된 원시 결과를 현재 채점 기준으로 다시 채점한다 */
function fromRaw(raw: RawRun): CaseResult[] {
  const byId = new Map(RUNNABLE.map((c) => [c.id, c]))
  const out: CaseResult[] = []
  for (const entry of raw.cases) {
    const c = byId.get(entry.id)
    if (c === undefined) continue // 케이스가 사라졌다면 건너뛴다
    const score = scoreCase(entry.findings, c.expect)
    out.push({
      case: c,
      verdict: score.verdict,
      findings: entry.findings,
      unrelated: score.unrelated,
      rejectedCount: entry.rejectedCount,
      durationMs: entry.durationMs,
      costUsd: entry.costUsd,
      cacheReadTokens: entry.cacheReadTokens,
      ...(entry.error !== undefined ? { error: entry.error } : {}),
    })
  }
  return out
}

/** 로컬 날짜 YYYY-MM-DD. toISOString 은 UTC 라 파일명과 어긋난다 */
function localDate(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function pct(n: number, d: number): string {
  return d === 0 ? '—' : `${Math.round((n / d) * 100)}%`
}

const VERDICT_LABEL: Record<Verdict, string> = {
  detected: '✅ 탐지',
  'location-only': '△ 위치만',
  missed: '❌ 미탐지',
  'clean-pass': '✅ 통과',
  'false-positive': '🔥 오탐',
}

function report(results: CaseResult[], conditions: RunConditions | undefined): string {
  const done = results.filter((r) => r.error === undefined)
  const defects = done.filter((r) => r.case.expect.kind === 'defect')
  const cleans = done.filter((r) => r.case.expect.kind === 'clean')
  const detected = defects.filter((r) => r.verdict === 'detected')
  const locationOnly = defects.filter((r) => r.verdict === 'location-only')
  const falsePositives = cleans.filter((r) => r.verdict === 'false-positive')

  const byDim = new Map<string, { defects: number; hit: number; cleans: number; fp: number }>()
  for (const r of done) {
    const d = byDim.get(r.case.dimension) ?? { defects: 0, hit: 0, cleans: 0, fp: 0 }
    if (r.case.expect.kind === 'defect') {
      d.defects += 1
      if (r.verdict === 'detected') d.hit += 1
    } else {
      d.cleans += 1
      if (r.verdict === 'false-positive') d.fp += 1
    }
    byDim.set(r.case.dimension, d)
  }

  const totalCost = done.reduce((a, r) => a + r.costUsd, 0)
  const durations = done.map((r) => r.durationMs).sort((a, b) => a - b)
  const median = durations.length === 0 ? 0 : (durations[Math.floor(durations.length / 2)] ?? 0)
  const cached = done.filter((r) => r.cacheReadTokens > 0).length
  const totalRejected = done.reduce((a, r) => a + r.rejectedCount, 0)
  const fpFindings = falsePositives.reduce((a, r) => a + r.findings.length, 0)

  const out: string[] = []
  out.push(`# 시드 버그 기준선 — ${localDate()}`)
  out.push('')
  out.push('`pnpm bench` 결과. 프롬프트를 바꾸면 이 표를 다시 만들어 비교한다 (P6).')
  out.push('')
  // 조건을 안 적으면 다음 실행과 비교할 수 없다. effort·검증 여부가 결과를 크게 바꾼다.
  out.push('## 실행 조건')
  out.push('')
  if (conditions === undefined) {
    out.push('⚠️ 조건이 기록되지 않은 원시 결과다 (조건 저장 기능 이전에 수집됨).')
  } else {
    out.push(
      `- 엔진 \`${conditions.engine}\` · 모델 \`${conditions.model}\` · effort \`${conditions.effort}\``,
    )
    out.push(`- 적대적 검증: ${conditions.verify ? '켬' : '끔'} · 차원: 케이스가 지정한 1개`)
    out.push(`- 출력 언어 고정: \`${conditions.language}\``)
  }
  out.push('')
  out.push('## 요약')
  out.push('')
  out.push('| 지표 | 값 |')
  out.push('|---|---|')
  out.push(
    `| **탐지율** (결함 케이스) | **${pct(detected.length, defects.length)}** (${detected.length}/${defects.length}) |`,
  )
  out.push(
    `| **오탐율** (대조군) | **${pct(falsePositives.length, cleans.length)}** (${falsePositives.length}/${cleans.length}) |`,
  )
  out.push(`| 위치만 맞음 | ${locationOnly.length} |`)
  out.push(`| 대조군에서 나온 finding 총수 | ${fpFindings} |`)
  out.push(`| 결함 케이스의 시드 무관 finding | ${defects.reduce((a, r) => a + r.unrelated, 0)} |`)
  out.push(`| 스키마 위반 후보 | ${totalRejected} |`)
  out.push(`| 캐시 히트한 케이스 | ${cached}/${done.length} |`)
  out.push(`| 중위 지연 | ${(median / 1000).toFixed(1)}초 |`)
  out.push(
    `| 총 비용 | $${totalCost.toFixed(2)} (케이스당 $${(totalCost / Math.max(done.length, 1)).toFixed(3)}) |`,
  )
  const errored = results.filter((r) => r.error !== undefined)
  if (errored.length > 0) out.push(`| 실행 실패 | ${errored.length} |`)
  if (results.length < RUNNABLE.length) {
    out.push(`| ⚠️ 부분 실행 | ${results.length}/${RUNNABLE.length} 케이스만 |`)
  }
  out.push('')
  if (detected.length === defects.length && defects.length > 0) {
    out.push('> ⚠️ 탐지율이 천장(100%)이다. 이 상태로는 **개선을 측정할 수 없고 회귀만**')
    out.push('> 볼 수 있다. 더 어려운 케이스를 넣어야 기준선이 다시 유용해진다.')
    out.push('')
  }

  out.push('## 차원별')
  out.push('')
  out.push('| 차원 | 탐지 | 오탐 |')
  out.push('|---|---|---|')
  for (const [dim, v] of [...byDim].sort()) {
    const det = v.defects === 0 ? '—' : `${v.hit}/${v.defects} (${pct(v.hit, v.defects)})`
    const fp = v.cleans === 0 ? '—' : `${v.fp}/${v.cleans} (${pct(v.fp, v.cleans)})`
    out.push(`| ${dim} | ${det} | ${fp} |`)
  }
  out.push('')

  out.push('## 케이스별')
  out.push('')
  out.push('| 케이스 | 종류 | 차원 | 결과 | finding | 초 |')
  out.push('|---|---|---|---|---|---|')
  for (const r of results) {
    const verdict =
      r.error !== undefined ? `실패: ${r.error.slice(0, 50)}` : VERDICT_LABEL[r.verdict]
    const kind = r.case.expect.kind === 'clean' ? '대조군' : '결함'
    out.push(
      `| ${r.case.id} | ${kind} | ${r.case.dimension} | ${verdict} | ${r.findings.length} | ${(r.durationMs / 1000).toFixed(0)} |`,
    )
  }

  const skipped = CASES.filter((c) => c.skip !== undefined)
  if (skipped.length > 0) {
    out.push('')
    out.push('## 아직 돌리지 않는 케이스')
    out.push('')
    for (const c of skipped) out.push(`- \`${c.id}\` (${c.dimension}) — ${c.skip}`)
  }

  if (falsePositives.length > 0) {
    out.push('')
    out.push('## 오탐 상세 — 대조군에서 나온 finding')
    out.push('')
    out.push('결함이 없는 변경이다. 여기 나온 것은 전부 소음이다 (ADR-0009).')
    out.push('')
    for (const r of falsePositives) {
      const why = r.case.expect.kind === 'clean' ? r.case.expect.why : ''
      out.push(`### ${r.case.id} — ${r.case.title}`)
      out.push('')
      out.push(`왜 깨끗한가: ${why}`)
      out.push('')
      for (const f of r.findings) {
        out.push(
          `- \`${f.file}:${f.lineStart}-${f.lineEnd}\` ${f.severity} — ${f.summary.slice(0, 250)}`,
        )
        out.push(`  - 실패 시나리오: ${f.failureScenario.slice(0, 250)}`)
      }
      out.push('')
    }
  }

  const misses = defects.filter((r) => r.verdict !== 'detected')
  out.push('')
  out.push('## 미탐지·위치만 상세')
  out.push('')
  if (misses.length === 0) out.push('없다.')
  for (const r of misses) {
    const e = r.case.expect
    out.push(`### ${r.case.id} — ${r.case.title}`)
    out.push('')
    if (e.kind === 'defect') {
      const locs = e.locations.map((l) => `\`${l.file}:${l.lines.join('-')}\``).join(' 또는 ')
      out.push(`기대: ${locs} · 키워드 ${e.keywords.join(', ')}`)
      out.push('')
    }
    if (r.findings.length === 0) out.push('finding 이 하나도 나오지 않았다.')
    for (const f of r.findings) {
      out.push(
        `- \`${f.file}:${f.lineStart}-${f.lineEnd}\` ${f.severity} — ${f.summary.slice(0, 200)}`,
      )
    }
    out.push('')
  }

  out.push('')
  out.push('## 판정 방법의 한계')
  out.push('')
  out.push(`- 결함 케이스 ${DEFECT_CASES.length}개 · 대조군 ${CLEAN_CASES.length}개.`)
  out.push('- **탐지**: 시드 위치와 겹치는(±2줄) finding 중 키워드가 하나라도 걸린 것.')
  out.push(
    '- **위치만**: 위치는 맞았으나 키워드가 안 걸린 것. 표현 차이일 수도, 다른 이유일 수도 있다 — 수동 확인이 필요하다.',
  )
  out.push(
    '- **오탐**: 대조군에서 나온 finding. 대조군은 결함이 없도록 만들었으므로 나오면 소음이다. 다만 내가 놓친 진짜 결함일 가능성도 있어 상세를 전부 싣는다.',
  )
  out.push(
    '- 케이스는 대부분 작은 파일이다. 실제 PR 의 규모·문맥과 다르므로 절대 수치를 과신하면 안 된다.',
  )
  out.push('- CodeRabbit 대조 수치는 없다. `cr` CLI 연결이 남아 있다.')
  return out.join('\n')
}

const args = process.argv.slice(2)
const pick = (flag: string): string | undefined => {
  const i = args.indexOf(flag)
  return i >= 0 ? args[i + 1] : undefined
}

const onlyCase = pick('--case')
const onlyDim = pick('--dimension')
const executable = pick('--executable')
const outPath = pick('--out')
const rawOut = pick('--save-raw')
const rawIn = pick('--from-raw')

let results: CaseResult[]
let conditions: RunConditions | undefined = CONDITIONS

if (rawIn !== undefined) {
  // 재채점 — claude 를 호출하지 않는다. 채점 기준을 고쳤을 때 쓴다.
  const raw = JSON.parse(await readFile(rawIn, 'utf8')) as RawRun
  results = fromRaw(raw)
  conditions = raw.conditions
  if (results.length < RUNNABLE.length) {
    console.error(
      `⚠️ 부분 결과다 — ${results.length}/${RUNNABLE.length} 케이스. 중단된 실행으로 보인다.`,
    )
  }
  console.error(`저장된 결과 재채점: ${rawIn} (${raw.createdAt}, 케이스 ${results.length}개)`)
} else {
  let selected = RUNNABLE
  if (onlyCase !== undefined) selected = selected.filter((c) => c.id === onlyCase)
  if (onlyDim !== undefined) selected = selected.filter((c) => c.dimension === onlyDim)
  if (selected.length === 0) {
    console.error('돌릴 케이스가 없다. --case / --dimension 값을 확인하라')
    process.exit(2)
  }

  console.error(
    `케이스 ${selected.length}개 · 차원 ${[...new Set(selected.map((c) => c.dimension))].join(', ')}`,
  )
  results = []
  if (rawOut !== undefined) await mkdir(dirname(rawOut), { recursive: true })

  for (const [i, c] of selected.entries()) {
    process.stderr.write(`[${i + 1}/${selected.length}] ${c.id} … `)
    const r = await runCase(c, executable)
    results.push(r)
    process.stderr.write(
      `${r.error !== undefined ? `실패 (${r.error.slice(0, 50)})` : VERDICT_LABEL[r.verdict]} ${(r.durationMs / 1000).toFixed(0)}초\n`,
    )
    // **케이스마다 저장한다.** 끝에 한 번만 쓰면 중간에 죽을 때 전부 잃는다 —
    // 29케이스 × Opus xhigh 는 40분·수 달러다. 실제로 한 번 통째로 날렸다.
    if (rawOut !== undefined) {
      await writeFile(rawOut, `${JSON.stringify(toRaw(results), null, 2)}\n`)
    }
  }

  if (rawOut !== undefined) console.error(`원시 결과 → ${rawOut} (${results.length}케이스)`)
}

const md = report(results, conditions)
if (outPath !== undefined) {
  await mkdir(dirname(outPath), { recursive: true })
  await writeFile(outPath, `${md}\n`)
  console.error(`\n리포트 → ${outPath}`)
} else {
  console.log(md)
}
