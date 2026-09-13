/**
 * unified diff 파서.
 *
 * git 출력을 구조화해 정규화(patchId)와 리뷰 컨텍스트 구성에 쓴다.
 * 목적이 리뷰이므로 패치 적용은 하지 않는다. 따라서 완전한 패치 재구성보다
 * **결정론적 표현**과 **라인 매핑**이 중요하다.
 */

export type ChangeKind = 'added' | 'deleted' | 'modified' | 'renamed' | 'copied' | 'mode'

export type HunkLine = {
  kind: 'context' | 'add' | 'del'
  text: string
  /** 변경 전 파일의 1-indexed 라인 번호. add 라인에는 없다 */
  oldLine?: number
  /** 변경 후 파일의 1-indexed 라인 번호. del 라인에는 없다 */
  newLine?: number
}

export type Hunk = {
  oldStart: number
  oldCount: number
  newStart: number
  newCount: number
  /** `@@ ... @@` 뒤에 붙는 함수 컨텍스트 힌트 */
  heading: string
  lines: HunkLine[]
}

export type FileDiff = {
  /** 변경 후 경로. 삭제 파일이면 변경 전 경로 */
  path: string
  /** rename·copy 의 원본 경로 */
  oldPath?: string
  kind: ChangeKind
  oldMode?: string
  newMode?: string
  /** 바이너리 파일은 hunk 가 없다 */
  binary: boolean
  hunks: Hunk[]
}

const HUNK_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/

