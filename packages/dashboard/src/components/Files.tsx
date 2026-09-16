import type { JSX } from 'react'
import { shortenPath } from '../format'
import type { DiffFile, ReviewDiff, ViewableFinding } from '../types'

/**
 * 좌측 레일 — **이 변경의 파일들** (ADR-0020 티어 C).
 *
 * CodeRabbit 의 좌측 레일은 변경 **안을** 탐색한다(Layers / Files). 런 목록은
 * 다른 축이고 헤더의 셀렉터로 간다 — 레일 264px 를 런 한 줄에 쓰면 정작
 * 읽어야 할 파일 목록이 갈 곳이 없다.
 *
 * 파일마다 **지적 수**를 함께 낸다. 어느 파일부터 볼지가 그것으로 정해진다.
 */
export function Files({
  diff,
  findings,
  selected,
  onSelect,
}: {
  diff?: ReviewDiff | undefined
  findings: readonly ViewableFinding[]
  selected?: string | undefined
  /** `undefined` 는 **"전체"** 다 — 경로 필터를 푼다 */
  onSelect: (path: string | undefined) => void
}): JSX.Element {
  const files = diff?.available === true ? diff.files : []
  return (
    <nav className="files-rail" aria-label="변경 파일">
      <div className="rail-title">FILES {files.length > 0 && files.length}</div>
      {diff === undefined ? (
        <div className="more rail-note">읽는 중…</div>
      ) : !diff.available ? (
        // **"변경 없음"이 아니다.** 왜 못 주는지는 중앙이 자세히 쓴다.
        <div className="more rail-note">변경을 복원할 수 없다</div>
      ) : files.length === 0 ? (
        <div className="more rail-note">경로 필터를 지나고 남은 파일이 없다</div>
      ) : (
        <ul className="file-list">
          {/* **필터를 푸는 길을 늘 열어 둔다.** 하나를 고르면 중앙이 그 파일로
              좁혀지는데, 돌아갈 데가 없으면 새로고침이 유일한 방법이 된다 */}
          <li>
            <button
              type="button"
              className="file-item"
              aria-current={selected === undefined}
              onClick={() => onSelect(undefined)}
            >
              <span className="file-item-path">모든 파일</span>
              <span className="file-item-meta">
                <span className="file-item-count">{files.length}</span>
              </span>
            </button>
          </li>
          {files.map((f) => (
            <li key={f.path}>
              <button
                type="button"
                className="file-item"
                // `L`/`H` 로 옮긴 파일을 레일에서 보이게 끌어오는 데 쓴다.
                data-file-path={f.path}
                aria-current={f.path === selected}
                // 같은 파일을 다시 누르면 필터가 풀린다 — 마우스에도 돌아갈 길이 있어야 한다
                onClick={() => onSelect(f.path === selected ? undefined : f.path)}
              >
                <span className="file-item-path">{shortenPath(f.path)}</span>
                <FileCounts file={f} findings={findings} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </nav>
  )
}

function FileCounts({
  file,
  findings,
}: {
  file: DiffFile
  findings: readonly ViewableFinding[]
}): JSX.Element {
  const n = countFindings(findings, file.path)
  return (
    <span className="file-item-meta">
      {/* 지적 수가 읽는 순서를 정한다. 0 이면 숫자를 쓰지 않는다 —
          모든 줄에 `0` 이 붙으면 있는 것이 눈에 안 띈다 */}
      {n > 0 && <span className="file-item-count">{n}</span>}
      {file.whitespaceOnly && <span className="file-item-note">공백</span>}
    </span>
  )
}

/** 경로 표기가 다를 수 있다 (`./a.ts` vs `a.ts`) */
export function countFindings(findings: readonly ViewableFinding[], path: string): number {
  const norm = (p: string) => p.replace(/^\.\/+/, '')
  return findings.filter((f) => norm(f.file) === norm(path)).length
}
