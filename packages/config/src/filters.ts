import { minimatch } from 'minimatch'
import { DEFAULT_PATH_FILTERS } from './generated/default-path-filters.js'

export { DEFAULT_PATH_FILTERS }

/**
 * path_filters 평가 (ADR-0006).
 *
 * CodeRabbit 문서:
 *   - `!` 접두어 패턴은 리뷰에서 **제외**한다 (`!dist/**`)
 *   - `!` 없는 패턴은 **명시적 포함**이며, 기본 제외를 무력화하는 데 쓴다
 *   - 어떤 제외 패턴에도 매칭되지 않는 파일은 기본적으로 포함된다
 *
 * 구현: 기본 137개 제외를 먼저 깔고 사용자 패턴을 뒤에 붙인 뒤
 * **마지막으로 매칭된 규칙이 이긴다** (gitignore 시맨틱).
 * 이러면 사용자가 넣은 포함 패턴이 기본 제외를 실제로 뒤집을 수 있다.
 *
 * 주의: 블록 주석 안에 글로브 패턴을 쓰면 `*` 와 `/` 가 붙어 주석이 조기 종료된다.
 * 이 파일의 패턴 예시는 모두 줄 주석이나 테스트에 둔다.
 */
export type FilterRule = { pattern: string; exclude: boolean; source: 'default' | 'user' }

export type FilterDecision = {
  included: boolean
  /** 결정을 내린 규칙. 어떤 규칙에도 매칭되지 않으면 undefined (기본 포함) */
  rule?: FilterRule
}

const MM_OPTS = { dot: true, nocomment: true, nonegate: true } as const

export function compileFilters(userPatterns: readonly string[] = []): FilterRule[] {
  const toRule = (raw: string, source: 'default' | 'user'): FilterRule | undefined => {
    const p = raw.trim()
    if (p === '') return undefined
    return p.startsWith('!')
      ? { pattern: p.slice(1), exclude: true, source }
      : { pattern: p, exclude: false, source }
  }
  return [
    ...DEFAULT_PATH_FILTERS.map((p) => toRule(p, 'default')),
    ...userPatterns.map((p) => toRule(p, 'user')),
  ].filter((r): r is FilterRule => r !== undefined)
}

/** 단일 경로가 리뷰 대상인지 판정한다. 마지막으로 매칭된 규칙이 이긴다. */
export function decidePath(path: string, rules: readonly FilterRule[]): FilterDecision {
  const normalized = path.replace(/^\.\//, '').replace(/^\//, '')
  let last: FilterRule | undefined
  for (const rule of rules) {
    if (minimatch(normalized, rule.pattern, MM_OPTS)) last = rule
  }
  return last === undefined ? { included: true } : { included: !last.exclude, rule: last }
}

/** 경로 목록을 리뷰 대상으로 걸러낸다. */
export function filterPaths(
  paths: readonly string[],
  userPatterns: readonly string[] = [],
): { included: string[]; excluded: Array<{ path: string; rule: FilterRule }> } {
  const rules = compileFilters(userPatterns)
  const included: string[] = []
  const excluded: Array<{ path: string; rule: FilterRule }> = []
  for (const p of paths) {
    const d = decidePath(p, rules)
    if (d.included) included.push(p)
    else if (d.rule) excluded.push({ path: p, rule: d.rule })
  }
  return { included, excluded }
}

/**
 * path_instructions 매칭 (ADR-0006).
 * 한 파일에 여러 패턴이 매칭되면 **선언 순서대로 전부** 적용된다.
 */
export type PathInstruction = { path: string; instructions: string }

export function instructionsFor(
  filePath: string,
  pathInstructions: readonly PathInstruction[] = [],
): PathInstruction[] {
  const normalized = filePath.replace(/^\.\//, '').replace(/^\//, '')
  return pathInstructions.filter((pi) => minimatch(normalized, pi.path, MM_OPTS))
}
