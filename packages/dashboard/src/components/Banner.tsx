import type { JSX } from 'react'
import { statusBanner } from '../banner'
import type { ViewStatus } from '../types'
import { RUN_STATUS_LABEL } from '../vocab'

/**
 * 상태 배너. **숨길 수 없다.**
 *
 * `success` 가 아닌 런에서 화면이 비어 있는 것은 "결함이 없다"가 아니라
 * "아무것도 말해주지 않았다"다. 이 배너가 그 구분의 유일한 담보이므로 접거나
 * 닫는 기능을 주지 않는다 (ADR-0020).
 */
export function Banner({
  status,
  statusDetail,
}: {
  status: ViewStatus
  statusDetail?: string | null | undefined
}): JSX.Element | null {
  const b = statusBanner(status, statusDetail)
  if (b === undefined) return null
  return (
    <section className={`banner ${b.tone}`} role={b.tone === 'busy' ? 'status' : 'alert'}>
      <div className="banner-title">
        <span className={`dot ${b.tone}`} aria-hidden="true" />
        {b.title}
        <span className="sr">(상태: {RUN_STATUS_LABEL[status]})</span>
      </div>
      <div className="banner-body">{b.body}</div>
      {b.detail !== undefined && <div className="banner-detail mono">{b.detail}</div>}
    </section>
  )
}
