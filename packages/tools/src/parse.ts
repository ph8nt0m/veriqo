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

/**
 * SARIF 2.1.0 (`runs[].results[]`).
 *
 * **툴 하나가 아니라 포맷 하나를 판다.** Trivy·Semgrep·Checkov·TFLint·zizmor·
 * OSV-Scanner 가 전부 SARIF 를 낸다 — 툴마다 따로 파서를 쓰면 같은 버그를
 * 여섯 번 고치게 된다.
 *
 * 실측: hadolint 2.15.1 `-f sarif` 출력으로 모양을 확인했다.
 *
 * SARIF 가 허용하지만 우리가 **버리는** 것들:
 * - `startLine` 이 없는 결과. 파일 전체에 대한 지적인데, 줄 번호를 1 로
 *   지어내면 변경된 줄 필터가 파일 첫 줄의 지적으로 둔갑시킨다
 * - `locations` 가 빈 결과. 어디를 가리키는지 모른다
 * - `logicalLocations` 만 있는 결과. **zizmor 가 그렇다** — 실측에서 확인했다.
 *   워크플로의 `jobs.a` 같은 논리 경로만 주고 줄 번호를 주지 않는다. 그래서
 *   zizmor 는 레지스트리에 넣지 않았다: 넣었으면 늘 진단 0개인 툴이 됐을 것이다
 */
export const parseSarif =
  (toolId: string): Parser =>
  (stdout, ctx) => {
    const root = obj(parseJson(stdout))
    const out: Diagnostic[] = []
    for (const rawRun of arr(root?.runs)) {
      const run = obj(rawRun)
      // `rule.index` 로만 룰을 가리키는 툴이 있다. 표를 미리 만들어 둔다.
      const rules = arr(obj(obj(run?.tool)?.driver)?.rules).map((r) => obj(r))
      for (const rawResult of arr(run?.results)) {
        const res = obj(rawResult)
        if (res === undefined) continue
        // `rule.index` 와 평평한 `ruleIndex` 둘 다 쓰인다 (Trivy·TFLint 는 후자).
        const ruleIndex = num(obj(res.rule)?.index) ?? num(res.ruleIndex)
        const fromIndex = ruleIndex === undefined ? undefined : rules[ruleIndex]
        const ruleId = str(res.ruleId) ?? str(fromIndex?.id) ?? ''

        const loc = obj(arr(res.locations)[0])
        const phys = obj(loc?.physicalLocation)
        const uri = str(obj(phys?.artifactLocation)?.uri)
        const region = obj(phys?.region)
        const line = num(region?.startLine)
        // **파일 전체 지적은 버린다.** 줄을 지어내면 안 된다.
        if (uri === undefined || line === undefined) continue

        const level =
          str(res.level) ?? str(obj(fromIndex?.defaultConfiguration)?.level) ?? 'warning'
        // **줄바꿈을 접는다.** Trivy 는 `Artifact:`·`Type:`·`Severity:`·`Link:` 를
        // 한 메시지에 여러 줄로 넣는다. 그대로 두면 코멘트 한 줄이 여섯 줄이 된다.
        const message = (str(obj(res.message)?.text) ?? str(obj(res.message)?.markdown) ?? '')
          .split('\n')
          .map((l) => l.trim())
          .filter((l) => l !== '')
          .join(' / ')

        const item: Diagnostic = {
          file: normalizePath(sarifUri(uri), ctx),
          line,
          severity: sarifLevel(level),
          message,
          rule: qualifyRule(toolId, ruleId),
        }
        const col = num(region?.startColumn)
        if (col !== undefined) item.column = col
        const endLine = num(region?.endLine)
        if (endLine !== undefined && endLine !== line) item.endLine = endLine
        out.push(item)
      }
    }
    return out
  }

/** SARIF `level` 은 4값이다. `note`·`none` 을 error 로 올리지 않는다 */
function sarifLevel(level: string): Severity {
  const v = level.toLowerCase()
  if (v === 'error') return 'error'
  if (v === 'warning') return 'warning'
  return 'info'
}

