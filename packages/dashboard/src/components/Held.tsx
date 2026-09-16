import type { JSX } from 'react'
import type { HeldFindingView } from '../types'

/**
 * 게이트가 보류한 finding.
 *
 * **개수만 보여 주면 "왜 안 보이나"에 답할 수 없다.** 게이트는 확신이 낮다는
 * 이유로 접는 것이지 틀렸다고 판정한 것이 아니고, 실제로 보류가 전부 진짜
 * 결함이었던 적이 있다 (plan.md P11). 그래서 목록과 **접힌 이유**를 같이 낸다.
 *
 * 기본은 접어 둔다. 펼쳐 놓으면 게시된 지적과 같은 무게로 읽혀서 게이트를
 * 둔 뜻이 없어진다 — 찾으려는 사람만 열면 된다.
 */
export function Held({
  held,
  selectedId,
  onSelect,
}: {
  held: readonly HeldFindingView[]
  selectedId?: string | undefined
  onSelect: (id: string) => void
}): JSX.Element | null {
  if (held.length === 0) return null
  return (
    <details className="held">
      <summary>게이트가 보류한 {held.length}개 — 틀렸다는 뜻이 아니라 확신이 낮다는 뜻이다</summary>
      <ul className="held-list">
        {held.map((f) => (
          <li key={f.id}>
            <button
              type="button"
              className="held-item"
              aria-current={f.id === selectedId}
              onClick={() => onSelect(f.id)}
            >
              <span className={`sev sev-${f.severity}`}>{f.severity}</span>
              <span className="held-summary">{f.shortSummary}</span>
              <span className="held-where">
                {f.file}:{f.lineStart}
              </span>
            </button>
            {/* 왜 접혔는지. 이유 없이 목록만 주면 추측하게 된다 */}
            <div className="held-reason">{f.heldReason}</div>
          </li>
        ))}
      </ul>
    </details>
  )
}
