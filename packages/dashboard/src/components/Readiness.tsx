import type { JSX, ReactNode } from 'react'
import { useState } from 'react'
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
 *
 * ## 왜 접나
 *
 * 카드가 판정 한 줄 · 신뢰도 주석 한 줄 · driver 6줄 · 헤더로 열 줄 남짓을
 * 차지했고, 그게 **코드 위에** 있었다. 리뷰 화면의 중앙은 코드다 (ADR-0020
 * 티어 B) — 매번 스크롤로 걷어내야 하는 판정은 읽히지 않는다.
 *
 * **접히는 것은 `Ready` + `high` 하나뿐이다.** 접는 것이 나쁜 소식을 덮는
 * 장치가 되면 안 된다. 특히 `Ready` + `low` 는 "괜찮다"가 아니라 "판단할
 * 근거를 충분히 보지 못했다"이므로, 밴드만 보고 접으면 **가장 오해하기 쉬운
 * 조합에서 그 경고가 사라진다.** 한 줄로 줄어드는 것은 판정도 신뢰도도 더
 * 할 말이 없을 때다.
 */

const MAX_DRIVERS = 6

export function Readiness({
  readiness,
  trailing,
}: {
  readiness: MergeReadiness
  /**
   * 판정 줄 오른쪽에 붙일 것 (Change Stack 토글 등).
   *
   * **무엇인지 알지 않는다.** 칩 하나를 위해 줄 하나를 더 쓰면 그 줄만큼
   * 코드가 밀리므로 같은 줄에 태우되, 이 컴포넌트가 스택을 알 이유는 없다.
   */
  trailing?: ReactNode
}): JSX.Element {
  const shown = readiness.drivers.slice(0, MAX_DRIVERS)
  const rest = readiness.drivers.length - shown.length
  const [open, setOpen] = useState(!(readiness.band === 'Ready' && readiness.confidence === 'high'))
  const detailId = 'readiness-detail'

  return (
    <section className={`readiness${open ? ' open' : ''}`} aria-label="merge readiness">
      <div className="readiness-top">
        <span className={`band ${BAND_TONE[readiness.band]}`}>{readiness.band}</span>
        <span className="conf">confidence {readiness.confidence}</span>
        {/* 접혀 있을 때만 한 줄로 자른다. 펼치면 **같은 문단이 그대로 늘어난다**
            — 아래에 전문을 한 벌 더 두면 짧은 rationale 이 두 번 찍힌다 */}
        <p className="rationale">{readiness.rationale}</p>
        {trailing}
        <button
          type="button"
          className="chip readiness-more"
          aria-expanded={open}
          aria-controls={detailId}
          onClick={() => setOpen((v) => !v)}
        >
          {/* driver 가 없어도 신뢰도 주석은 있다. 그래서 "근거"를 늘 열 수 있다 */}
          근거{readiness.drivers.length > 0 ? ` ${readiness.drivers.length}` : ''}
          {open ? ' ▾' : ' ▸'}
        </button>
      </div>
      {open && (
        <div className="readiness-detail" id={detailId}>
          <p className="conf-note">{CONFIDENCE_NOTE[readiness.confidence]}</p>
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
        </div>
      )}
    </section>
  )
}
