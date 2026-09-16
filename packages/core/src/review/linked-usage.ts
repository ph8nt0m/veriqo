import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { FileDiff } from '../diff/parse.js'
import type { LinkResolution } from './linked.js'

const exec = promisify(execFile)

/**
 * 링크 리포에서 **우리가 바꾼 심볼의 사용처**를 찾는다 (research/04 §multi-repo).
 *
 * CodeRabbit 은 리서치 에이전트로 링크 리포를 탐색한다. 우리는 그러지 않는다 —
 * 리뷰 세션은 읽기 전용 잠금이고 리포 밖을 뒤지지 않는 것이 ADR-0001 의 전제다.
 * 대신 **좁고 결정론적인 질문 하나**만 한다: 우리가 바꾼 공개 심볼을 저쪽이
 * 쓰고 있나.
 *
 * `git grep <ref>` 를 쓰므로 **그 브랜치를 체크아웃하지 않아도 된다.** 이것이
 * same-branch 매칭이 의미를 갖는 지점이다 — 고른 ref 에서 바로 읽는다.
 *
 * ⚠️ **심볼 추출은 휴리스틱이다.** 정규식으로 `export function X` 류를 찾는다.
 * 못 찾은 심볼이 있을 수 있고, 이름이 흔하면 무관한 곳이 걸린다. 그래서
 * 프롬프트에 "사용처 후보"로 넣지 "영향받는 곳"이라고 넣지 않는다.
 */

/** 한 번에 물을 심볼 수. 넘으면 grep 이 느려지고 프롬프트도 커진다 */
export const MAX_SYMBOLS = 40
/** 심볼 하나당 보여 줄 사용처 */
export const MAX_HITS_PER_SYMBOL = 5
/** 전체 상한 */
export const MAX_TOTAL_HITS = 120
/** 너무 짧은 이름은 묻지 않는다 — `id`·`get` 은 어디에나 있다 */
const MIN_SYMBOL_LENGTH = 4

/**
 * 공개 심볼 선언으로 보이는 줄.
 *
 * 언어마다 따로 적는다. 하나의 범용 정규식으로 묶으면 무엇을 잡고 무엇을
 * 놓치는지 아무도 모르게 된다.
 */
const DECLARATIONS: readonly RegExp[] = [
  // TS·JS: export function/const/class/type/interface/enum
  /^\s*export\s+(?:default\s+)?(?:async\s+)?(?:function|const|let|var|class|type|interface|enum)\s+([A-Za-z_$][\w$]*)/,
  // Python: 최상위 def·class (들여쓰기 없음 = 모듈 공개)
  /^(?:def|class)\s+([A-Za-z_]\w*)/,
  // Go: 대문자로 시작하는 func·type (Go 의 공개 규칙)
  /^\s*func\s+(?:\([^)]*\)\s*)?([A-Z]\w*)/,
  /^\s*type\s+([A-Z]\w*)\s/,
  // Rust: pub fn·struct·enum·trait
  /^\s*pub(?:\([^)]*\))?\s+(?:async\s+)?(?:fn|struct|enum|trait|type)\s+([A-Za-z_]\w*)/,
  // Java·Kotlin·C#: public 선언
  /^\s*public\s+(?:static\s+)?(?:final\s+)?[\w<>[\],.\s]*?\b(\w+)\s*\(/,
  // Ruby: def·class·module
  /^\s*(?:def|class|module)\s+([A-Za-z_]\w*)/,
]

/**
 * 변경된 줄에서 공개 심볼 이름을 뽑는다.
 *
 * **추가된 줄과 삭제된 줄을 둘 다 본다.** 삭제·개명이야말로 다른 리포를
 * 깨뜨리는 변경이므로, 없어진 이름을 묻는 것이 더 중요하다.
 */
export function changedSymbols(files: readonly FileDiff[]): string[] {
  const out = new Set<string>()
  for (const f of files) {
    for (const h of f.hunks) {
      for (const line of h.lines) {
        if (line.kind !== 'add' && line.kind !== 'del') continue
        for (const re of DECLARATIONS) {
          const m = re.exec(line.text)
          const name = m?.[1]
          if (name === undefined || name.length < MIN_SYMBOL_LENGTH) continue
          out.add(name)
        }
      }
    }
  }
  // 이름순으로 잘라 결정론을 지킨다. 길이순으로 자르면 같은 입력에 같은
  // 결과가 나오긴 하지만, 왜 그 심볼이 빠졌는지 설명하기 어렵다.
  return [...out].sort().slice(0, MAX_SYMBOLS)
}

export type Usage = {
  repository: string
  symbol: string
  file: string
  line: number
  /** 그 줄. 길면 자른다 */
  text: string
}

export type UsageScan = {
  repository: string
  usages: Usage[]
  /** 물어본 심볼 수 */
  asked: number
  /** 못 물어본 이유. **있으면 "사용처 없음"이 아니다** */
  failed?: string
}

export type ScanOptions = {
  gitExecutable?: string
  timeoutMs?: number
}

