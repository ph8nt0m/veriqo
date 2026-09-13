import { execFile } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { promisify } from 'node:util'
import type { Finding, Severity } from '@veriqo/core'

const exec = promisify(execFile)

/**
 * CodeRabbit 대조 (P6).
 *
 * ⚠️ **아직 실제로 돌려 본 적이 없다.** `cr` CLI 설치 + 계정 인증이 필요하고,
 * `cr` 은 클라우드 백엔드의 프론트엔드라서 **리뷰 대상 코드가 CodeRabbit 서버로
 * 올라간다**. 사용자 결정이 필요한 지점이므로 여기까지만 준비해 둔다.
 *
 * `--agent` 출력 스키마는 문서(docs/research/04)에서 읽은 것이다:
 *   `type` `severity` `fileName` `codegenInstructions` `suggestions` `comment`
 * **라인 번호 필드가 문서에 없다** — 실제 출력으로 확인해야 한다. 그래서 파서는
 * 알려진 필드만 집고 나머지는 원본째로 보존하며, 라인은 여러 후보 키를 본다.
 */

export type CrFinding = {
  severity: Severity | 'unknown'
  file: string
  /** 있으면 쓴다. 문서에 없으므로 없을 수 있다 */
  lineStart?: number
  lineEnd?: number
  /** 에이전트용 수정 지시문. Veriqo 의 `agentPrompt` 에 대응 */
  codegenInstructions?: string
  /** `codegenInstructions` 가 비었을 때만 온다 */
  comment?: string
  suggestions?: unknown
  /** 스키마가 문서와 다를 때 잃지 않기 위해 원본을 남긴다 */
  raw: unknown
}

const SEVERITIES = ['critical', 'major', 'minor', 'trivial', 'info', 'none'] as const

const num = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined)
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)

/** `cr review --agent` 한 줄. finding 이 아니면 undefined */
export function parseAgentLine(line: string): CrFinding | undefined {
  const t = line.trim()
  if (t === '') return undefined
  let raw: unknown
  try {
    raw = JSON.parse(t)
  } catch {
    return undefined
  }
  if (typeof raw !== 'object' || raw === null) return undefined
  const e = raw as Record<string, unknown>
  // review_context / status / heartbeat / complete / error 는 finding 이 아니다.
  if (e.type !== 'finding') return undefined

  const sev = str(e.severity)
  const out: CrFinding = {
    severity: (SEVERITIES as readonly string[]).includes(sev ?? '') ? (sev as Severity) : 'unknown',
    file: str(e.fileName) ?? str(e.file) ?? '',
    raw,
  }
  // 라인 필드명이 확인되지 않았다. 있을 법한 이름을 모두 본다.
  const start = num(e.lineStart) ?? num(e.startLine) ?? num(e.line)
  const end = num(e.lineEnd) ?? num(e.endLine) ?? start
  if (start !== undefined) out.lineStart = start
  if (end !== undefined) out.lineEnd = end
  if (str(e.codegenInstructions) !== undefined) {
    out.codegenInstructions = str(e.codegenInstructions) as string
  }
  if (str(e.comment) !== undefined) out.comment = str(e.comment) as string
  if (e.suggestions !== undefined) out.suggestions = e.suggestions
  return out
}

export function parseAgentOutput(stdout: string): CrFinding[] {
  const out: CrFinding[] = []
  for (const line of stdout.split('\n')) {
    const f = parseAgentLine(line)
    if (f !== undefined) out.push(f)
  }
  return out
}

export type Match = { veriqo: Finding; coderabbit: CrFinding }

export type Comparison = {
  matched: Match[]
  veriqoOnly: Finding[]
  coderabbitOnly: CrFinding[]
  /** 라인 정보가 없어 파일 단위로만 맞춘 건수 — 정밀도 한계를 드러낸다 */
  fileLevelMatches: number
}

/** 라인 근접 허용치. 같은 결함을 서로 다르게 지목할 수 있다 */
const LINE_WINDOW = 5

/**
 * 두 리뷰 결과를 맞춘다.
 *
 * 라인 정보가 양쪽에 있으면 파일 + 라인 근접으로, CodeRabbit 쪽에 라인이 없으면
 * **파일 단위**로 맞춘다. 후자는 느슨하므로 건수를 따로 보고한다 — 겹침을
 * 과대평가한 채 결론을 내면 안 된다.
 */
