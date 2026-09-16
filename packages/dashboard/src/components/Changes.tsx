import { splitRows } from '@veriqo/core/diff-view'
import type { JSX } from 'react'
import { shortenPath } from '../format'
import type { DiffFile, Hunk, ReviewDiff } from '../types'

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
}: {
  diff?: ReviewDiff | undefined
  /** unified / split. `u` 키가 바꾼다 */
  split?: boolean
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
      {diff.files.map((f) => (
        <FileBlock key={f.path} file={f} split={split === true} />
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
export function FileBlock({ file, split }: { file: DiffFile; split: boolean }): JSX.Element {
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
        <HunkBlock key={`${h.oldStart}:${h.newStart}`} hunk={h} split={split} />
      ))}
    </details>
  )
}

function HunkBlock({ hunk, split }: { hunk: Hunk; split: boolean }): JSX.Element {
  return (
    <div className="hunk">
      <div className="hunk-head mono">
        @@ -{hunk.oldStart},{hunk.oldCount} +{hunk.newStart},{hunk.newCount} @@
        {hunk.heading !== '' && <span className="hunk-context">{hunk.heading}</span>}
      </div>
      {split ? <SplitHunk hunk={hunk} /> : <UnifiedHunk hunk={hunk} />}
    </div>
  )
}

function UnifiedHunk({ hunk }: { hunk: Hunk }): JSX.Element {
  return (
    <div className="code diff">
      {hunk.lines.map((l, i) => (
        // 줄 내용은 중복될 수 있고 번호는 add/del 중 한쪽에만 있다.
        // hunk 안에서 유일한 것은 인덱스뿐이고, 이 목록은 재배열되지 않는다.
        // biome-ignore lint/suspicious/noArrayIndexKey: hunk 줄은 재배열되지 않는다
        <div className={`diff-line ${l.kind}`} key={i}>
          <span className="ln">{l.oldLine ?? ''}</span>
          <span className="ln">{l.newLine ?? ''}</span>
          <span className="lt">{l.text}</span>
        </div>
      ))}
    </div>
  )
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