/**
 * 링크 리포 하나를 훑는다.
 *
 * **실패와 "없음"을 구별한다.** grep 이 실패했는데 빈 배열을 돌려주면
 * "저쪽은 이 심볼을 안 쓴다"로 읽히고, 그건 사실이 아닐 수 있다.
 */
export async function scanUsages(
  link: LinkResolution,
  symbols: readonly string[],
  opts: ScanOptions = {},
): Promise<UsageScan | undefined> {
  if (link.path === undefined || link.ref === undefined) return undefined
  if (symbols.length === 0) return undefined

  const ref = refName(link)
  const git = opts.gitExecutable ?? 'git'
  const usages: Usage[] = []

  for (const symbol of symbols) {
    if (usages.length >= MAX_TOTAL_HITS) break
    try {
      const { stdout } = await exec(
        git,
        [
          'grep',
          '-n', // 줄 번호
          '-I', // 바이너리 건너뛰기
          '--fixed-strings', // 심볼 이름을 정규식으로 해석하지 않는다
          '--word-regexp', // `createOrder` 가 `createOrderDraft` 에 걸리지 않게
          '-e',
          symbol,
          ref,
        ],
        { cwd: link.path, timeout: opts.timeoutMs ?? 15_000, maxBuffer: 8 * 1024 * 1024 },
      )
      let taken = 0
      for (const raw of stdout.split('\n')) {
        if (taken >= MAX_HITS_PER_SYMBOL || usages.length >= MAX_TOTAL_HITS) break
        const parsed = parseGrepLine(raw, ref)
        if (parsed === undefined) continue
        usages.push({ repository: link.repository, symbol, ...parsed })
        taken += 1
      }
    } catch (e) {
      const err = e as { code?: number | string; message?: string }
      // **exit 1 은 "못 찾았다"이지 실패가 아니다.** git grep 의 규약이다.
      if (err.code === 1) continue
      return {
        repository: link.repository,
        usages,
        asked: symbols.length,
        failed: `git grep 이 실패했다 (${String(err.code ?? err.message ?? '?')}) — "사용처 없음"이 아니다`,
      }
    }
  }

  return { repository: link.repository, usages, asked: symbols.length }
}

function refName(link: LinkResolution): string {
  const ref = link.ref
  if (ref === undefined) return 'HEAD'
  // 로컬에 브랜치가 없고 원격 추적만 있을 수 있다. 원격 표기를 먼저 쓰면
  // 로컬만 있는 경우에 실패하므로, 브랜치 이름을 그대로 준다 — git 이
  // `refs/heads` → `refs/remotes` 순으로 해석한다.
  return ref.branch
}

/** `ref:path/to/file.ts:12:내용` */
function parseGrepLine(
  raw: string,
  ref: string,
): { file: string; line: number; text: string } | undefined {
  if (raw.trim() === '') return undefined
  const prefix = `${ref}:`
  const body = raw.startsWith(prefix) ? raw.slice(prefix.length) : raw
  // 파일 경로에 `:` 가 들어갈 수 있으므로 **줄 번호 자리를 기준으로** 자른다.
  const m = /^(.*?):(\d+):([\s\S]*)$/.exec(body)
  const [, file, line, text] = m ?? []
  if (file === undefined || line === undefined) return undefined
  return { file, line: Number.parseInt(line, 10), text: (text ?? '').trim().slice(0, 200) }
}

/** 프롬프트에 넣을 텍스트. 없으면 빈 문자열 */
export function renderUsages(scans: readonly UsageScan[]): string {
  const useful = scans.filter((s) => s.usages.length > 0 || s.failed !== undefined)
  if (useful.length === 0) return ''

  const lines = [
    '## 링크된 리포에서의 사용처 후보',
    '',
    '이 변경에서 바뀐 공개 심볼을 링크된 리포에서 이름으로 찾은 결과다.',
    '',
    '**"영향받는 곳"이 아니라 "이름이 같은 곳"이다.** 정규식으로 선언을 찾고',
    '문자열로 grep 했으므로, 무관한 곳이 걸렸을 수 있고 놓친 곳도 있을 수 있다.',
    '여기 있다는 이유만으로 파괴적 변경이라고 단정하지 마라.',
    '',
  ]
  for (const s of useful) {
    lines.push(`### ${s.repository}`, '')
    if (s.failed !== undefined) {
      lines.push(`_${s.failed}_`, '')
      continue
    }
    // 심볼별로 묶는다. 파일순으로 늘어놓으면 무엇 때문에 걸렸는지 안 보인다.
    const bySymbol = new Map<string, Usage[]>()
    for (const u of s.usages) {
      const list = bySymbol.get(u.symbol) ?? []
      list.push(u)
      bySymbol.set(u.symbol, list)
    }
    for (const [symbol, list] of [...bySymbol.entries()].sort()) {
      lines.push(`- \`${symbol}\``)
      for (const u of list) lines.push(`  - ${u.file}:${u.line} — \`${u.text}\``)
    }
    lines.push('')
  }
  return lines.join('\n')
}
