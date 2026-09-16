import { describe, expect, it } from 'vitest'
import type { FileDiff, Hunk, HunkLine } from './parse.js'
import {
  CONTEXT_EXPAND_LINES,
  expandContext,
  fileIsWhitespaceOnly,
  fileView,
  isWhitespaceOnly,
  lastNewLine,
  richKind,
  sameIgnoringWhitespace,
  splitRows,
} from './view.js'

const ctx = (old: number, nw: number, text: string): HunkLine => ({
  kind: 'context',
  text,
  oldLine: old,
  newLine: nw,
})
const del = (old: number, text: string): HunkLine => ({ kind: 'del', text, oldLine: old })
const add = (nw: number, text: string): HunkLine => ({ kind: 'add', text, newLine: nw })

const hunk = (lines: HunkLine[], over: Partial<Hunk> = {}): Hunk => ({
  oldStart: 1,
  oldCount: lines.filter((l) => l.kind !== 'add').length,
  newStart: 1,
  newCount: lines.filter((l) => l.kind !== 'del').length,
  heading: '',
  lines,
  ...over,
})

describe('split 뷰', () => {
  it('삭제와 추가를 같은 행에 짝짓는다 — 안 그러면 unified 를 두 칸에 나눈 것뿐이다', () => {
    const rows = splitRows(hunk([del(1, 'old'), add(1, 'new')]))
    expect(rows).toHaveLength(1)
    expect(rows[0]?.left?.text).toBe('old')
    expect(rows[0]?.right?.text).toBe('new')
  })

  it('컨텍스트는 양쪽에 같이 둔다', () => {
    const rows = splitRows(hunk([ctx(1, 1, 'same')]))
    expect(rows[0]?.left?.kind).toBe('context')
    expect(rows[0]?.right?.kind).toBe('context')
  })

  it('짝이 안 맞으면 한쪽만 채운다 — 억지로 맞추면 잘못 읽힌다', () => {
    const rows = splitRows(hunk([del(1, 'a'), del(2, 'b'), add(1, 'c')]))
    expect(rows).toHaveLength(2)
    expect(rows[1]?.left?.text).toBe('b')
    expect(rows[1]?.right).toBeUndefined()
  })

  it('추가만 있으면 오른쪽만 찬다', () => {
    const rows = splitRows(hunk([add(1, 'new')]))
    expect(rows[0]?.left).toBeUndefined()
    expect(rows[0]?.right?.kind).toBe('add')
  })

  it('컨텍스트가 짝짓기를 끊는다 — 떨어진 변경이 한 행에 붙으면 안 된다', () => {
    const rows = splitRows(hunk([del(1, 'a'), ctx(2, 1, 'mid'), add(2, 'b')]))
    expect(rows).toHaveLength(3)
    expect(rows[0]?.right).toBeUndefined()
    expect(rows[2]?.left).toBeUndefined()
  })

  it('라인 번호를 보존한다', () => {
    const rows = splitRows(hunk([del(10, 'a'), add(20, 'b')]))
    expect(rows[0]?.left?.line).toBe(10)
    expect(rows[0]?.right?.line).toBe(20)
  })
})

describe('공백 필터', () => {
  it('들여쓰기만 다르면 같다고 본다', () => {
    expect(sameIgnoringWhitespace('  a = 1', '\ta = 1')).toBe(true)
  })

  it('내용이 다르면 다르다', () => {
    expect(sameIgnoringWhitespace('a = 1', 'a = 2')).toBe(false)
  })

  it('공백만 바뀐 hunk 를 잡는다', () => {
    expect(isWhitespaceOnly(hunk([del(1, '  a'), add(1, '\ta')]))).toBe(true)
  })

  it('한 줄이라도 내용이 다르면 접지 않는다 — 포맷 커밋에 숨은 로직 변경이 사라진다', () => {
    const h = hunk([del(1, '  a'), del(2, '  b'), add(1, '\ta'), add(2, '\tc')])
    expect(isWhitespaceOnly(h)).toBe(false)
  })

  it('추가·삭제 수가 다르면 공백 변경이 아니다', () => {
    expect(isWhitespaceOnly(hunk([del(1, '  a'), add(1, '\ta'), add(2, '\tnew')]))).toBe(false)
  })

  it('변경이 없는 hunk 는 공백 변경이 아니다', () => {
    expect(isWhitespaceOnly(hunk([ctx(1, 1, 'a')]))).toBe(false)
  })

  it('파일 전체가 공백이면 접는다', () => {
    const f: FileDiff = {
      path: 'a.ts',
      kind: 'modified',
      binary: false,
      hunks: [hunk([del(1, ' a'), add(1, 'a')])],
    }
    expect(fileIsWhitespaceOnly(f)).toBe(true)
  })

  it('hunk 가 없는 파일을 공백 변경으로 보지 않는다', () => {
    const f: FileDiff = { path: 'a.png', kind: 'modified', binary: true, hunks: [] }
    expect(fileIsWhitespaceOnly(f)).toBe(false)
  })
})

