import type { JSX } from 'react'
import { formatRelative } from '../format'
import type { RepoEntry, ReviewListItem } from '../types'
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
  reviews = [],
  reviewId,
  onReview,
  onRepo,
  onRun,
  onSettings,
}: {
  repos: RepoEntry[]
  repoId?: string | undefined
  /**
   * 이 리포의 런.
   *
   * **좌측 레일이 아니라 헤더에 둔다.** 레일 264px 는 변경 안을 탐색하는
   * 데 쓴다(CodeRabbit 의 Layers/Files 자리) — 런 한 줄에 그 폭을 쓰면
   * 정작 읽어야 할 파일 목록이 갈 곳이 없다.
   */
  reviews?: readonly ReviewListItem[]
  reviewId?: number | undefined
  onReview?: ((id: number) => void) | undefined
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
  const current = reviews.find((r) => r.id === reviewId) ?? reviews[0]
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
      {/* 런 셀렉터 — CodeRabbit 의 스냅샷 셀렉터 자리다 */}
      {reviews.length > 0 && onReview !== undefined && (
        <select
          className="run-select"
          aria-label="런 선택"
          value={current?.id ?? ''}
          onChange={(e) => onReview(Number(e.currentTarget.value))}
        >
          {reviews.map((r) => (
            <option key={r.id} value={r.id}>
              {runLabel(r)}
            </option>
          ))}
        </select>
      )}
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

/**
 * 런 한 줄.
 *
 * **결과가 `success` 가 아니면 그 사실을 앞세운다.** 개수만 보이면 아무것도
 * 말해주지 않은 런이 정상 런과 구별되지 않는다 (ADR-0020).
 */
export function runLabel(r: ReviewListItem): string {
  const when = formatRelative(r.startedAt)
  if (!producedFindings(r.status)) return `${when} · ${RUN_STATUS_LABEL[r.status]}`
  return `${when} · finding ${r.findings}개`
}
