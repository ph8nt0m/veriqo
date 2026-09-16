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

/**
 * 데몬이 옛 빌드로 떠 있다.
 *
 * **이것을 말하지 않으면 사용자가 자기 코드를 의심한다.** 고친 화면이 안
 * 보이는데 이유가 데몬에 있으면 그것은 도구의 잘못이고, 도구가 말해야 한다.
 *
 * 옛 데몬은 `buildStale` 을 주지 않는다. `undefined` 를 "낡았다"로 읽으면
 * 안 사라지는 배너가 되고, 그러면 그 배너를 다시는 안 믿게 된다.
 */
export function StaleBuildBanner({ stale }: { stale?: boolean | undefined }): JSX.Element | null {
  if (stale !== true) return null
  return (
    <section className="banner warn stale-build" role="alert">
      <div className="banner-title">
        <span className="dot warn" aria-hidden="true" />
        데몬이 옛 빌드로 떠 있다
      </div>
      <div className="banner-body">
        코드가 다시 빌드됐지만 이 데몬은 그 전에 시작했다 — 지금 보이는 화면과 동작은 옛 것이다.
        데몬을 재시작하라.
      </div>
    </section>
  )
}
