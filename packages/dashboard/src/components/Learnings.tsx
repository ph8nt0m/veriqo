import type { JSX } from 'react'
import { useState } from 'react'
import { formatRelative } from '../format'
import type { LearningEntry, LearningFilter, LearningStats } from '../types'

/**
 * learnings 관리 (ADR-0008 · ADR-0020).
 *
 * **"한 번도 안 쓴 것"을 눈에 띄게 둔다.** 지식 베이스가 커지면 쓸모없는
 * 규약이 쌓이는데, 그것은 프롬프트 예산만 먹고 모델의 주의를 흩뜨린다.
 * KPI 카드의 `한 번도 안 씀` 이 0 보다 크면 테두리를 경고색으로 바꾼다 —
 * 0 일 때는 강조하지 않는다. 없는 문제를 칠하면 신호가 죽는다.
 */

export const PURGE_CONFIRM = 'DELETE ALL LEARNINGS'

export function Learnings({
  learnings,
  stats,
  filter,
  busy,
  onFilter,
  onEdit,
  onDelete,
  onStatus,
  onPurge,
}: {
  learnings: LearningEntry[]
  stats: LearningStats
  filter: LearningFilter
  busy: boolean
  onFilter: (f: LearningFilter) => void
  onEdit: (id: number, text: string) => void
  onDelete: (id: number) => void
  onStatus: (id: number, status: 'approved' | 'rejected') => void
  onPurge: (confirm: string) => void
}): JSX.Element {
  const [editing, setEditing] = useState<number | undefined>(undefined)
  const [draft, setDraft] = useState('')
  const [purging, setPurging] = useState(false)
  const [confirm, setConfirm] = useState('')

  return (
    <section className="learnings" aria-label="learnings">
      <header className="section-head">
        <span className="section-name">Learnings</span>
        <span className="section-hint">
          채팅·파일·CSV 로 모은 리포 규약이다. 리뷰 프롬프트에 들어간다 —
          <strong> path instructions 와 충돌하면 그쪽이 이긴다.</strong>
        </span>
      </header>

      <div className="kpis">
        <Kpi label="전체" value={stats.total} />
        <Kpi label="30일 내 사용" value={stats.active} />
        {/* 0 이면 강조하지 않는다 — 없는 문제를 빨갛게 칠하면 신호가 죽는다. */}
        <Kpi
          label="한 번도 안 씀"
          value={stats.neverUsed}
          {...(stats.neverUsed > 0 ? { tone: 'warn' as const } : {})}
        />
        <Kpi label="이번 주 생성" value={stats.createdThisWeek} />
      </div>

      <div className="learning-filters">
        {(['pending', 'approved', 'rejected'] as const).map((s) => (
          <button
            key={s}
            type="button"
            className="chip"
            // **`aria-pressed` 가 정본이다.** 기존 칩 스타일이 이 속성으로
            // 켜짐을 그리고, 스크린리더도 이것을 읽는다 — 클래스로 따로
            // 표시하면 눈에도 안 보이고 읽히지도 않는다.
            aria-pressed={filter.status === s}
            disabled={busy}
            onClick={() => onFilter(filter.status === s ? {} : { ...filter, status: s })}
          >
            {STATUS_LABEL[s]}
          </button>
        ))}
        <input
          className="learning-input"
          placeholder="파일 경로로 거르기"
          aria-label="파일 경로 필터"
          defaultValue={filter.filePattern ?? ''}
          disabled={busy}
          onBlur={(e) => onFilter({ ...filter, filePattern: e.currentTarget.value.trim() })}
        />
      </div>

      {learnings.length === 0 ? (
        <div className="more">
          {isFiltered(filter) ? '이 필터에 맞는 learning 이 없다.' : 'learning 이 아직 없다.'}
        </div>
      ) : (
        learnings.map((l) => (
          <div className="learning-row" key={l.id}>
            {editing === l.id ? (
              <form
                className="learning-edit"
                onSubmit={(e) => {
                  e.preventDefault()
                  const next = draft.trim()
                  // **빈 값으로 덮지 않는다.** 지우려면 삭제 버튼이 있다.
                  if (next === '' || next === l.text) {
                    setEditing(undefined)
                    return
                  }
                  onEdit(l.id, next)
                  setEditing(undefined)
                }}
              >
                <input
                  className="learning-input grow"
                  value={draft}
                  aria-label="learning 텍스트"
                  disabled={busy}
                  onChange={(e) => setDraft(e.currentTarget.value)}
                />
                <button type="submit" className="btn" disabled={busy}>
                  저장
                </button>
                <button type="button" className="btn" onClick={() => setEditing(undefined)}>
                  취소
                </button>
              </form>
            ) : (
              <>
                <span className={`learning-status ${l.status}`}>{STATUS_LABEL[l.status]}</span>
                <span className="learning-text">{l.text}</span>
                <span className="spacer" />
                <span className="learning-meta">{metaOf(l)}</span>
                {l.status === 'pending' && (
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    onClick={() => onStatus(l.id, 'approved')}
                  >
                    승인
                  </button>
                )}
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => {
                    setDraft(l.text)
                    setEditing(l.id)
                  }}
                >
                  고치기
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => onDelete(l.id)}
                  title={`learning #${l.id} 를 지운다`}
                >
                  삭제
                </button>
              </>
            )}
          </div>
        ))
      )}

      {stats.total > 0 && (
        <div className="learning-purge">
          {purging ? (
            <form
              className="learning-edit"
              onSubmit={(e) => {
                e.preventDefault()
                onPurge(confirm)
                setPurging(false)
                setConfirm('')
              }}
            >
              <span className="warn-text">
                되돌릴 수 없다. <code>{PURGE_CONFIRM}</code> 를 입력하라.
              </span>
              <input
                className="learning-input grow"
                aria-label="삭제 확인 문구"
                value={confirm}
                onChange={(e) => setConfirm(e.currentTarget.value)}
              />
              <button type="submit" className="btn danger" disabled={confirm !== PURGE_CONFIRM}>
                전부 삭제
              </button>
              <button type="button" className="btn" onClick={() => setPurging(false)}>
                취소
              </button>
            </form>
          ) : (
            <button type="button" className="btn" disabled={busy} onClick={() => setPurging(true)}>
              전부 삭제…
            </button>
          )}
        </div>
      )}
    </section>
  )
}

