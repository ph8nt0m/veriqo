/**
 * CODEOWNERS 파싱 (리뷰어 제안 근거 1단계).
 *
 * GitHub 형식을 따른다: 한 줄에 `<패턴> <소유자...>`, `#` 이후는 주석,
 * **마지막에 일치하는 규칙이 이긴다** (gitignore 와 같은 규칙이고, 첫 일치가
 * 이긴다고 잘못 구현하면 하위 디렉터리 전용 규칙이 무시된다).
 */

export type OwnerRule = { pattern: string; owners: string[] }

/** GitHub 이 찾는 위치. 순서대로 본다 */
export const CODEOWNERS_PATHS = ['.github/CODEOWNERS', 'CODEOWNERS', 'docs/CODEOWNERS'] as const

export function parseCodeowners(source: string): OwnerRule[] {
  const rules: OwnerRule[] = []
  for (const raw of source.split('\n')) {
    const line = raw.replace(/#.*$/, '').trim()
    if (line === '') continue
    const parts = line.split(/\s+/)
    const pattern = parts[0]
    if (pattern === undefined) continue
    // `@user`·`@org/team`·이메일만 소유자로 본다. 그 외 토큰은 버린다 —
    // 형식이 깨진 줄에서 엉뚱한 문자열을 리뷰어로 제안하면 안 된다.
    const owners = parts.slice(1).filter((o) => o.startsWith('@') || o.includes('@'))
    if (owners.length === 0) continue
    rules.push({ pattern, owners })
  }
  return rules
}

/**
 * 이 경로의 소유자.
 *
 * **마지막으로 일치한 규칙만 쓴다.** CODEOWNERS 의 정의다 — 누적하면
 * `*` 소유자가 모든 파일에 따라붙어 제안이 무의미해진다.
 */
export function ownersFor(path: string, rules: readonly OwnerRule[]): string[] {
  let winner: OwnerRule | undefined
  for (const r of rules) {
    if (matchesPattern(path, r.pattern)) winner = r
  }
  return winner?.owners ?? []
}

/**
 * gitignore 류 패턴 매칭 (CODEOWNERS 가 쓰는 하위집합).
 *
 * 지원: `*`(슬래시 제외) · `**`(슬래시 포함) · `?` · 앞의 `/`(루트 고정) ·
 * 뒤의 `/`(디렉터리 전체).
 */
export function matchesPattern(path: string, pattern: string): boolean {
  const p = path.replace(/^\/+/, '')
  let pat = pattern.trim()
  if (pat === '') return false

  // 뒤에 `/` 면 그 디렉터리 이하 전부.
  const dirOnly = pat.endsWith('/')
  if (dirOnly) pat = `${pat}**`

  // 앞에 `/` 가 없고 슬래시도 없으면 **어느 깊이에서든** 일치한다
  // (`*.ts` 가 `src/a.ts` 에 걸려야 한다).
  const anchored = pat.startsWith('/')
  if (anchored) pat = pat.slice(1)
  else if (!pat.includes('/')) pat = `**/${pat}`

  return new RegExp(`^${globToRegex(pat)}$`).test(p)
}

function globToRegex(glob: string): string {
  let out = ''
  for (let i = 0; i < glob.length; i += 1) {
    const c = glob[i]
    if (c === '*') {
      if (glob[i + 1] === '*') {
        // `**/` 는 0개 이상의 디렉터리다 — `**/a.ts` 가 루트의 `a.ts` 에도 걸려야 한다.
        if (glob[i + 2] === '/') {
          out += '(?:.*/)?'
          i += 2
          continue
        }
        out += '.*'
        i += 1
        continue
      }
      out += '[^/]*'
      continue
    }
    if (c === '?') {
      out += '[^/]'
      continue
    }
    out += (c ?? '').replace(/[.+^${}()|[\]\\]/g, '\\$&')
  }
  return out
}
