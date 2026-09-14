import {
  ALIASES_LONGEST_FIRST,
  type CommandName,
  type CommandSite,
  type CommandSpec,
  SITE_LABEL,
} from './registry.js'

/**
 * 명령 파서.
 *
 * **명령이 아닌 것과 잘못 쓴 명령을 구분한다.** 전자는 조용히 지나가고(자연어
 * 질의로 넘어간다), 후자는 **안내를 돌려준다** — 왜 아무 일도 일어나지 않았는지
 * 답할 수 없으면 사용자는 도구가 고장 났다고 생각한다 (ADR-0016).
 */

export const DEFAULT_HANDLE = '@veriqo'

export type ParsedCommand = {
  name: CommandName
  /** 명령 뒤에 남은 원문. **대소문자를 보존한다** — `--name "A"` 가 정확 일치여야 한다 */
  args: string
  /** 어느 별칭으로 불렸나. 응답에서 사용자의 표현을 그대로 쓰기 위해 남긴다 */
  invokedAs: string
  spec: CommandSpec
}

export type ParseResult =
  /** 명령이다 */
  | { kind: 'command'; command: ParsedCommand }
  /** 멘션은 있는데 명령이 아니다 — 자연어 질의로 넘긴다 */
  | { kind: 'natural'; text: string }
  /** 명령은 맞는데 자리가 틀렸다 */
  | { kind: 'wrong_site'; name: CommandName; allowed: readonly CommandSite[]; got: CommandSite }
  /** 명령은 맞는데 인자가 없다 */
  | { kind: 'missing_args'; name: CommandName; hint: string }
  /** 우리에게 온 것이 아니다 */
  | { kind: 'none' }

export type ParseOptions = {
  handle?: string
  site: CommandSite
  /**
   * 멘션 없이도 읽을 것인가 (`chat.auto_reply`).
   * 우리 코멘트에 달린 답글은 맥락상 우리에게 온 것이므로 기본으로 읽는다.
   */
  autoReply?: boolean
  /**
   * 이 자리가 **겸하는** 다른 자리.
   *
   * 우리 리뷰 코멘트에 달린 답글은 `veriqo_comment_reply` 이면서 동시에
   * `review_thread_reply` 다. 하나만 고르면 `local commit`(우리 코멘트 답글
   * 전용)과 `autofix`(스레드 답글 허용)가 같은 자리에서 둘 다 되지 못한다.
   */
  alsoAllow?: readonly CommandSite[]
}

/** 코드 펜스 안의 내용은 명령으로 보지 않는다 — 예시를 붙여 넣었을 뿐일 수 있다 */
export function stripFences(text: string): string {
  return text.replace(/```[\s\S]*?```/g, '\n').replace(/~~~[\s\S]*?~~~/g, '\n')
}

/** `>` 인용은 남의 말을 옮긴 것이다. 명령으로 보지 않는다 */
function stripQuotes(text: string): string {
  return text
    .split('\n')
    .filter((l) => !/^\s*>/.test(l))
    .join('\n')
}

/**
 * 멘션이 든 줄을 찾아 그 뒤를 돌려준다.
 *
 * 여러 줄에 여러 멘션이 있으면 **첫 번째만** 처리한다. 한 코멘트에서 두 명령을
 * 돌리면 어느 쪽이 먼저인지에 따라 결과가 달라지고, 실패 시 되돌릴 수 없다.
 */
export function afterHandle(text: string, handle: string): string | undefined {
  const needle = handle.toLowerCase()
  for (const line of text.split('\n')) {
    const at = line.toLowerCase().indexOf(needle)
    if (at < 0) continue
    return line.slice(at + needle.length).trim()
  }
  return undefined
}

/** 명령 이름 비교용 정규화. **인자에는 쓰지 않는다** — 대소문자가 의미를 갖는다 */
function normalizeForMatch(s: string): string {
  return s.toLowerCase().replace(/\s+/g, ' ').trim()
}

export function parseCommand(text: string, opts: ParseOptions): ParseResult {
  const handle = opts.handle ?? DEFAULT_HANDLE
  const body = stripQuotes(stripFences(text))

  let rest = afterHandle(body, handle)
  if (rest === undefined) {
    // 멘션이 없다. 우리 코멘트 답글이거나 auto_reply 면 그래도 읽는다.
    const implicit = opts.site === 'veriqo_comment_reply' || opts.autoReply === true
    if (!implicit) return { kind: 'none' }
    rest = body.trim()
    if (rest === '') return { kind: 'none' }
  }

  const normalized = normalizeForMatch(rest)
  if (normalized === '') return { kind: 'natural', text: rest }

  for (const { alias, spec } of ALIASES_LONGEST_FIRST) {
    if (!normalized.startsWith(alias)) continue
    // `review` 가 `reviewers` 를 먹지 않게 경계를 확인한다.
    const after = normalized.slice(alias.length)
    if (after !== '' && !/^[\s.,!?:;]/.test(after)) continue

    // 인자는 **원문에서** 잘라 낸다. 정규화본에서 자르면 공백이 접히고
    // 따옴표 안의 대소문자가 흐트러진다 — `--name "A"` 는 정확 일치여야 한다.
    const args = sliceArgs(rest, alias)

    const allowedHere =
      spec.sites.includes(opts.site) || (opts.alsoAllow ?? []).some((s) => spec.sites.includes(s))
    if (!allowedHere) {
      return { kind: 'wrong_site', name: spec.name, allowed: spec.sites, got: opts.site }
    }
    if (spec.requiresArgs === true && args === '') {
      return { kind: 'missing_args', name: spec.name, hint: spec.summary }
    }
    return { kind: 'command', command: { name: spec.name, args, invokedAs: alias, spec } }
  }

  return { kind: 'natural', text: rest }
}

/**
 * 원문에서 명령 이름만큼을 잘라 낸다.
 *
 * 별칭은 정규화된(공백 1칸) 표기이고 원문은 아닐 수 있다 (`full   review`).
 * 단어 수로 세어 자른다 — 문자 길이로 자르면 어긋난다.
 */
export function sliceArgs(raw: string, alias: string): string {
  const words = alias.split(' ').length
  let seen = 0
  let i = 0
  while (i < raw.length && seen < words) {
    while (i < raw.length && /\s/.test(raw[i] ?? '')) i += 1
    while (i < raw.length && !/\s/.test(raw[i] ?? '')) i += 1
    seen += 1
  }
  return raw.slice(i).trim()
}

/**
 * 자리가 틀렸을 때 돌려줄 안내.
 *
 * **무엇이 틀렸는지와 어디에 써야 하는지를 함께 말한다.** "지원하지 않는다"만
 * 말하면 사용자는 명령을 잘못 쓴 것인지 기능이 없는 것인지 알 수 없다.
 */
export function wrongSiteMessage(
  name: CommandName,
  allowed: readonly CommandSite[],
  got: CommandSite,
): string {
  // 조사를 붙여 쓴다. `PR 코멘트 에서` 처럼 띄우면 기계가 쓴 티가 난다.
  const where = allowed.map((s) => SITE_LABEL[s]).join(' 또는 ')
  return `\`${name}\` 는 ${SITE_LABEL[got]}에서 쓸 수 없다. ${where}에 써야 한다.`
}

export function missingArgsMessage(name: CommandName, hint: string): string {
  return `\`${name}\` 에는 인자가 필요하다 — ${hint}`
}
