import type { FileDiff, Hunk, HunkLine } from './parse.js'

/**
 * diff 읽기 보조 (ADR-0020 티어 B).
 *
 * split / unified · 공백만 변경 필터 · 컨텍스트 확장.
 *
 * **순수 함수로 둔다.** 대시보드와 CLI 가 같은 계산을 쓰고, 브라우저에서
 * 돌아야 하므로 파일 시스템을 만지지 않는다 — 확장에 필요한 원문은
 * 호출자가 준다.
 */

export type SplitRow = {
  /** 변경 전 쪽. 추가 라인에는 없다 */
  left?: { line: number; text: string; kind: 'context' | 'del' }
  /** 변경 후 쪽. 삭제 라인에는 없다 */
  right?: { line: number; text: string; kind: 'context' | 'add' }
}

/**
 * hunk 를 split 뷰 행으로.
 *
 * **삭제와 추가를 짝지어 같은 행에 둔다.** 그래야 바뀐 줄을 좌우로 비교할
 * 수 있다 — 짝짓지 않으면 split 뷰가 unified 를 두 칸에 나눠 그린 것에
 * 불과하다.
 *
 * 짝이 안 맞는 나머지는 한쪽만 채운다. 억지로 맞추면 관계없는 줄이 나란히
 * 놓여 "이렇게 바뀌었다"로 잘못 읽힌다.
 */
export function splitRows(hunk: Hunk): SplitRow[] {
  const rows: SplitRow[] = []
  let dels: HunkLine[] = []
  let adds: HunkLine[] = []

  const flush = (): void => {
    const n = Math.max(dels.length, adds.length)
    for (let i = 0; i < n; i += 1) {
      const d = dels[i]
      const a = adds[i]
      rows.push({
        ...(d?.oldLine !== undefined
          ? { left: { line: d.oldLine, text: d.text, kind: 'del' } }
          : {}),
        ...(a?.newLine !== undefined
          ? { right: { line: a.newLine, text: a.text, kind: 'add' } }
          : {}),
      })
    }
    dels = []
    adds = []
  }

  for (const l of hunk.lines) {
    if (l.kind === 'del') {
      dels.push(l)
      continue
    }
    if (l.kind === 'add') {
      adds.push(l)
      continue
    }
    flush()
    rows.push({
      ...(l.oldLine !== undefined
        ? { left: { line: l.oldLine, text: l.text, kind: 'context' } }
        : {}),
      ...(l.newLine !== undefined
        ? { right: { line: l.newLine, text: l.text, kind: 'context' } }
        : {}),
    })
  }
  flush()
  return rows
}

/** 공백만 다른가. 탭/스페이스 폭 변경이 diff 를 덮는 흔한 경우다 */
export function sameIgnoringWhitespace(a: string, b: string): boolean {
  return a.replace(/\s+/g, '') === b.replace(/\s+/g, '')
}

/**
 * 공백만 바뀐 hunk 인가.
 *
 * **삭제와 추가 수가 같고 짝마다 공백만 다를 때만** 그렇다. 하나라도 내용이
 * 다르면 전체를 공백 변경으로 접으면 안 된다 — 포맷 커밋에 섞인 한 줄짜리
 * 로직 변경이 정확히 이렇게 숨는다.
 */
export function isWhitespaceOnly(hunk: Hunk): boolean {
  const dels = hunk.lines.filter((l) => l.kind === 'del')
  const adds = hunk.lines.filter((l) => l.kind === 'add')
  if (dels.length === 0 && adds.length === 0) return false
  if (dels.length !== adds.length) return false
  return dels.every((d, i) => sameIgnoringWhitespace(d.text, adds[i]?.text ?? ''))
}

/** 파일 전체가 공백 변경뿐인가. 파일 목록에서 접어 두는 데 쓴다 */
export function fileIsWhitespaceOnly(file: FileDiff): boolean {
  return file.hunks.length > 0 && file.hunks.every(isWhitespaceOnly)
}

/** 컨텍스트 확장 기본 줄 수 (ADR-0020) */
export const CONTEXT_EXPAND_LINES = 20

export type ExpandRequest = {
  /** 이 hunk 의 위(before) 또는 아래(after) */
  direction: 'before' | 'after'
  hunk: Hunk
  /** 변경 후 파일의 전체 라인. 1-indexed 로 다룬다 */
  content: readonly string[]
  lines?: number
}

export type ExpandedLine = { line: number; text: string }

/**
 * hunk 위·아래로 컨텍스트를 연다.
 *
 * **파일 경계를 넘지 않는다.** 넘으면 빈 줄이 붙어 파일이 실제보다 길어
 * 보이고, 라인 번호가 어긋난다.
 */
export function expandContext(req: ExpandRequest): ExpandedLine[] {
  const want = req.lines ?? CONTEXT_EXPAND_LINES
  const total = req.content.length
  const out: ExpandedLine[] = []

  if (req.direction === 'before') {
    const first = req.hunk.newStart
    const from = Math.max(1, first - want)
    for (let n = from; n < first; n += 1) {
      const text = req.content[n - 1]
      if (text === undefined) continue
      out.push({ line: n, text })
    }
    return out
  }

  const last = lastNewLine(req.hunk)
  if (last === undefined) return []
  for (let n = last + 1; n <= Math.min(total, last + want); n += 1) {
    const text = req.content[n - 1]
    if (text === undefined) continue
    out.push({ line: n, text })
  }
  return out
}

/** hunk 가 덮는 마지막 new 라인 */
export function lastNewLine(hunk: Hunk): number | undefined {
  let max: number | undefined
  for (const l of hunk.lines) {
    if (l.newLine !== undefined && (max === undefined || l.newLine > max)) max = l.newLine
  }
  return max
}

/**
 * 코드가 아닌 파일의 rich diff 종류 (ADR-0020 티어 B).
 *
 * **모르면 `code` 로 둔다.** 렌더를 시도했다가 깨진 화면을 보여주느니 텍스트
 * diff 를 보여주는 편이 낫다.
 */
export const RICH_KINDS = ['prose', 'markdown', 'image', 'notebook', 'code'] as const
export type RichKind = (typeof RICH_KINDS)[number]

const IMAGE = /\.(png|jpe?g|gif|webp|avif|bmp|ico|svg)$/i
const MARKDOWN = /\.(md|markdown|mdx)$/i
const PROSE = /\.(txt|rst|adoc|asciidoc)$/i
const NOTEBOOK = /\.ipynb$/i

export function richKind(path: string): RichKind {
  if (IMAGE.test(path)) return 'image'
  if (MARKDOWN.test(path)) return 'markdown'
  if (NOTEBOOK.test(path)) return 'notebook'
  if (PROSE.test(path)) return 'prose'
  return 'code'
}

export type FileView = {
  path: string
  kind: RichKind
  /** 공백만 바뀐 파일. 기본으로 접는다 */
  whitespaceOnly: boolean
  /** 바이너리면 diff 를 그릴 수 없다 */
  binary: boolean
  hunks: number
  /** 추가·삭제 줄 수. 파일 목록에 표시한다 */
  added: number
  removed: number
}

export function fileView(file: FileDiff): FileView {
  let added = 0
  let removed = 0
  for (const h of file.hunks) {
    for (const l of h.lines) {
      if (l.kind === 'add') added += 1
      if (l.kind === 'del') removed += 1
    }
  }
  return {
    path: file.path,
    kind: file.binary ? 'image' : richKind(file.path),
    whitespaceOnly: fileIsWhitespaceOnly(file),
    binary: file.binary,
    hunks: file.hunks.length,
    added,
    removed,
  }
}