/** `a/src/x.ts` → `src/x.ts`. `"quoted path"` 도 푼다. */
function stripPrefix(raw: string): string {
  let p = raw.trim()
  if (p.startsWith('"') && p.endsWith('"')) {
    p = p.slice(1, -1).replace(/\\(.)/g, '$1')
  }
  if (p === '/dev/null') return p
  return p.replace(/^[ab]\//, '')
}

/**
 * `git diff` 출력을 파싱한다. `--no-renames` 없이 rename 도 다룬다.
 */
export function parseUnifiedDiff(raw: string): FileDiff[] {
  const files: FileDiff[] = []
  // git 출력은 항상 개행으로 끝난다. 그대로 split 하면 마지막에 빈 원소가 생겨
  // 존재하지 않는 컨텍스트 라인이 hunk 마다 하나씩 붙는다.
  const lines = raw.replace(/\n$/, '').split('\n')
  let i = 0
  let cur: FileDiff | undefined
  let hunk: Hunk | undefined
  let oldLine = 0
  let newLine = 0

  const closeFile = () => {
    if (cur !== undefined) files.push(cur)
    cur = undefined
    hunk = undefined
  }

  while (i < lines.length) {
    const line = lines[i]
    if (line === undefined) break

    if (line.startsWith('diff --git ')) {
      closeFile()
      // `diff --git a/x b/y` — 경로에 공백이 있으면 신뢰할 수 없으므로
      // 뒤따르는 ---/+++ 헤더를 우선한다. 여기서는 잠정값만 잡는다.
      const m = /^diff --git (.+) (.+)$/.exec(line)
      const tentative = m?.[2] !== undefined ? stripPrefix(m[2]) : ''
      cur = { path: tentative, kind: 'modified', binary: false, hunks: [] }
      i++
      continue
    }

    if (cur === undefined) {
      i++
      continue
    }

    if (line.startsWith('old mode ')) {
      cur.oldMode = line.slice('old mode '.length).trim()
      cur.kind = 'mode'
      i++
      continue
    }
    if (line.startsWith('new mode ')) {
      cur.newMode = line.slice('new mode '.length).trim()
      i++
      continue
    }
    if (line.startsWith('new file mode ')) {
      cur.newMode = line.slice('new file mode '.length).trim()
      cur.kind = 'added'
      i++
      continue
    }
    if (line.startsWith('deleted file mode ')) {
      cur.oldMode = line.slice('deleted file mode '.length).trim()
      cur.kind = 'deleted'
      i++
      continue
    }
    if (line.startsWith('rename from ')) {
      cur.oldPath = stripPrefix(line.slice('rename from '.length))
      cur.kind = 'renamed'
      i++
      continue
    }
    if (line.startsWith('rename to ')) {
      cur.path = stripPrefix(line.slice('rename to '.length))
      i++
      continue
    }
    if (line.startsWith('copy from ')) {
      cur.oldPath = stripPrefix(line.slice('copy from '.length))
      cur.kind = 'copied'
      i++
      continue
    }
    if (line.startsWith('copy to ')) {
      cur.path = stripPrefix(line.slice('copy to '.length))
      i++
      continue
    }
    if (line.startsWith('index ')) {
      // blob SHA 는 정규화에서 버린다 (rebase·amend 로 바뀌므로).
      // 모드가 붙어 있으면 그것만 취한다: `index aaa..bbb 100644`
      const mode = /\s(\d{6})$/.exec(line)?.[1]
      if (mode !== undefined) {
        cur.oldMode ??= mode
        cur.newMode ??= mode
      }
      i++
      continue
    }
    if (line.startsWith('--- ')) {
      const p = stripPrefix(line.slice(4))
      if (p !== '/dev/null' && cur.oldPath === undefined) cur.oldPath = p
      i++
      continue
    }
    if (line.startsWith('+++ ')) {
      const p = stripPrefix(line.slice(4))
      if (p !== '/dev/null') cur.path = p
      i++
      continue
    }
    if (line.startsWith('Binary files ') || line.startsWith('GIT binary patch')) {
      cur.binary = true
      i++
      continue
    }

    const hm = HUNK_RE.exec(line)
    if (hm !== null) {
      const oldStart = Number(hm[1])
      const oldCount = hm[2] === undefined ? 1 : Number(hm[2])
      const newStart = Number(hm[3])
      const newCount = hm[4] === undefined ? 1 : Number(hm[4])
      hunk = {
        oldStart,
        oldCount,
        newStart,
        newCount,
        heading: (hm[5] ?? '').trim(),
        lines: [],
      }
      cur.hunks.push(hunk)
      oldLine = oldStart
      newLine = newStart
      i++
      continue
    }

    if (hunk !== undefined) {
      if (line.startsWith('\\')) {
        // "\ No newline at end of file" — 내용에 영향을 주므로 컨텍스트로 남긴다
        hunk.lines.push({ kind: 'context', text: line })
        i++
        continue
      }
      const marker = line[0]
      const text = line.slice(1)
      if (marker === '+') {
        hunk.lines.push({ kind: 'add', text, newLine })
        newLine++
      } else if (marker === '-') {
        hunk.lines.push({ kind: 'del', text, oldLine })
        oldLine++
      } else if (marker === ' ') {
        hunk.lines.push({ kind: 'context', text, oldLine, newLine })
        oldLine++
        newLine++
      }
      // 완전히 빈 라인은 diff 본문에 나오지 않는다 (git 은 빈 컨텍스트에도 공백을 붙인다).
      // 여기 도달하면 잘린 출력이거나 비표준 diff 이므로 무시한다.
      // 그 외(다음 파일 헤더 등)는 위 분기에서 처리된다
      i++
      continue
    }

    i++
  }
  closeFile()

  // added/deleted 가 아니고 hunk 도 없으면 순수 모드 변경이다
  for (const f of files) {
    if (f.hunks.length === 0 && !f.binary && f.kind === 'modified') {
      if (f.oldMode !== undefined && f.newMode !== undefined && f.oldMode !== f.newMode) {
        f.kind = 'mode'
      }
    }
  }
  return files
}

/** 리뷰 대상 라인(추가·삭제)이 있는 파일만. 모드 변경·바이너리는 남긴다. */
export function changedLineCount(f: FileDiff): { added: number; deleted: number } {
  let added = 0
  let deleted = 0
  for (const h of f.hunks) {
    for (const l of h.lines) {
      if (l.kind === 'add') added++
      else if (l.kind === 'del') deleted++
    }
  }
  return { added, deleted }
}