describe('컨텍스트 확장', () => {
  const content = Array.from({ length: 100 }, (_, i) => `line ${i + 1}`)

  it('위로 20줄 연다', () => {
    const r = expandContext({
      direction: 'before',
      hunk: hunk([ctx(50, 50, 'x')], { newStart: 50 }),
      content,
    })
    expect(r).toHaveLength(CONTEXT_EXPAND_LINES)
    expect(r[0]?.line).toBe(30)
    expect(r.at(-1)?.line).toBe(49)
  })

  it('파일 시작을 넘지 않는다 — 넘으면 라인 번호가 어긋난다', () => {
    const r = expandContext({
      direction: 'before',
      hunk: hunk([ctx(3, 3, 'x')], { newStart: 3 }),
      content,
    })
    expect(r[0]?.line).toBe(1)
    expect(r).toHaveLength(2)
  })

  it('아래로 연다', () => {
    const r = expandContext({ direction: 'after', hunk: hunk([ctx(10, 10, 'x')]), content })
    expect(r[0]?.line).toBe(11)
  })

  it('파일 끝을 넘지 않는다', () => {
    const r = expandContext({ direction: 'after', hunk: hunk([ctx(98, 98, 'x')]), content })
    expect(r).toHaveLength(2)
    expect(r.at(-1)?.line).toBe(100)
  })

  it('줄 수를 지정할 수 있다', () => {
    const r = expandContext({
      direction: 'before',
      hunk: hunk([ctx(50, 50, 'x')], { newStart: 50 }),
      content,
      lines: 5,
    })
    expect(r).toHaveLength(5)
  })

  it('new 라인이 없는 hunk 는 아래로 못 연다 — 삭제만 있는 구간이다', () => {
    expect(expandContext({ direction: 'after', hunk: hunk([del(1, 'x')]), content })).toEqual([])
  })

  it('마지막 new 라인을 찾는다', () => {
    expect(lastNewLine(hunk([ctx(1, 1, 'a'), add(2, 'b'), ctx(2, 3, 'c')]))).toBe(3)
  })
})

describe('rich diff 종류', () => {
  it('확장자로 고른다', () => {
    expect(richKind('a.png')).toBe('image')
    expect(richKind('README.md')).toBe('markdown')
    expect(richKind('notes.txt')).toBe('prose')
    expect(richKind('nb.ipynb')).toBe('notebook')
  })

  it('모르면 code 다 — 깨진 렌더보다 텍스트 diff 가 낫다', () => {
    expect(richKind('a.ts')).toBe('code')
    expect(richKind('Makefile')).toBe('code')
    expect(richKind('a.weird')).toBe('code')
  })

  it('대소문자를 가리지 않는다', () => {
    expect(richKind('A.PNG')).toBe('image')
  })
})

describe('파일 뷰', () => {
  it('추가·삭제를 센다', () => {
    const f: FileDiff = {
      path: 'a.ts',
      kind: 'modified',
      binary: false,
      hunks: [hunk([del(1, 'a'), add(1, 'b'), add(2, 'c')])],
    }
    const v = fileView(f)
    expect(v.added).toBe(2)
    expect(v.removed).toBe(1)
  })

  it('바이너리는 image 로 둔다 — 텍스트 diff 를 그릴 수 없다', () => {
    const f: FileDiff = { path: 'x.bin', kind: 'modified', binary: true, hunks: [] }
    expect(fileView(f).kind).toBe('image')
    expect(fileView(f).binary).toBe(true)
  })
})
