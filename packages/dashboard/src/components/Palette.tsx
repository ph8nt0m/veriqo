import type { JSX } from 'react'
import { useEffect, useRef, useState } from 'react'
import { type Command, filterPalette } from '../keys'

/**
 * 커맨드 팔레트 (ADR-0020).
 *
 * **단축키 레퍼런스를 겸한다.** 나열하는 모든 명령에 실행 키를 표시하므로
 * 별도의 도움말 화면이 필요 없고, 두 곳이 어긋날 일도 없다.
 */
export function Palette({
  open,
  onRun,
  onClose,
}: {
  open: boolean
  onRun: (cmd: Command) => void
  onClose: () => void
}): JSX.Element | null {
  const [query, setQuery] = useState('')
  const [at, setAt] = useState(0)
  const input = useRef<HTMLInputElement>(null)

  // 열릴 때마다 초기화한다. 지난 질의가 남아 있으면 처음 보이는 목록이
  // 매번 다르다 — 근육 기억이 깨진다.
  useEffect(() => {
    if (!open) return
    setQuery('')
    setAt(0)
    input.current?.focus()
  }, [open])

  if (!open) return null

  const items = filterPalette(query)
  const run = (i: number): void => {
    const item = items[i]
    if (item === undefined) return
    onRun(item.id)
    onClose()
  }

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
      <div className="palette" role="dialog" aria-label="커맨드 팔레트" aria-modal="true">
        <input
          ref={input}
          className="palette-input"
          aria-label="명령 검색"
          placeholder="명령을 찾는다"
          value={query}
          onChange={(e) => {
            setQuery(e.currentTarget.value)
            setAt(0)
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              setAt((v) => Math.min(v + 1, Math.max(0, items.length - 1)))
            }
            if (e.key === 'ArrowUp') {
              e.preventDefault()
              setAt((v) => Math.max(0, v - 1))
            }
            if (e.key === 'Enter') {
              e.preventDefault()
              run(at)
            }
          }}
        />
        {items.length === 0 ? (
          <div className="more">맞는 명령이 없다.</div>
        ) : (
          <ul className="palette-list">
            {items.map((item, i) => (
              <li key={item.id}>
                <button
                  type="button"
                  className={`palette-item${i === at ? ' on' : ''}`}
                  onMouseEnter={() => setAt(i)}
                  onClick={() => run(i)}
                >
                  <span className="palette-label">{item.label}</span>
                  <span className="spacer" />
                  {/* 실행 키를 항상 보여준다 — 팔레트가 레퍼런스를 겸한다 */}
                  <kbd className="palette-keys">{item.keys}</kbd>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
