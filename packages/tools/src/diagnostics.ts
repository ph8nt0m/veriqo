/**
 * 툴 진단의 정규화·필터 (ADR-0005 · research/04 §tools⑤).
 *
 * 두 가지를 한다:
 * 1. **변경된 줄의 진단만 남긴다.** PR 이 건드리지 않은 기존 위반을 들고 오면
 *    변경 하나에 수백 개 코멘트가 붙는다 — 리뷰 도구가 못 쓰게 되는 가장 빠른 길이다.
 * 2. 남은 진단을 리뷰어 프롬프트에 넣어 **"이미 잡힌 것을 다시 지적하지 말라"** 고
 *    알린다 (ADR-0014 §5 값싼 경로 우선).
 */

export type Severity = 'error' | 'warning' | 'info'

export type Diagnostic = {
  /** 리포 루트 기준 경로 */
  file: string
  /** 1-indexed */
  line: number
  /** 여러 줄에 걸치면 끝 줄. 없으면 line 과 같다 */
  endLine?: number
  /**
   * 1-indexed 열. 같은 줄의 서로 다른 위반을 구별하는 데 쓴다 —
   * 실측: 한 줄에 `$HOME` 과 `$1` 이 있으면 ShellCheck 가 SC2086 을 두 번 낸다.
   * 열이 없으면 중복 제거가 둘을 하나로 합쳐 진짜 지적을 잃는다.
   */
  column?: number
  severity: Severity
  message: string
  /** `eslint:no-unused-vars` 처럼 툴 접두사를 붙인다 — 출처를 잃지 않는다 */
  rule: string
  /** 툴이 제안한 수정 */
  suggestion?: string
}

/** 변경된 줄 번호 집합. 파일 경로 → 줄 번호들 */
export type ChangedLines = ReadonlyMap<string, ReadonlySet<number>>

/**
 * 변경된 줄에 걸친 진단만 남긴다.
 *
 * 여러 줄 진단은 **한 줄이라도 겹치면** 남긴다 — 변경이 그 범위의 일부만
 * 건드렸어도 그 진단은 이 변경 때문에 생겼을 수 있다.
 */
export function filterToChangedLines(
  diagnostics: readonly Diagnostic[],
  changed: ChangedLines,
): Diagnostic[] {
  return diagnostics.filter((d) => {
    const lines = changed.get(d.file)
    if (lines === undefined) return false
    const end = d.endLine ?? d.line
    for (let l = d.line; l <= end; l += 1) {
      if (lines.has(l)) return true
    }
    return false
  })
}

/** 툴 이름을 룰 id 에 붙인다. 이미 붙어 있으면 그대로 */
export function qualifyRule(toolId: string, rule: string): string {
  if (rule === '') return toolId
  return rule.startsWith(`${toolId}:`) ? rule : `${toolId}:${rule}`
}

/**
 * 진단을 결정론적으로 정렬한다.
 *
 * 캐시 프리픽스에 들어가므로 순서가 흔들리면 히트율이 0 이 된다 (ADR-0014 §5).
 */
export function sortDiagnostics(diagnostics: readonly Diagnostic[]): Diagnostic[] {
  return [...diagnostics].sort(
    (a, b) =>
      (a.file < b.file ? -1 : a.file > b.file ? 1 : 0) ||
      a.line - b.line ||
      (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0) ||
      (a.message < b.message ? -1 : a.message > b.message ? 1 : 0),
  )
}

/** 같은 파일·줄·룰의 중복을 접는다. 툴을 여러 번 돌리면 생긴다 */
export function dedupeDiagnostics(diagnostics: readonly Diagnostic[]): Diagnostic[] {
  const seen = new Set<string>()
  const out: Diagnostic[] = []
  for (const d of diagnostics) {
    const key = `${d.file}:${d.line}:${d.column ?? ''}:${d.rule}:${d.message}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(d)
  }
  return out
}

/**
 * walkthrough 의 `Review details` 형식으로 렌더링한다 (research/04 §tools⑤).
 *
 * ```
 * ESLint
 * src/components/Button.tsx
 * 12-12: 'React' must be in scope when using JSX
 * Add React import statement
 * (react/react-in-jsx-scope)
 * ```
 */
export function renderToolSection(displayName: string, diagnostics: readonly Diagnostic[]): string {
  if (diagnostics.length === 0) return ''
  const lines: string[] = [displayName]
  let currentFile = ''
  for (const d of sortDiagnostics(diagnostics)) {
    if (d.file !== currentFile) {
      currentFile = d.file
      lines.push(d.file)
    }
    lines.push(`${d.line}-${d.endLine ?? d.line}: ${d.message}`)
    if (d.suggestion !== undefined && d.suggestion !== '') lines.push(d.suggestion)
    lines.push(`(${stripToolPrefix(d.rule)})`)
  }
  return lines.join('\n')
}

/** 표시할 때는 툴 접두사를 뗀다 — 툴 이름이 이미 머리에 있다 */
function stripToolPrefix(rule: string): string {
  const i = rule.indexOf(':')
  return i === -1 ? rule : rule.slice(i + 1)
}