/** SARIF uri 는 `file://` 절대 경로이거나 퍼센트 인코딩일 수 있다 */
function sarifUri(uri: string): string {
  const bare = uri.startsWith('file://') ? uri.slice('file://'.length) : uri
  try {
    return decodeURIComponent(bare)
  } catch {
    // 잘못된 인코딩이면 원본을 쓴다 — 출처를 잃는 것보다 낫다.
    return bare
  }
}

/**
 * Pylint `--output-format=json`.
 *
 * 실측: pylint 4.0.8.
 *
 * `type` 이 심각도다 (`fatal`·`error`·`warning`·`convention`·`refactor`·
 * `information`). **`convention`·`refactor` 를 warning 으로 올리지 않는다** —
 * pylint 는 이 둘을 대량으로 내기 때문에, 올리면 스타일 지적이 경고 목록을 덮는다.
 */
export const parsePylint: Parser = (stdout, ctx) => {
  const out: Diagnostic[] = []
  for (const raw of arr(parseJson(stdout))) {
    const d = obj(raw)
    const line = num(d?.line)
    const path = str(d?.path)
    if (d === undefined || line === undefined || path === undefined) continue
    const type = (str(d.type) ?? '').toLowerCase()
    const severity: Severity =
      type === 'fatal' || type === 'error' ? 'error' : type === 'warning' ? 'warning' : 'info'
    const item: Diagnostic = {
      file: normalizePath(path, ctx),
      line,
      severity,
      message: str(d.message) ?? '',
      rule: qualifyRule('pylint', str(d.symbol) ?? str(d['message-id']) ?? ''),
    }
    const col = num(d.column)
    // pylint 열은 0-indexed 다. 우리 Diagnostic 은 1-indexed 다.
    if (col !== undefined) item.column = col + 1
    const endLine = num(d.endLine)
    if (endLine !== undefined && endLine !== line) item.endLine = endLine
    out.push(item)
  }
  return out
}

/**
 * Flake8.
 *
 * 실측: flake8 7.3.0. **JSON 출력이 없다** — 플러그인을 깔아야 생긴다.
 * 그래서 `--format` 으로 구분자를 고정한 뒤 줄 단위로 읽는다 (`execute.ts` 의
 * `COMMANDS.flake8` 이 같은 포맷을 넘긴다. 둘을 따로 바꾸면 조용히 깨진다).
 */
const FLAKE8_LINE = /^(.*?):(\d+):(\d+):(\S+):(.*)$/
export const parseFlake8: Parser = (stdout, ctx) => {
  const out: Diagnostic[] = []
  for (const raw of stdout.split('\n')) {
    const m = FLAKE8_LINE.exec(raw.trim())
    if (m === null) continue
    const [, file, line, col, code, text] = m
    if (file === undefined || line === undefined || code === undefined) continue
    out.push({
      file: normalizePath(file, ctx),
      line: Number(line),
      column: Number(col),
      // flake8 코드는 심각도를 담지 않는다. `E9`·`F` 만 진짜 오류다.
      severity: /^(E9|F)/.test(code) ? 'error' : 'warning',
      message: (text ?? '').trim(),
      rule: qualifyRule('flake8', code),
    })
  }
  return out
}

/**
 * SQLFluff `lint --format json`.
 *
 * 실측: sqlfluff 4.3.0. 출력에 `fixes`·`timings` 가 붙어 커지지만 우리는
 * `violations` 만 본다.
 */
export const parseSqlfluff: Parser = (stdout, ctx) => {
  const out: Diagnostic[] = []
  for (const rawFile of arr(parseJson(stdout))) {
    const f = obj(rawFile)
    const path = str(f?.filepath)
    if (path === undefined) continue
    for (const rawV of arr(f?.violations)) {
      const v = obj(rawV)
      const line = num(v?.start_line_no)
      if (v === undefined || line === undefined) continue
      const item: Diagnostic = {
        file: normalizePath(path, ctx),
        line,
        // `warning: true` 면 경고, 아니면 위반이다.
        severity: v.warning === true ? 'warning' : 'error',
        message: str(v.description) ?? '',
        rule: qualifyRule('sqlfluff', str(v.code) ?? ''),
      }
      const col = num(v.start_line_pos)
      if (col !== undefined) item.column = col
      const endLine = num(v.end_line_no)
      if (endLine !== undefined && endLine !== line) item.endLine = endLine
      out.push(item)
    }
  }
  return out
}

