import type { JSX } from 'react'
import { BAND_TONE, CONFIDENCE_NOTE } from '../format'
import type { MergeReadiness } from '../types'

/**
 * merge readiness.
 *
 * 세 가지를 흐리지 않는다:
 * - **merge readiness ≠ mergeability.** 여기서 답하는 질문은 "머지해야 하는가"
 *   뿐이다. 체크 통과·충돌 여부는 SCM 이 안다. 그래서 "머지 가능"이라고 쓰지 않는다.
 * - **confidence 는 변경이 아니라 주장을 수식한다.** low 를 "문제 있음"으로
 *   읽히게 두면 판정이 뒤집힌다.
 * - **drivers 의 상태 4개는 서로 다르다.** addressed 는 푸시가 고쳤다는 뜻,
 *   superseded 는 아무도 조치하지 않았는데 평가가 교체됐다는 뜻이다.
 */

const MAX_DRIVERS = 6

export function Readiness({ readiness }: { readiness: MergeReadiness }): JSX.Element {
  const shown = readiness.drivers.slice(0, MAX_DRIVERS)
  const rest = readiness.drivers.length - shown.length
  return (
    <section className="readiness" aria-label="merge readiness">
      <div className="readiness-top">
        <span className={`band ${BAND_TONE[readiness.band]}`}>{readiness.band}</span>
        <span className="conf">confidence {readiness.confidence}</span>
        <p className="rationale">{readiness.rationale}</p>
        <p className="conf-note">{CONFIDENCE_NOTE[readiness.confidence]}</p>
      </div>
      {shown.length > 0 && (
        <div className="drivers">
          <div className="drivers-head">판정을 움직인 것</div>
          {shown.map((d) => (
            <div className="driver" key={d.findingId}>
              <span className={`driver-sev ${d.severity}`}>{d.severity}</span>
              <span className="driver-status">{d.status}</span>
              <span className="driver-text">{d.summary}</span>
            </div>
          ))}
          {rest > 0 && <div className="more">그 밖에 {rest}개</div>}
        </div>
      )}
    </section>
  )
}
