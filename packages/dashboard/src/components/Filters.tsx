import type { JSX } from 'react'
import { SEVERITY_LABEL, SEVERITY_TONE } from '../format'
import type { Severity, SeverityBucket } from '../types'
import { Dot } from './atoms'

/**
 * 필터 — **severity 한 버킷씩만** (research/04 정정 C).
 *
 * category·type·effort 는 읽는 라벨이며 필터가 아니다. 축을 늘리면 사용자가
 * 무엇을 걸렀는지 잊고 조용한 화면을 결함 없음으로 읽는다.
 *
 * 그래서 "전체" 버튼을 항상 먼저 두고, 필터가 걸린 상태에서는 걸러낸 수를
 * 화면에 남긴다 — 필터의 존재가 눈에 보여야 한다.
 */
export function Filters({
  buckets,
  total,
  visible,
  severity,
  hideResolved,
  hideOutdated,
  onSeverity,
  onHideResolved,
  onHideOutdated,
}: {
  buckets: SeverityBucket[]
  total: number
  visible: number
  severity?: Severity | undefined
  hideResolved: boolean
  hideOutdated: boolean
  onSeverity: (s: Severity | undefined) => void
  onHideResolved: (v: boolean) => void
  onHideOutdated: (v: boolean) => void
}): JSX.Element {
  return (
    <fieldset className="filters">
      {/* 필터는 컨트롤의 묶음이다. fieldset + legend 가 스크린리더에 그룹을
          이름과 함께 알린다 — role="group" 을 얹은 div 보다 정확하다. */}
      <legend className="sr">severity 필터</legend>
      <button
        type="button"
        className="chip"
        aria-pressed={severity === undefined}
        onClick={() => onSeverity(undefined)}
      >
        전체 {total}
      </button>
      {buckets.map((b) => (
        <button
          type="button"
          key={b.severity}
          className="chip"
          aria-pressed={severity === b.severity}
          // 같은 버튼을 다시 누르면 해제한다. 한 버킷씩이라는 규칙을 유지한다.
          onClick={() => onSeverity(severity === b.severity ? undefined : b.severity)}
        >
          <Dot tone={SEVERITY_TONE[b.severity]} label={SEVERITY_LABEL[b.severity]} />
          {SEVERITY_LABEL[b.severity]} {b.count}
        </button>
      ))}
      <span className="spacer" />
      <label className="toggle">
        <input
          type="checkbox"
          checked={hideResolved}
          onChange={(e) => onHideResolved(e.currentTarget.checked)}
        />
        해결됨 숨김
      </label>
      <label className="toggle">
        <input
          type="checkbox"
          checked={hideOutdated}
          onChange={(e) => onHideOutdated(e.currentTarget.checked)}
        />
        오래됨 숨김
      </label>
      {visible < total && (
        // 필터가 무엇을 가렸는지 숫자로 남긴다.
        <span className="section-count">{total - visible}개 숨김</span>
      )}
    </fieldset>
  )
}
