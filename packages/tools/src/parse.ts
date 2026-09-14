import { relative, resolve } from 'node:path'
import type { Diagnostic, Severity } from './diagnostics.js'
import { qualifyRule } from './diagnostics.js'

/**
 * 툴 출력 파서 (research/04 §tools⑤).
 *
 * 각 포맷은 **실제 툴을 돌려 확인한 것**이다 (biome · ruff · shellcheck ·
 * hadolint · yamllint · oxlint). 문서만 보고 쓴 것은 그렇다고 표시해 둔다 —
 * 프로바이더 어댑터에서 `--json-schema` 가 파일 경로가 아니라는 걸 실측으로만
 * 알아낸 경험이 있다 (ADR-0001).
 *
 * 파서는 **절대 던지지 않는다.** 툴 하나의 출력이 예상과 달라도 리뷰 전체가
 * 죽으면 안 된다 — 그 툴만 진단 0개로 지나간다.
 */

export type ParseContext = {
  /** 리포 루트 절대 경로. 절대 경로 진단을 상대 경로로 바꾼다 */
  repoRoot: string
  /** 툴을 돌린 디렉터리. 상대 경로 진단의 기준 */
  cwd: string
  /**
   * 같은 리포를 가리키는 다른 표기. 심볼릭 링크 때문에 필요하다.
   *
   * macOS 의 `/var` 는 `/private/var` 의 심볼릭 링크다. ruff 는 realpath 를
   * 내는데 우리 `repoRoot` 가 `/var/...` 면 상대 경로가 `../..` 로 시작해
   * "리포 밖"으로 판정되고, **모든 진단이 조용히 버려진다.** 실측으로 확인했다.
   */
  repoRootAliases?: readonly string[]
}

/**
 * 진단 경로를 리포 루트 기준 상대 경로로 맞춘다.
 *
 * ruff 는 **절대 경로**를 낸다. 그대로 두면 변경된 줄 필터가 diff 의
 * 상대 경로와 매칭되지 않아 모든 진단이 버려진다.
 */
export function normalizePath(raw: string, ctx: ParseContext): string {
  if (raw === '') return raw
  const abs = resolve(ctx.cwd, raw)
  for (const root of [ctx.repoRoot, ...(ctx.repoRootAliases ?? [])]) {
    const rel = relative(root, abs)
    if (rel !== '' && !rel.startsWith('..')) return rel
  }
  // 어느 표기로도 리포 안이 아니면 원본을 유지한다 — 잘못 잘라내면 출처를 잃는다.
  return raw
}

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)
const num = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const obj = (v: unknown): Record<string, unknown> | undefined =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : undefined

function parseJson(stdout: string): unknown {
  try {
    return JSON.parse(stdout)
  } catch {
    return undefined
  }
}

/** 툴이 쓰는 레벨 문자열을 3값으로 좁힌다 */
export function normalizeSeverity(raw: string | undefined): Severity {
  const v = (raw ?? '').toLowerCase()
  if (v === 'error' || v === 'err' || v === 'fatal' || v === '2') return 'error'
  if (v === 'warning' || v === 'warn' || v === '1') return 'warning'
  return 'info'
}

export type Parser = (stdout: string, ctx: ParseContext) => Diagnostic[]

/** Biome `lint --reporter=json` — 실측 확인 */
export const parseBiome: Parser = (stdout, ctx) => {
  const root = obj(parseJson(stdout))
  const out: Diagnostic[] = []
  for (const raw of arr(root?.diagnostics)) {
    const d = obj(raw)
    if (d === undefined) continue
    const loc = obj(d.location)
    const start = obj(loc?.start)
    const end = obj(loc?.end)
    const line = num(start?.line)
    const path = str(loc?.path)
    if (line === undefined || path === undefined) continue
    const endLine = num(end?.line)
    const item: Diagnostic = {
      file: normalizePath(path, ctx),
      line,
      severity: normalizeSeverity(str(d.severity)),
      message: str(d.message) ?? '',
      // `lint/suspicious/noDoubleEquals` 를 그대로 룰 id 로 쓴다
      rule: qualifyRule('biome', str(d.category) ?? ''),
    }
    const col = num(start?.column)
    if (col !== undefined) item.column = col
    if (endLine !== undefined && endLine !== line) item.endLine = endLine
    out.push(item)
  }
  return out
}

