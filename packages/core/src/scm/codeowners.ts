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
  const raw = pattern.trim()
  if (raw === '') return false

  // 뒤에 `/` 면 그 디렉터리 이하 전부.
  const dirOnly = raw.endsWith('/')
  const core = dirOnly ? raw.slice(0, -1) : raw

  /**
   * **앵커 판정은 뒤의 `/` 를 뗀 뒤에 한다.**
   *
   * gitignore 규칙: 슬래시가 **앞이나 중간에** 있어야 루트에 고정된다. 맨
   * 뒤의 슬래시는 "디렉터리"라는 뜻이지 고정이 아니다. GitHub CODEOWNERS
   * 문서가 `apps/ @octocat` 을 "리포 **어디든** apps 디렉터리"라고 정의하는
   * 근거다.
   *
   * 처음엔 `**` 를 먼저 붙이고 나서 슬래시 유무를 봤는데, 그러면 `apps/` 가
   * `apps/**` 가 되어 "슬래시가 있다"로 판정돼 루트에 고정됐다. 실측에서
   * `packages/apps/web/index.ts` 가 `apps/` 에 안 걸렸다.
   */
  const anchored = core.startsWith('/') || core.slice(0, -1).includes('/')
  let pat = core.startsWith('/') ? core.slice(1) : core
  if (!anchored) pat = `**/${pat}`
  if (dirOnly) pat = `${pat}/**`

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
