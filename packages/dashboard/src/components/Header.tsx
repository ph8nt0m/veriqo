import type { JSX } from 'react'
import type { RepoEntry } from '../types'

/**
 * 헤더 — 리포 선택 · 연결 상태 · 진행 줄 · 리뷰 실행.
 *
 * **데몬 연결 상태를 숨기지 않는다.** 데몬이 없으면 화면이 갱신되지 않는데,
 * 그것을 모르면 사용자가 "결함이 없다"고 읽는다 (ADR-0012 의 "데몬은 보이지
 * 않아야 한다"는 *플래그* 에 관한 말이고, 끊긴 연결은 알려야 한다).
 */
export function Header({
  repos,
  repoId,
  connected,
  liveLine,
  busy,
  onRepo,
  onRun,
}: {
  repos: RepoEntry[]
  repoId?: string | undefined
  connected: boolean
  liveLine?: string | undefined
  busy: boolean
  onRepo: (id: string) => void
  onRun: () => void
}): JSX.Element {
  const repo = repos.find((r) => r.repoId === repoId)
  // 경로를 모르면 리뷰를 실행할 수 없다. 버튼을 눌러 400 을 받게 두지 않는다.
  const canRun = repo?.path !== undefined
  return (
    <header className="header">
      <span className="brand">VERIQO</span>
      <select
        className="repo-select"
        aria-label="리포 선택"
        value={repoId ?? ''}
        onChange={(e) => onRepo(e.currentTarget.value)}
      >
        {repos.length === 0 && <option value="">리뷰 기록이 없다</option>}
        {repos.map((r) => (
          <option key={r.repoId} value={r.repoId}>
            {r.repoId} ({r.reviews})
          </option>
        ))}
      </select>
      <span className="spacer" />
      {liveLine !== undefined && (
        <span className="live" aria-live="polite">
          {liveLine}
        </span>
      )}
      <span className="hint">
        <span className={`dot ${connected ? 'ok' : 'muted'}`} aria-hidden="true" />
        <span className="conn">{connected ? '데몬 연결됨' : '데몬 미연결'}</span>
      </span>
      <button
        type="button"
        className="btn primary"
        onClick={onRun}
        disabled={busy || !canRun}
        title={
          canRun
            ? `${repo?.path} 를 리뷰한다`
            : '이 리포의 로컬 경로를 모른다 — CLI 로 한 번 리뷰하면 등록된다'
        }
      >
        {busy ? '리뷰 중…' : '리뷰 실행'}
      </button>
    </header>
  )
}