/** Ruff `check --output-format json` — 실측 확인. **filename 이 절대 경로다** */
export const parseRuff: Parser = (stdout, ctx) => {
  const out: Diagnostic[] = []
  for (const raw of arr(parseJson(stdout))) {
    const d = obj(raw)
    if (d === undefined) continue
    const line = num(obj(d.location)?.row)
    const file = str(d.filename)
    if (line === undefined || file === undefined) continue
    const endLine = num(obj(d.end_location)?.row)
    const item: Diagnostic = {
      file: normalizePath(file, ctx),
      line,
      severity: normalizeSeverity(str(d.severity)),
      message: str(d.message) ?? '',
      rule: qualifyRule('ruff', str(d.code) ?? str(d.name) ?? ''),
    }
    const col = num(obj(d.location)?.column)
    if (col !== undefined) item.column = col
    if (endLine !== undefined && endLine !== line) item.endLine = endLine
    const fix = obj(d.fix)
    const suggestion = str(fix?.message)
    if (suggestion !== undefined) item.suggestion = suggestion
    out.push(item)
  }
  return out
}

/** ShellCheck `-f json` — 실측 확인. `code` 가 숫자라 `SC` 를 붙인다 */
export const parseShellcheck: Parser = (stdout, ctx) => {
  const out: Diagnostic[] = []
  for (const raw of arr(parseJson(stdout))) {
    const d = obj(raw)
    if (d === undefined) continue
    const line = num(d.line)
    const file = str(d.file)
    if (line === undefined || file === undefined) continue
    const endLine = num(d.endLine)
    const code = num(d.code)
    const item: Diagnostic = {
      file: normalizePath(file, ctx),
      line,
      severity: normalizeSeverity(str(d.level)),
      message: str(d.message) ?? '',
      rule: qualifyRule('shellcheck', code === undefined ? '' : `SC${code}`),
    }
    const col = num(d.column)
    if (col !== undefined) item.column = col
    if (endLine !== undefined && endLine !== line) item.endLine = endLine
    out.push(item)
  }
  return out
}

/** Hadolint `-f json` — 실측 확인 */
export const parseHadolint: Parser = (stdout, ctx) => {
  const out: Diagnostic[] = []
  for (const raw of arr(parseJson(stdout))) {
    const d = obj(raw)
    if (d === undefined) continue
    const line = num(d.line)
    const file = str(d.file)
    if (line === undefined || file === undefined) continue
    const item: Diagnostic = {
      file: normalizePath(file, ctx),
      line,
      severity: normalizeSeverity(str(d.level)),
      message: str(d.message) ?? '',
      rule: qualifyRule('hadolint', str(d.code) ?? ''),
    }
    const col = num(d.column)
    if (col !== undefined) item.column = col
    out.push(item)
  }
  return out
}

/**
 * YAMLlint `-f parsable` — 실측 확인. JSON 출력이 없어서 텍스트를 읽는다.
 * `file:line:col: [level] message (rule)`
 */
export const parseYamllint: Parser = (stdout, ctx) => {
  const out: Diagnostic[] = []
  for (const raw of stdout.split('\n')) {
    const m = /^(.+?):(\d+):(\d+):\s*\[(\w+)]\s*(.*?)(?:\s*\(([^)]+)\))?$/.exec(raw.trim())
    if (m === null) continue
    const [, file, line, column, level, message, rule] = m
    if (file === undefined || line === undefined) continue
    const item: Diagnostic = {
      file: normalizePath(file, ctx),
      line: Number.parseInt(line, 10),
      severity: normalizeSeverity(level),
      message: message ?? '',
      rule: qualifyRule('yamllint', rule ?? ''),
    }
    if (column !== undefined) item.column = Number.parseInt(column, 10)
    out.push(item)
  }
  return out
}

