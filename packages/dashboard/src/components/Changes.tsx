import { expandContext, splitRows } from '@veriqo/core/diff-view'
import { type JSX, useCallback, useEffect, useRef, useState } from 'react'
import { shortenPath } from '../format'
import type { DiffFile, Hunk, ReviewDiff } from '../types'
import { symbolFromSelection } from './Peek'

/**
 * 이 리뷰가 본 변경 (ADR-0020 티어 B).
 *
 * **지적만 보이고 그 코드가 안 보이면 판단을 못 한다.** 실제로 finding 9개를
 * 검증할 때 대시보드를 한 번도 안 쓰고 터미널에서 코드를 열어 봤다 — 그것이
 * 이 화면이 필요한 이유다.
 *
 * diff 는 저장되지 않고 `base_sha`+`head_sha` 로 다시 뜬다. 그래서 **못 주는
 * 경우와 못 믿는 경우를 구별해 말한다** — 빈 화면을 "변경 없음"으로 읽게
 * 두는 것이 이 화면의 가장 나쁜 실패다.
 */
export function Changes({
  diff,
  split,
  findings = [],
  selectedId,
  onSelect,
  loadFile,
  onPeek,
  onlyPath,
}: {
  diff?: ReviewDiff | undefined
  /** unified / split. `u` 키가 바꾼다 */
  split?: boolean
  /**
   * 이 리뷰의 지적.
   *
   * **diff 와 지적이 같은 화면에 있기만 해서는 부족하다.** 어느 줄이
   * 지적당했는지 보이지 않으면 사용자가 눈으로 줄 번호를 맞춰야 한다.
   */
  findings?: readonly FindingMark[]
  selectedId?: string | undefined
  onSelect?: (id: string) => void
  /**
   * 파일 전문을 읽어 온다. 주지 않으면 **컨텍스트 확장 버튼을 내지 않는다** —
   * 눌러도 아무 일 없는 버튼을 두지 않는다.
   */
  loadFile?: (path: string) => Promise<string[]>
  /**
   * 코드에서 단어를 더블클릭하면 부른다 (Code Peek).
   *
   * 식별자마다 버튼을 만들지 않는 이유: diff 한 화면에 식별자가 수백 개라
   * DOM 이 그만큼 늘고 키보드 탐색이 망가진다. 브라우저가 이미 더블클릭에
   * 단어 선택을 해 주므로 그것을 읽는다 — **추가 DOM 이 없다.**
   */
  onPeek?: (symbol: string) => void
  /**
   * 이 파일만 보여 준다. 좌측 레일에서 고른 것이다.
   *
   * **없으면 전부 보여 준다.** 파일을 안 고른 상태를 "아무것도 안 보임"으로
   * 만들면 처음 연 사용자가 빈 화면을 본다.
   */
  onlyPath?: string
}): JSX.Element {
  if (diff === undefined) return <div className="more">변경을 읽는 중…</div>
  if (!diff.available) {
    // **"변경 없음"이 아니다.** 왜 못 주는지 그대로 쓴다.
    return (
      <div className="empty">
        <div>이 리뷰의 변경을 보여 줄 수 없다</div>
        <div className="more">{diff.reason}</div>
      </div>
    )
  }
  if (diff.files.length === 0) {
    return <div className="more">경로 필터를 지나고 남은 변경이 없다.</div>
  }

  const norm = (p: string) => p.replace(/^\.\/+/, '')
  const shown =
    onlyPath === undefined ? diff.files : diff.files.filter((f) => norm(f.path) === norm(onlyPath))

  return (
    <div className="changes">
      {!diff.verified && (
        <div className="banner warn" role="alert">
          <div className="banner-title">
            <span className="dot warn" aria-hidden="true" />
            지금 보이는 변경은 리뷰된 것과 다르다
          </div>
          <div className="banner-body">
            {diff.reason ?? '리뷰 당시의 코드를 복원하지 못했다'} — 아래 내용을 리뷰 결과의 근거로
            읽지 마라.
          </div>
        </div>
      )}
      {shown.map((f) => (
        <FileBlock
          key={f.path}
          file={f}
          split={split === true}
          marks={marksFor(findings, f.path)}
          {...(selectedId !== undefined ? { selectedId } : {})}
          {...(onSelect !== undefined ? { onSelect } : {})}
          {...(loadFile !== undefined ? { loadFile } : {})}
          {...(onPeek !== undefined ? { onPeek } : {})}
        />
      ))}
    </div>
  )
}