/**
 * Stylelint `--formatter json`.
 *
 * 실측: stylelint 17.15.0. `source` 는 **realpath 절대 경로**다 —
 * macOS 에서 `/private/tmp` 로 나온다. `normalizePath` 의 별칭 처리가 없으면
 * 전부 리포 밖으로 판정돼 버려진다 (ruff 와 같은 함정).
 */
export const parseStylelint: Parser = (stdout, ctx) => {
  const out: Diagnostic[] = []
  for (const rawFile of arr(parseJson(stdout))) {
    const f = obj(rawFile)
    const path = str(f?.source)
    if (path === undefined) continue
    for (const rawW of arr(f?.warnings)) {
      const w = obj(rawW)
      const line = num(w?.line)
      if (w === undefined || line === undefined) continue
      const item: Diagnostic = {
        file: normalizePath(path, ctx),
        line,
        severity: normalizeSeverity(str(w.severity)),
        message: str(w.text) ?? '',
        rule: qualifyRule('stylelint', str(w.rule) ?? ''),
      }
      const col = num(w.column)
      if (col !== undefined) item.column = col
      const endLine = num(w.endLine)
      if (endLine !== undefined && endLine !== line) item.endLine = endLine
      out.push(item)
    }
  }
  return out
}

/**
 * markdownlint-cli2 기본 출력.
 *
 * 실측: markdownlint-cli2 0.23.2. **JSON 포맷터가 별도 패키지다** —
 * `markdownlint-cli2-formatter-json` 을 따로 깔아야 하고, 그러려면 설정 파일도
 * 필요하다. 툴 하나 돌리려고 사용자 리포에 설정을 만들 수는 없으므로 기본
 * 텍스트 출력을 읽는다.
 *
 * `bad.md:1:3 error MD019/no-multiple-space-atx 설명 [Context: "..."]`
 * — **열이 없는 줄이 섞여 있다** (`bad.md:1 error MD022/...`). 실측에서 확인했다.
 */
const MDLINT_LINE = /^(.+?):(\d+)(?::(\d+))? (\w+) ([^\s]+) (.*)$/
export const parseMarkdownlint: Parser = (stdout, ctx) => {
  const out: Diagnostic[] = []
  for (const raw of stdout.split('\n')) {
    const m = MDLINT_LINE.exec(raw.trim())
    if (m === null) continue
    const [, file, line, col, level, rule, text] = m
    if (file === undefined || line === undefined || rule === undefined) continue
    // 헤더 줄(`markdownlint-cli2 v0.23.2 (...)`)이 우연히 맞는 것을 막는다.
    if (!/^MD\d+/.test(rule)) continue
    const item: Diagnostic = {
      file: normalizePath(file, ctx),
      line: Number(line),
      severity: normalizeSeverity(level),
      message: (text ?? '').trim(),
      rule: qualifyRule('markdownlint', rule.split('/')[0] ?? rule),
    }
    if (col !== undefined) item.column = Number(col)
    out.push(item)
  }
  return out
}

/**
 * actionlint `-format '{{json .}}'`.
 *
 * 실측: actionlint 1.7.12 (이 머신에 설치돼 있다).
 * 심각도 구분이 없다 — 전부 error 로 낸다.
 */
export const parseActionlint: Parser = (stdout, ctx) => {
  const out: Diagnostic[] = []
  for (const raw of arr(parseJson(stdout))) {
    const d = obj(raw)
    const line = num(d?.line)
    const path = str(d?.filepath)
    if (d === undefined || line === undefined || path === undefined) continue
    const item: Diagnostic = {
      file: normalizePath(path, ctx),
      line,
      severity: 'error',
      message: str(d.message) ?? '',
      rule: qualifyRule('actionlint', str(d.kind) ?? ''),
    }
    const col = num(d.column)
    if (col !== undefined) item.column = col
    out.push(item)
  }
  return out
}