const STATUS_LABEL = {
  pending: '대기',
  approved: '적용',
  rejected: '거부',
} as const

function Kpi({ label, value, tone }: { label: string; value: number; tone?: 'warn' }): JSX.Element {
  return (
    <div className={`kpi${tone === undefined ? '' : ` ${tone}`}`}>
      <span className="kpi-value">{value}</span>
      <span className="kpi-label">{label}</span>
    </div>
  )
}

function isFiltered(f: LearningFilter): boolean {
  return f.status !== undefined || (f.filePattern ?? '') !== '' || (f.createdBy ?? '') !== ''
}

/**
 * 한 줄의 메타.
 *
 * **"한 번도 안 씀"을 시각으로 위장하지 않는다.** `lastUsedAt` 이 없을 때
 * `formatRelative(0)` 을 쓰면 "56년 전"이 나온다 — 쓴 적이 없다는 사실이
 * 오래전에 썼다는 거짓으로 바뀐다.
 */
export function metaOf(l: LearningEntry): string {
  const parts: string[] = []
  if (l.filePattern !== undefined && l.filePattern !== '') parts.push(l.filePattern)
  if (l.prScoped && l.sourcePrNumber !== undefined) parts.push(`#${l.sourcePrNumber} 한정`)
  parts.push(l.usageCount === 0 ? '한 번도 안 씀' : `사용 ${l.usageCount}회`)
  if (l.lastUsedAt !== undefined) parts.push(`${formatRelative(l.lastUsedAt)} 사용`)
  if (l.createdBy !== undefined) parts.push(l.createdBy)
  return parts.join(' · ')
}
