import type { JSX } from 'react'
import { formatCost, formatDuration, formatRelative, SEVERITY_TONE } from '../format'
import type { ReviewListItem, Severity } from '../types'
import { producedFindings, RUN_STATUS_LABEL, SEVERITY_ORDER } from '../vocab'
import { Dot, StatusDot } from './atoms'

/**
 * 런 목록.
 *
 * **상태를 findings 수보다 먼저 보여준다.** `success` 가 아닌 런은 findings 를
 * 생산하지 않으므로 `0` 이 찍히는데, 그 0 을 "결함 없음"으로 읽으면 안 된다.
 * 그래서 success 가 아닌 행에는 개수 대신 상태 라벨을 쓴다 (ADR-0020).
 */
export function Runs({
  reviews,
  selectedId,
  onSelect,
}: {
  reviews: ReviewListItem[]
  selectedId?: number | undefined
  onSelect: (id: number) => void
}): JSX.Element {
  return (
    <nav className="runs" aria-label="리뷰 런 목록">
      <div className="runs-head">RUNS</div>
      {reviews.length === 0 && <div className="more">아직 리뷰가 없다</div>}
      {reviews.map((r) => (
        <button
          type="button"
          key={r.id}
          className="run"
          aria-current={r.id === selectedId}
          onClick={() => onSelect(r.id)}
        >
          <div className="run-top">
            <StatusDot status={r.status} />
            <span className="run-when">{formatRelative(r.startedAt)}</span>
            <span className="run-status">{RUN_STATUS_LABEL[r.status]}</span>
            <span className="spacer" />
            {producedFindings(r.status) ? (
              <SeverityChips bySeverity={r.bySeverity} total={r.findings} />
            ) : (
              // 개수를 쓰지 않는다. 0 이 "결함 없음" 으로 읽히는 자리다.
              <span className="section-count">—</span>
            )}
          </div>
          <div className="run-bot">
            <span>{r.trigger}</span>
            <span>{formatDuration(r.durationMs)}</span>
            <span>{formatCost(r.costUsd)}</span>
          </div>
        </button>
      ))}
    </nav>
  )
}

function SeverityChips({
  bySeverity,
  total,
}: {
  bySeverity: Partial<Record<Severity, number>>
  total: number
}): JSX.Element {
  if (total === 0) return <span className="section-count">깨끗</span>
  // 위쪽 3개만 보여준다. 사이드바에 6개를 다 넣으면 줄바꿈으로 밀도가 깨진다.
  const shown = SEVERITY_ORDER.filter((s) => (bySeverity[s] ?? 0) > 0).slice(0, 3)
  return (
    <span className="sev-chips">
      {shown.map((s) => (
        <span className="sev-chip" key={s} title={s}>
          <Dot tone={SEVERITY_TONE[s]} label={s} />
          {bySeverity[s]}
        </span>
      ))}
    </span>
  )
}
