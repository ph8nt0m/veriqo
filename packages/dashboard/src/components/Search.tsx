import type { JSX } from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { groupBySource, type SearchHit, type SearchInput, SOURCE_LABEL, search } from '../search'

/**
 * 검색 (ADR-0020 — 5소스).
 *
 * **잘린 것을 말한다.** 소스당 60개 상한에 걸리면 사용자는 자기가 찾는 것이
 * 목록에 없는 이유를 알아야 한다 — 없는 것과 잘린 것은 다르다.
 */
export function Search({
  open,
  sources,
  onPick,
  onClose,
}: {
  open: boolean
  sources: Omit<SearchInput, 'query'>
  onPick: (hit: SearchHit) => void
  onClose: () => void
}): JSX.Element | null {
  const [query, setQuery] = useState('')
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    setQuery('')
    input.current?.focus()
  }, [open])

  const result = useMemo(() => search({ ...sources, query }), [sources, query])
  const groups = useMemo(() => groupBySource(result.hits), [result.hits])

  if (!open) return null

  return (
    // 배경 클릭은 **닫는 유일한 방법이 아니다.** Escape 가 App 의 전역 키
    // 처리(`case 'close'`)로 닫고, `keys.ts` 는 입력 중에도 Escape 를 살려 둔다.
    // 여기 키 핸들러를 또 달면 같은 동작이 두 곳에 생긴다.
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape 로 닫는 경로가 전역에 있다
    <div
      className="palette-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="palette" role="dialog" aria-label="검색" aria-modal="true">
        <input
          ref={input}
          className="palette-input"
          aria-label="검색어"
          placeholder="지적 · 파일 · 레이어 · learnings · 리뷰"
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
        />

        {query.trim() === '' ? (
          <div className="more">찾을 말을 입력하라. 다섯 곳을 한 번에 본다.</div>
        ) : groups.length === 0 ? (
          <div className="more">맞는 것이 없다.</div>
        ) : (
          <div className="palette-list">
            {groups.map(([source, hits]) => (
              <section key={source}>
                <div className="search-source">
                  {SOURCE_LABEL[source]} {hits.length}
                  {/* 잘렸으면 말한다 — 없는 것과 잘린 것은 다르다 */}
                  {result.truncated[source] !== undefined && (
                    <span className="warn-text"> · {result.truncated[source]}개 더 있다</span>
                  )}
                </div>
                {hits.map((h) => (
                  <button
                    key={`${h.source}:${h.id}`}
                    type="button"
                    className="palette-item"
                    onClick={() => {
                      onPick(h)
                      onClose()
                    }}
                  >
                    <span className="palette-label">{h.title}</span>
                    <span className="spacer" />
                    {h.detail !== undefined && <span className="layer-meta">{h.detail}</span>}
                  </button>
                ))}
              </section>
            ))}
            {result.overflow > 0 && (
              <div className="more warn-text">전체 상한을 넘어 {result.overflow}개를 생략했다.</div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