/**
 * 파일 하나.
 *
 * **공백만 바뀐 파일은 접어 둔다.** 포매터가 한 번 돌면 이런 파일이 수십 개가
 * 되고, 그 사이에 진짜 변경이 묻힌다. 숨기지는 않는다 — 접고 그렇다고 쓴다.
 */
export function FileBlock({
  file,
  split,
  marks = [],
  selectedId,
  onSelect,
  loadFile,
  onPeek,
}: {
  file: DiffFile
  split: boolean
  marks?: readonly FindingMark[]
  selectedId?: string | undefined
  onSelect?: (id: string) => void
  loadFile?: (path: string) => Promise<string[]>
  onPeek?: (symbol: string) => void
}): JSX.Element {
  const counts = countLines(file.hunks)
  const summary = (
    <>
      <span className="file-path">{shortenPath(file.path)}</span>
      <span className={`file-kind ${file.kind}`}>{KIND_LABEL[file.kind] ?? file.kind}</span>
      {counts.add > 0 && <span className="file-add">+{counts.add}</span>}
      {counts.del > 0 && <span className="file-del">−{counts.del}</span>}
      {file.whitespaceOnly && <span className="file-note">공백만</span>}
      {file.rich !== 'code' && <span className="file-note">{file.rich}</span>}
    </>
  )

  if (file.binary) {
    return (
      <section className="file">
        <header className="file-head">{summary}</header>
        <div className="more">바이너리 파일이다 — 줄 단위로 보여 줄 것이 없다.</div>
      </section>
    )
  }

  return (
    <details className="file" open={!file.whitespaceOnly}>
      <summary className="file-head">{summary}</summary>
      {file.hunks.map((h) => (
        <HunkBlock
          key={`${h.oldStart}:${h.newStart}`}
          hunk={h}
          split={split}
          marks={marks}
          {...(selectedId !== undefined ? { selectedId } : {})}
          {...(onSelect !== undefined ? { onSelect } : {})}
          {...(loadFile !== undefined ? { loadFile: () => loadFile(file.path) } : {})}
          {...(onPeek !== undefined ? { onPeek } : {})}
        />
      ))}
    </details>
  )
}

function HunkBlock({
  hunk,
  split,
  marks = [],
  selectedId,
  onSelect,
  loadFile,
  onPeek,
}: {
  hunk: Hunk
  split: boolean
  marks?: readonly FindingMark[]
  selectedId?: string | undefined
  onSelect?: (id: string) => void
  loadFile?: () => Promise<string[]>
  onPeek?: (symbol: string) => void
}): JSX.Element {
  const expand = useExpand(hunk, loadFile)
  return (
    <div className="hunk">
      <div className="hunk-head mono">
        @@ -{hunk.oldStart},{hunk.oldCount} +{hunk.newStart},{hunk.newCount} @@
        {hunk.heading !== '' && <span className="hunk-context">{hunk.heading}</span>}
      </div>
      {expand.error !== undefined && <div className="more">{expand.error}</div>}
      {expand.canExpand && (
        <ExpandButton
          direction="before"
          busy={expand.busy}
          onClick={() => void expand.open('before')}
        />
      )}
      {expand.before.length > 0 && <ContextLines lines={expand.before} />}
      {split ? (
        <SplitHunk hunk={hunk} />
      ) : (
        <UnifiedHunk
          hunk={hunk}
          marks={marks}
          {...(selectedId !== undefined ? { selectedId } : {})}
          {...(onSelect !== undefined ? { onSelect } : {})}
          {...(onPeek !== undefined ? { onPeek } : {})}
        />
      )}
      {expand.after.length > 0 && <ContextLines lines={expand.after} />}
      {expand.canExpand && (
        <ExpandButton
          direction="after"
          busy={expand.busy}
          onClick={() => void expand.open('after')}
        />
      )}
    </div>
  )
}

