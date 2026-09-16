import type { JSX } from 'react'
import type { RepoEntry } from '../types'
import { producedFindings, RUN_STATUS_LABEL } from '../vocab'

/**
 * 헤더 — 리포 선택 · 연결 상태 · 진행 줄 · 리뷰 실행.
 *
 * **데몬 연결 상태를 숨기지 않는다.** 데몬이 없으면 화면이 갱신되지 않는데,
 * 그것을 모르면 사용자가 "결함이 없다"고 읽는다 (ADR-0012 의 "데몬은 보이지
 * 않아야 한다"는 *플래그* 에 관한 말이고, 끊긴 연결은 알려야 한다).
 */
/**
 * 리포 한 줄.
 *
 * **마지막 런이 `success` 가 아니면 그 사실을 쓴다.** 리뷰 개수만 보이면
 * 마지막 런이 오류로 끝난 리포가 정상 리포와 글자 하나 다르지 않게 보이고,
 * 사용자는 "리뷰 12건이 쌓인 리포"로 읽는다 (ADR-0020).
 *
 * `<option>` 은 마크업을 넣을 수 없으므로 색이 아니라 글자로 구분한다.
 *
 * **경로가 사라진 리포도 말한다.** 지운 클론이 목록에 그대로 남아 있었고,
 * 고르면 리뷰 실행이 조용히 실패한다. 행을 지우지 않는 이유는 리뷰 이력이
 * 남아야 하고 경로만 옮겼을 수도 있어서다 — 사실만 쓰고 판단은 사용자가 한다.
 */
export function optionLabel(r: RepoEntry): string {
  const tail = producedFindings(r.lastStatus)
    ? `${r.reviews}`
    : `${r.reviews} · 마지막 ${RUN_STATUS_LABEL[r.lastStatus]}`
  const gone = r.pathExists === false ? ' · 경로 없음' : ''
  return `${r.repoId} (${tail})${gone}`
}

export function Header({
  repos,
  repoId,
  connected,
  liveLine,
  busy,
  settingsOpen,
  onRepo,
  onRun,
  onSettings,
}: {
  repos: RepoEntry[]
  repoId?: string | undefined
  connected: boolean
  liveLine?: string | undefined
  busy: boolean
  /** 설정 화면이 열려 있나 */
  settingsOpen?: boolean | undefined
  onRepo: (id: string) => void
  onRun: () => void
  onSettings?: (() => void) | undefined
}): JSX.Element {
  const repo = repos.find((r) => r.repoId === repoId)
  // 경로를 모르면 리뷰를 실행할 수 없다. 버튼을 눌러 400 을 받게 두지 않는다.
  // **경로가 사라졌으면 못 돌린다.** 눌러도 데몬에서 실패하는 버튼을
  // 활성화해 두면 "실패할 버튼만 남는" 상태가 된다.
  const canRun = repo?.path !== undefined && repo.pathExists !== false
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
            {optionLabel(r)}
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
      {onSettings !== undefined && (
        <button
          type="button"
          className="btn"
          aria-pressed={settingsOpen === true}
          onClick={onSettings}
          title="조직 감시 설정"
        >
          설정
        </button>
      )}
      <button
        type="button"
        className="btn primary"
        onClick={onRun}
        disabled={busy || !canRun}
        title={
          canRun
            ? `${repo?.path} 를 리뷰한다`
            : repo?.pathExists === false
              ? `${repo.path} 가 없다 — 지웠거나 옮겼다. 그 위치에서 CLI 로 한 번 리뷰하면 다시 등록된다`
              : '이 리포의 로컬 경로를 모른다 — CLI 로 한 번 리뷰하면 등록된다'
        }
      >
        {busy ? '리뷰 중…' : '리뷰 실행'}
      </button>
    </header>
  )
}
