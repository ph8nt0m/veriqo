import type { JSX } from 'react'
import { formatRelative } from '../format'
import type { OrgEntry } from '../types'

/**
 * 조직 감시 설정.
 *
 * **설정만 보여주지 않는다.** 켰는데 안 도는 상태를 구분할 수 있어야 한다 —
 * 감시 루프가 꺼진 데몬이면 저장은 되지만 돌지 않고, 그 사실을 말하지 않으면
 * 사용자는 켜 놓고 기다린다.
 */
export function Orgs({
  orgs,
  watching,
  running,
  busy,
  onToggle,
  onFailOn,
  onAdd,
  onRemove,
}: {
  orgs: OrgEntry[]
  /** 감시 루프가 살아 있나 */
  watching: boolean
  /** 지금 폴링 중인 조직 */
  running: string[]
  busy: boolean
  onToggle: (org: string, enabled: boolean) => void
  /** `null` 은 "막지 않는다" */
  onFailOn: (org: string, failOn: 'critical' | 'major' | 'minor' | null) => void
  onAdd: (org: string) => void
  onRemove: (org: string) => void
}): JSX.Element {
  return (
    <section className="orgs" aria-label="조직 감시">
      <header className="section-head">
        <span className="section-name">조직 감시</span>
        <span className="section-hint">
          켜 두면 데몬이 조직 전체의 PR 을 폴링해 자동 리뷰한다. 별도 프로세스가 필요 없다.
        </span>
        <span className="section-hint warn-text">
          ⚠️ 켜는 순간부터 <strong>실제 리뷰가 돌고 PR 에 코멘트가 달린다.</strong> 추가만 해 두고
          나중에 켤 수 있다.
        </span>
      </header>

      {!watching && orgs.length > 0 && (
        // 저장은 됐는데 돌지 않는다. **조용히 두면 켜 놓고 기다린다.**
        <div className="banner warn" role="alert">
          <div className="banner-title">
            <span className="dot warn" aria-hidden="true" />
            감시 루프가 꺼져 있다
          </div>
          <div className="banner-body">
            설정은 저장되지만 지금은 돌지 않는다. `veriqo daemon` 으로 데몬을 다시 띄우면 켜진다.
          </div>
        </div>
      )}

      <form
        className="org-add"
        onSubmit={(e) => {
          e.preventDefault()
          const input = e.currentTarget.elements.namedItem('org')
          if (!(input instanceof HTMLInputElement)) return
          const value = input.value.trim()
          if (value === '') return
          onAdd(value)
          input.value = ''
        }}
      >
        <input
          className="org-input"
          name="org"
          placeholder="GitHub 조직 이름 (예: acme)"
          aria-label="조직 이름"
          disabled={busy}
        />
        <button type="submit" className="btn" disabled={busy}>
          추가
        </button>
      </form>

      {orgs.length > 0 && orgs.every((o) => !o.enabled) && (
        // 추가만 하고 켜지 않은 상태. 사용자가 켠 줄 알고 기다리면 안 된다.
        <div className="more">전부 꺼져 있다 — 체크박스를 켜야 리뷰가 돈다.</div>
      )}

      {orgs.length === 0 ? (
        <div className="more">감시 중인 조직이 없다.</div>
      ) : (
        orgs.map((o) => (
          <div className="org-row" key={o.org}>
            <label className="toggle">
              <input
                type="checkbox"
                checked={o.enabled}
                disabled={busy}
                onChange={(e) => onToggle(o.org, e.currentTarget.checked)}
              />
              <span className="org-name">{o.org}</span>
            </label>
            <span className="org-meta">
              {o.intervalSeconds}초마다 · 회차당 {o.maxPerCycle}개{o.commands ? ' · 명령 감지' : ''}
            </span>
            {/**
             * 머지 차단 기준.
             *
             * **리포 설정이 아니라 여기 있는 이유**: 리뷰당하는 리포가 자기
             * 게이트의 강도를 정하면 게이트가 아니다.
             */}
            <label className="org-gate">
              <span className="org-gate-label">머지 차단</span>
              <select
                value={o.failOn ?? ''}
                disabled={busy}
                onChange={(e) => {
                  const v = e.currentTarget.value
                  onFailOn(o.org, v === '' ? null : (v as 'critical' | 'major' | 'minor'))
                }}
              >
                <option value="">안 함</option>
                <option value="critical">critical 이상</option>
                <option value="major">major 이상</option>
                <option value="minor">minor 이상</option>
              </select>
            </label>
            <span className="spacer" />
            <span className="org-state">{stateOf(o, running)}</span>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => onRemove(o.org)}
              title={`${o.org} 를 감시 목록에서 뺀다`}
            >
              제거
            </button>
          </div>
        ))
      )}
    </section>
  )
}

/**
 * 조직 한 줄의 상태.
 *
 * **오류를 마지막 폴링 시각보다 먼저 보여준다.** "3분 전 폴링" 만 보이면
 * 실패하고 있다는 사실이 묻힌다.
 */
export function stateOf(o: OrgEntry, running: readonly string[]): string {
  if (!o.enabled) return '꺼짐'
  if (running.includes(o.org)) return '폴링 중…'
  if (o.lastError !== undefined) return `실패: ${o.lastError.slice(0, 60)}`
  if (o.lastPolledAt === undefined) return '아직 돌지 않았다'
  return `${formatRelative(o.lastPolledAt)} 확인`
}
