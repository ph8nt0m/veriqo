/**
 * 명령 인자 파싱.
 *
 * 세 가지만 있으면 된다: 반복 가능한 `--name`, 값 있는 `--instructions`,
 * 열거형 `--mode`. **따옴표 안의 대소문자를 보존한다** — `skip post-merge
 * actions --name "A"` 는 **이름 정확 일치, 대소문자 보존**이 계약이다.
 */

export type Flags = {
  /** 반복 가능. 순서를 보존한다 */
  name: string[]
  instructions?: string
  mode?: 'error' | 'warning'
  /** 플래그가 아닌 나머지 */
  positional: string
  /** 알 수 없는 플래그. **조용히 무시하지 않는다** */
  unknown: string[]
}

/**
 * 따옴표를 존중하며 토큰으로 쪼갠다.
 *
 * `--name "A B"` 가 한 이름이어야 한다. 따옴표를 무시하면 `A` 와 `B` 두 개가
 * 되고, 이름이 정확 일치여야 하는 명령에서 둘 다 맞지 않는다.
 */
export function tokenize(input: string): string[] {
  const out: string[] = []
  let cur = ''
  let quote: string | undefined
  let had = false

  for (const ch of input) {
    if (quote !== undefined) {
      if (ch === quote) {
        quote = undefined
        continue
      }
      cur += ch
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      // 빈 따옴표(`""`)도 토큰이다. 그 사실을 기억해 둔다.
      had = true
      continue
    }
    if (/\s/.test(ch)) {
      if (cur !== '' || had) out.push(cur)
      cur = ''
      had = false
      continue
    }
    cur += ch
  }
  if (cur !== '' || had) out.push(cur)
  return out
}

const KNOWN_VALUE_FLAGS = new Set(['--name', '--instructions', '--mode'])

export function parseFlags(input: string): Flags {
  const tokens = tokenize(input)
  const flags: Flags = { name: [], positional: '', unknown: [] }
  const positional: string[] = []

  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i] ?? ''
    if (!t.startsWith('--')) {
      positional.push(t)
      continue
    }
    // `--key=value` 도 받는다.
    const eq = t.indexOf('=')
    const key = eq < 0 ? t : t.slice(0, eq)
    let value: string | undefined = eq < 0 ? undefined : t.slice(eq + 1)

    if (!KNOWN_VALUE_FLAGS.has(key)) {
      flags.unknown.push(key)
      // 값이 딸려 있었다면 그것도 건너뛴다 — 위치 인자로 새면 더 헷갈린다.
      if (value === undefined && i + 1 < tokens.length && !(tokens[i + 1] ?? '').startsWith('--')) {
        i += 1
      }
      continue
    }
    if (value === undefined) {
      const next = tokens[i + 1]
      if (next !== undefined && !next.startsWith('--')) {
        value = next
        i += 1
      }
    }
    if (value === undefined) {
      // 값이 없는 값-플래그는 알 수 없는 것으로 본다. 빈 문자열로 치면
      // `--name` 하나가 "이름이 빈 액션"을 고른 것처럼 동작한다.
      flags.unknown.push(key)
      continue
    }
    if (key === '--name') flags.name.push(value)
    else if (key === '--instructions') flags.instructions = value
    else if (key === '--mode') {
      if (value === 'error' || value === 'warning') flags.mode = value
      // 다른 값은 무시하지 않고 알 수 없는 것으로 보고한다.
      else flags.unknown.push(`--mode=${value}`)
    }
  }

  flags.positional = positional.join(' ')
  return flags
}

/** 알 수 없는 플래그를 사용자에게 알린다. 조용히 버리지 않는다 */
export function unknownFlagMessage(unknown: readonly string[]): string | undefined {
  if (unknown.length === 0) return undefined
  return `알 수 없는 옵션: ${unknown.map((u) => `\`${u}\``).join(', ')}`
}
