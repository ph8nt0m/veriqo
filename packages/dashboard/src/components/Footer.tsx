import type { JSX } from 'react'
import { formatCost, formatDuration } from '../format'
import { KEY_HINTS } from '../select'
import type { ReviewDetail } from '../types'

/**
 * 푸터 — 단축키 안내 + 이 런의 지출·근거.
 *
 * `toolsRan`·`heldCount` 를 **`?` 로 표시한다.** 기록되지 않은 옛 리뷰에서
 * `0` 을 쓰면 "아무 도구도 안 돌았다"는 거짓이 된다 — 모르는 것은 모른다고 쓴다.
 */
export function Footer({
  detail,
  version,
}: {
  detail?: ReviewDetail | undefined
  version?: string | undefined
}): JSX.Element {
  return (
    <footer className="foot">
      {KEY_HINTS.map((h) => (
        <span className="hint" key={h.keys}>
          <kbd>{h.keys}</kbd>
          {h.label}
        </span>
      ))}
      <span className="spacer" />
      {detail !== undefined && (
        <span>
          {formatCost(detail.costUsd)} · {formatDuration(detail.durationMs)} · 도구{' '}
          {detail.toolsRan ?? '?'}종 · 보류 {detail.heldCount ?? '?'}개
        </span>
      )}
      {version !== undefined && <span>v{version}</span>}
    </footer>
  )
}