/** Oxlint `--format=json` — 실측 확인. 줄 번호가 `labels[0].span.line` 에 있다 */
export const parseOxlint: Parser = (stdout, ctx) => {
  const root = obj(parseJson(stdout))
  const out: Diagnostic[] = []
  for (const raw of arr(root?.diagnostics)) {
    const d = obj(raw)
    if (d === undefined) continue
    const span = obj(obj(arr(d.labels)[0])?.span)
    const line = num(span?.line)
    const file = str(d.filename)
    if (line === undefined || file === undefined) continue
    const item: Diagnostic = {
      file: normalizePath(file, ctx),
      line,
      severity: normalizeSeverity(str(d.severity)),
      message: str(d.message) ?? '',
      // `eslint(no-debugger)` 형태로 온다 — 그대로 둔다
      rule: qualifyRule('oxlint', str(d.code) ?? ''),
    }
    const col = num(span?.column)
    if (col !== undefined) item.column = col
    const help = str(d.help)
    if (help !== undefined) item.suggestion = help
    out.push(item)
  }
  return out
}

/**
 * ESLint `--format json`.
 *
 * ⚠️ **실측하지 않았다** (이 머신에 eslint 가 없다). 형식은 잘 알려져 있지만
 * 실제 출력으로 확인한 것은 아니다. 방어적으로 파싱한다.
 */
export const parseEslint: Parser = (stdout, ctx) => {
  const out: Diagnostic[] = []
  for (const rawFile of arr(parseJson(stdout))) {
    const f = obj(rawFile)
    const path = str(f?.filePath)
    if (path === undefined) continue
    for (const rawMsg of arr(f?.messages)) {
      const m = obj(rawMsg)
      const line = num(m?.line)
      if (m === undefined || line === undefined) continue
      const endLine = num(m.endLine)
      const item: Diagnostic = {
        file: normalizePath(path, ctx),
        line,
        // ESLint severity 는 1=warning, 2=error 인 숫자다
        severity: normalizeSeverity(String(m.severity ?? '')),
        message: str(m.message) ?? '',
        rule: qualifyRule('eslint', str(m.ruleId) ?? ''),
      }
      const col = num(m.column)
      if (col !== undefined) item.column = col
      if (endLine !== undefined && endLine !== line) item.endLine = endLine
      out.push(item)
    }
  }
  return out
}

/**
 * golangci-lint `--out-format json`.
 *
 * ⚠️ **실측하지 않았다** (이 머신에 golangci-lint 가 없다).
 */
export const parseGolangci: Parser = (stdout, ctx) => {
  const root = obj(parseJson(stdout))
  const out: Diagnostic[] = []
  for (const raw of arr(root?.Issues)) {
    const d = obj(raw)
    const pos = obj(d?.Pos)
    const line = num(pos?.Line)
    const file = str(pos?.Filename)
    if (d === undefined || line === undefined || file === undefined) continue
    const item: Diagnostic = {
      file: normalizePath(file, ctx),
      line,
      severity: normalizeSeverity(str(d.Severity) ?? 'warning'),
      message: str(d.Text) ?? '',
      rule: qualifyRule('golangci-lint', str(d.FromLinter) ?? ''),
    }
    const col = num(pos?.Column)
    if (col !== undefined) item.column = col
    out.push(item)
  }
  return out
}

/** 툴 id → 파서. 없는 툴은 아직 실행 대상이 아니다 */
export const PARSERS: Readonly<Record<string, Parser>> = {
  biome: parseBiome,
  ruff: parseRuff,
  shellcheck: parseShellcheck,
  hadolint: parseHadolint,
  yamllint: parseYamllint,
  oxlint: parseOxlint,
  eslint: parseEslint,
  'golangci-lint': parseGolangci,
}

/** 이 툴의 출력을 파싱할 수 있나 */
export function hasParser(toolId: string): boolean {
  return Object.hasOwn(PARSERS, toolId)
}