/**
 * RuboCop `--format json`.
 *
 * ⚠️ **실측하지 않았다** (이 머신에 ruby 가 없다).
 */
export const parseRubocop: Parser = (stdout, ctx) => {
  const root = obj(parseJson(stdout))
  const out: Diagnostic[] = []
  for (const rawFile of arr(root?.files)) {
    const f = obj(rawFile)
    const path = str(f?.path)
    if (path === undefined) continue
    for (const rawO of arr(f?.offenses)) {
      const o = obj(rawO)
      const loc = obj(o?.location)
      const line = num(loc?.start_line) ?? num(loc?.line)
      if (o === undefined || line === undefined) continue
      const sev = (str(o.severity) ?? '').toLowerCase()
      const item: Diagnostic = {
        file: normalizePath(path, ctx),
        line,
        // RuboCop 은 5단계다. `convention`·`refactor` 를 경고로 올리지 않는다.
        severity:
          sev === 'fatal' || sev === 'error' ? 'error' : sev === 'warning' ? 'warning' : 'info',
        message: str(o.message) ?? '',
        rule: qualifyRule('rubocop', str(o.cop_name) ?? ''),
      }
      const col = num(loc?.start_column) ?? num(loc?.column)
      if (col !== undefined) item.column = col
      const endLine = num(loc?.last_line)
      if (endLine !== undefined && endLine !== line) item.endLine = endLine
      out.push(item)
    }
  }
  return out
}

/**
 * ast-grep `scan --json=compact`.
 *
 * ⚠️ **실측하지 않았다** (이 머신에 ast-grep 이 없다).
 *
 * ast-grep 의 `range.start.line` 은 **0-indexed** 다 (문서 기준). 우리
 * Diagnostic 은 1-indexed 이므로 +1 한다 — 틀렸다면 모든 지적이 한 줄씩
 * 밀리므로, 실측 전까지는 이 파서로 나온 진단을 의심해야 한다.
 */
export const parseAstGrep: Parser = (stdout, ctx) => {
  const out: Diagnostic[] = []
  for (const raw of arr(parseJson(stdout))) {
    const d = obj(raw)
    const path = str(d?.file)
    const range = obj(d?.range)
    const start = obj(range?.start)
    const line = num(start?.line)
    if (d === undefined || path === undefined || line === undefined) continue
    const item: Diagnostic = {
      file: normalizePath(path, ctx),
      line: line + 1,
      severity: normalizeSeverity(str(d.severity) ?? 'warning'),
      message: str(d.message) ?? str(d.text) ?? '',
      rule: qualifyRule('ast-grep', str(d.ruleId) ?? ''),
    }
    const col = num(start?.column)
    if (col !== undefined) item.column = col + 1
    const endLine = num(obj(range?.end)?.line)
    if (endLine !== undefined && endLine + 1 !== item.line) item.endLine = endLine + 1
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
  pylint: parsePylint,
  flake8: parseFlake8,
  sqlfluff: parseSqlfluff,
  stylelint: parseStylelint,
  markdownlint: parseMarkdownlint,
  actionlint: parseActionlint,
  rubocop: parseRubocop,
  'ast-grep': parseAstGrep,
  // SARIF 를 내는 툴들. 파서가 하나라 툴마다 룰 접두사만 다르다.
  //
  // **여기에는 레지스트리에 있는 것만 넣는다.** Semgrep·Checkov·OSV-Scanner 도
  // SARIF 를 내지만 아직 실행 명령을 실측하지 못했다. 파서만 미리 달아 두면
  // `COMMANDS` 와 어긋나고, 그 어긋남이 조용히 남는다 — 추가할 때 한 줄이면
  // 되므로 미리 둘 이유가 없다.
  trivy: parseSarif('trivy'),
  opengrep: parseSarif('opengrep'),
  tflint: parseSarif('tflint'),
}

/** 이 툴의 출력을 파싱할 수 있나 */
export function hasParser(toolId: string): boolean {
  return Object.hasOwn(PARSERS, toolId)
}
