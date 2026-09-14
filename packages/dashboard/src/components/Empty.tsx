import type { JSX } from 'react'
import { emptyMessage } from '../banner'
import type { ViewStatus } from '../types'

/**
 * 빈 화면.
 *
 * **상태에 따라 다른 말을 한다.** 같은 "결과 없음" 화면이 성공이면 좋은 소식이고
 * 실패면 정보 부재다. 하나의 문구로 덮으면 그 구분이 사라진다.
 */
export function Empty({
  status,
  total,
  filtered,
  onClearFilter,
}: {
  status: ViewStatus
  total: number
  filtered: boolean
  onClearFilter: () => void
}): JSX.Element {
  const m = emptyMessage({ status, total, filtered })
  return (
    <div className="empty">
      <div className="empty-title">{m.title}</div>
      <div>{m.body}</div>
      {filtered && total > 0 && (
        <div style={{ marginTop: 'var(--s3)' }}>
          <button type="button" className="btn" onClick={onClearFilter}>
            필터 해제
          </button>
        </div>
      )}
    </div>
  )
}