function ExpandButton({
  direction,
  busy,
  onClick,
}: {
  direction: 'before' | 'after'
  busy: boolean
  onClick: () => void
}): JSX.Element {
  return (
    <button type="button" className="expand" onClick={onClick} disabled={busy}>
      {busy ? '여는 중…' : direction === 'before' ? '↑ 위 20줄' : '↓ 아래 20줄'}
    </button>
  )
}

/** 열어 준 줄. **diff 가 아니므로 add/del 색을 쓰지 않는다** */
function ContextLines({ lines }: { lines: readonly ExpandedLine[] }): JSX.Element {
  return (
    <div className="code diff expanded">
      {lines.map((l) => (
        <div className="diff-line context" key={l.line}>
          <span className="ln" />
          <span className="ln">{l.line}</span>
          <span className="mark-gap" aria-hidden="true" />
          <span className="lt">{l.text}</span>
        </div>
      ))}
    </div>
  )
}

type ExpandedLine = { line: number; text: string }

/**
 * 컨텍스트 확장 상태.
 *
 * 파일 전문은 **한 번만 받아 둔다.** 위·아래를 번갈아 누를 때마다 다시 받으면
 * 같은 파일을 네 번 읽는다.
 */
function useExpand(
  hunk: Hunk,
  loadFile?: () => Promise<string[]>,
): {
  before: ExpandedLine[]
  after: ExpandedLine[]
  busy: boolean
  error?: string
  canExpand: boolean
  open: (direction: 'before' | 'after') => Promise<void>
} {
  const [before, setBefore] = useState<ExpandedLine[]>([])
  const [after, setAfter] = useState<ExpandedLine[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const cache = useRef<string[] | undefined>(undefined)

  const open = useCallback(
    async (direction: 'before' | 'after') => {
      if (loadFile === undefined) return
      setBusy(true)
      setError(undefined)
      try {
        cache.current ??= await loadFile()
        const grown = expandContext({
          direction,
          hunk,
          content: cache.current,
          // 이미 연 만큼 더 연다. 누를 때마다 같은 20줄을 다시 주면 안 된다.
          lines: 20 + (direction === 'before' ? before.length : after.length),
        })
        if (direction === 'before') setBefore(grown)
        else setAfter(grown)
      } catch (e) {
        // **조용히 아무 일도 안 일어난 것처럼 두지 않는다.** 파일이 지워졌거나
        // 너무 커서 거절됐을 수 있다.
        setError(e instanceof Error ? e.message : String(e))
      } finally {
        setBusy(false)
      }
    },
    [hunk, loadFile, before.length, after.length],
  )

  return {
    before,
    after,
    busy,
    ...(error !== undefined ? { error } : {}),
    canExpand: loadFile !== undefined,
    open,
  }
}

function UnifiedHunk({
  hunk,
  marks = [],
  selectedId,
  onSelect,
  onPeek,
}: {
  hunk: Hunk
  marks?: readonly FindingMark[]
  selectedId?: string | undefined
  onSelect?: (id: string) => void
  onPeek?: (symbol: string) => void
}): JSX.Element {
  /**
   * 고른 지적의 줄로 스크롤한다.
   *
   * **`block: 'center'` 를 쓴다.** 기본값(`start`)이면 그 줄이 화면 맨 위에
   * 붙어서 **앞뒤 맥락이 안 보인다** — diff 를 보는 이유가 그 맥락인데.
   */
  const selectedRef = useRef<HTMLDivElement | null>(null)
  // 이펙트 본문이 `selectedId` 를 읽지 않으니 biome 은 불필요한 의존성이라고
  // 본다. 그러나 여기서 의존성이 **트리거 그 자체**다 — 빼면 마운트 때 한 번만
  // 스크롤하고, 목록에서 다른 지적을 눌러도 diff 가 그대로 있어 둘이 따로 논다.
  // biome-ignore lint/correctness/useExhaustiveDependencies: 의존성이 스크롤 트리거다
  useEffect(() => {
    selectedRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [selectedId])

  return (
    <div className="code diff">
      {hunk.lines.map((l, i) => {
        // **지적은 변경 후 줄 번호를 가리킨다.** 삭제된 줄에는 붙일 수 없다.
        const newLine = l.newLine
        const at = newLine === undefined ? [] : marks.filter((m) => covers(m, newLine))
        const selected = at.some((m) => m.id === selectedId)
        const first = at[0]
        return (
          <div
            className={`diff-line ${l.kind}${selected ? ' marked' : ''}`}
            // 줄 내용은 중복될 수 있고 번호는 add/del 중 한쪽에만 있다.
            // hunk 안에서 유일한 것은 인덱스뿐이고, 이 목록은 재배열되지 않는다.
            // biome-ignore lint/suspicious/noArrayIndexKey: hunk 줄은 재배열되지 않는다
            key={i}
            ref={selected ? selectedRef : undefined}
          >
            <span className="ln">{l.oldLine ?? ''}</span>
            <span className="ln">{l.newLine ?? ''}</span>
            {first === undefined ? (
              <span className="mark-gap" aria-hidden="true" />
            ) : (
              <button
                type="button"
                className={`mark sev-${first.severity}`}
                aria-label={`이 줄의 지적 ${at.length}개 — ${first.shortSummary}`}
                title={at.map((m) => m.shortSummary).join('\n')}
                onClick={() => onSelect?.(first.id)}
              >
                {at.length > 1 ? at.length : '●'}
              </button>
            )}
            {/* 더블클릭하면 브라우저가 단어를 고른다. 그것을 심볼로 본다 */}
            {/* biome-ignore lint/a11y/noStaticElementInteractions: 더블클릭은 보조 경로다 — 코드는 읽기 전용 텍스트이고 키보드 사용자는 선택 후 팔레트를 쓴다 */}
            <span
              className="lt"
              onDoubleClick={
                onPeek === undefined
                  ? undefined
                  : () => {
                      const picked = symbolFromSelection(
                        globalThis.getSelection?.()?.toString() ?? '',
                      )
                      if (picked !== undefined) onPeek(picked)
                    }
              }
            >
              {l.text}
            </span>
          </div>
        )
      })}
    </div>
  )
}

/** 지적 하나를 diff 줄에 붙이기 위한 최소 정보 */
export type FindingMark = {
  id: string
  file: string
  lineStart: number
  lineEnd: number
  severity: string
  shortSummary: string
}

/**
 * 이 파일의 지적.
 *
 * 경로 표기가 다를 수 있다 (`./a.ts` vs `a.ts`). 양쪽을 정규화해 맞춘다 —
 * 안 맞추면 지적이 하나도 안 붙고, 그것이 "지적 없는 파일"처럼 보인다.
 */
export function marksFor(findings: readonly FindingMark[], path: string): FindingMark[] {
  const norm = (p: string) => p.replace(/^\.\/+/, '')
  return findings.filter((f) => norm(f.file) === norm(path))
}

function covers(mark: FindingMark, line: number): boolean {
  return line >= mark.lineStart && line <= mark.lineEnd
}

/**
 * split 뷰 — **`core` 의 `splitRows` 를 쓴다.**
 *
 * 대시보드가 같은 규칙을 따로 구현해 들고 있었다(`splitPatchLines`). 그쪽은
 * 입력이 패치 문자열이라 어쩔 수 없지만, 여기는 hunk 구조가 있으므로 정본을
 * 쓴다 — 규칙이 두 벌이면 언젠가 갈라진다.
 */
function SplitHunk({ hunk }: { hunk: Hunk }): JSX.Element {
  return (
    <div className="code diff split-diff">
      {splitRows(hunk).map((r, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: 행은 재배열되지 않는다
        <div className="split-row" key={i}>
          <span className={`split-cell ${r.left === undefined ? 'blank' : 'del'}`}>
            <span className="ln">{r.left?.line ?? ''}</span>
            {r.left?.text ?? ''}
          </span>
          <span className={`split-cell ${r.right === undefined ? 'blank' : 'add'}`}>
            <span className="ln">{r.right?.line ?? ''}</span>
            {r.right?.text ?? ''}
          </span>
        </div>
      ))}
    </div>
  )
}

const KIND_LABEL: Record<string, string> = {
  added: '추가',
  modified: '수정',
  deleted: '삭제',
  renamed: '이름 변경',
  copied: '복사',
}

export function countLines(hunks: readonly Hunk[]): { add: number; del: number } {
  let add = 0
  let del = 0
  for (const h of hunks) {
    for (const l of h.lines) {
      if (l.kind === 'add') add += 1
      else if (l.kind === 'del') del += 1
    }
  }
  return { add, del }
}