export function compare(veriqo: readonly Finding[], coderabbit: readonly CrFinding[]): Comparison {
  const matched: Match[] = []
  const usedCr = new Set<number>()
  const usedV = new Set<number>()
  let fileLevelMatches = 0

  // 라인이 있는 쪽을 먼저 맞춘다. 느슨한 파일 단위 매칭이 정확한 짝을 가로채지 않게.
  for (const precise of [true, false]) {
    for (const [vi, v] of veriqo.entries()) {
      if (usedV.has(vi)) continue
      for (const [ci, c] of coderabbit.entries()) {
        if (usedCr.has(ci)) continue
        if (c.file !== v.file) continue
        const hasLines = c.lineStart !== undefined && c.lineEnd !== undefined
        if (precise !== hasLines) continue
        if (hasLines) {
          const near =
            (c.lineEnd as number) >= v.lineStart - LINE_WINDOW &&
            (c.lineStart as number) <= v.lineEnd + LINE_WINDOW
          if (!near) continue
        } else {
          fileLevelMatches += 1
        }
        matched.push({ veriqo: v, coderabbit: c })
        usedV.add(vi)
        usedCr.add(ci)
        break
      }
    }
  }

  return {
    matched,
    veriqoOnly: veriqo.filter((_, i) => !usedV.has(i)),
    coderabbitOnly: coderabbit.filter((_, i) => !usedCr.has(i)),
    fileLevelMatches,
  }
}

export function severityHistogram(
  items: ReadonlyArray<{ severity: string }>,
): Record<string, number> {
  const out: Record<string, number> = {}
  for (const i of items) out[i.severity] = (out[i.severity] ?? 0) + 1
  return out
}

export class CodeRabbitUnavailable extends Error {
  constructor(reason: string) {
    super(
      [
        `CodeRabbit CLI 를 쓸 수 없다: ${reason}`,
        '',
        '필요한 것:',
        '  1. 설치 — curl -fsSL https://cli.coderabbit.ai/install.sh | sh',
        '  2. 인증 — cr auth login  (CodeRabbit 계정이 필요하다)',
        '  3. 점검 — cr doctor',
        '',
        '⚠️ `cr` 은 클라우드 백엔드의 프론트엔드다 — 리뷰 대상 코드가',
        '   CodeRabbit 서버로 전송된다. 대조에 쓸 코드를 고를 때 감안하라.',
      ].join('\n'),
    )
    this.name = 'CodeRabbitUnavailable'
  }
}

export async function ensureAvailable(): Promise<void> {
  try {
    await exec('cr', ['--version'])
  } catch {
    throw new CodeRabbitUnavailable('`cr` 실행 파일이 없다')
  }
  try {
    await exec('cr', ['auth', 'status'])
  } catch {
    throw new CodeRabbitUnavailable('인증되지 않았다')
  }
}

export type CollectOptions = {
  cwd: string
  /** 스코프 플래그. Veriqo 와 같은 범위를 줘야 대조가 의미 있다 */
  scopeArgs?: readonly string[]
  /** 프롬프트를 저장할 경로 */
  promptOut?: string
  timeoutMs?: number
}

/**
 * `cr` 을 돌려 finding 과 프롬프트를 수집한다.
 *
 * CodeRabbit 리뷰는 문서상 **7~30분 이상** 걸린다. 기본 타임아웃을 넉넉히 준다.
 */
export async function collect(opts: CollectOptions): Promise<{
  findings: CrFinding[]
  prompts?: string
}> {
  await ensureAvailable()
  const timeout = opts.timeoutMs ?? 40 * 60 * 1000
  const { stdout } = await exec('cr', ['review', '--agent', ...(opts.scopeArgs ?? [])], {
    cwd: opts.cwd,
    timeout,
    maxBuffer: 256 * 1024 * 1024,
  })
  const findings = parseAgentOutput(stdout)

  // `--show-prompts` 는 `--agent` 와 조합할 수 없다. 방금 리뷰의 저장된 프롬프트를
  // 별도 호출로 읽는다 (새 리뷰를 유발하지 않는다).
  let prompts: string | undefined
  try {
    const shown = await exec('cr', ['review', '--show-prompts'], { cwd: opts.cwd, timeout })
    prompts = shown.stdout
    if (opts.promptOut !== undefined) {
      await mkdir(dirname(opts.promptOut), { recursive: true })
      await writeFile(opts.promptOut, prompts)
    }
  } catch {
    // 프롬프트 수집 실패는 대조 자체를 막지 않는다.
  }
  return prompts !== undefined ? { findings, prompts } : { findings }
}
