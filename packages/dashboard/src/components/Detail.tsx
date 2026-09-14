import type { JSX } from 'react'
import { percent } from '../format'
import type { ViewableFinding } from '../types'
import { CategoryTag, CloseIcon, EffortTag, SeverityText, Tag, TypeTag } from './atoms'

/**
 * finding 상세.
 *
 * 순서에 의도가 있다. **실패 시나리오가 맨 위다** — 그것이 이 finding 이 존재할
 * 자격이고, 읽고 나서 "그래서 뭐가 깨지나"를 되묻게 하면 안 된다 (ADR-0004).
 *
 * provenance 를 반드시 보여준다. 8종 룰 파일이 흡수되므로 "이게 왜 나왔나"에
 * 답할 수 없으면 사용자가 룰을 고칠 수 없다 (ADR-0006).
 */
export function Detail({
  finding,
  onClose,
  onDismiss,
  dismissing,
}: {
  finding: ViewableFinding
  onClose: () => void
  onDismiss: () => void
  dismissing: boolean
}): JSX.Element {
  const lines =
    finding.lineStart === finding.lineEnd
      ? `${finding.lineStart}`
      : `${finding.lineStart}-${finding.lineEnd}`
  const p = finding.provenance
  return (
    <aside className="detail" aria-label="finding 상세">
      <div className="detail-head">
        <span className="detail-title">{finding.shortSummary}</span>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="상세 닫기 (esc)">
          <CloseIcon />
        </button>
      </div>

      <div className="detail-loc mono">
        {finding.file}:{lines}
      </div>

      <div className="finding-tags" style={{ justifyContent: 'flex-start' }}>
        <SeverityText severity={finding.severity} />
        <TypeTag type={finding.type} />
        <CategoryTag category={finding.category} />
        <EffortTag effort={finding.effort} />
        <Tag
          tone={finding.verdict === 'PLAUSIBLE' ? 'plausible' : undefined}
          title={
            finding.verdict === 'PLAUSIBLE'
              ? '검증이 실행 경로를 확정하지 못했다 — 작업이 아니라 확인 대상이다'
              : '적대적 검증을 통과했다'
          }
        >
          {finding.verdict}
        </Tag>
      </div>

      {/* 필수 필드. 없으면 finding 이 만들어지지 않으므로 항상 있다. */}
      <div className="field emphatic" style={{ marginTop: 'var(--s4)' }}>
        <div className="field-label">실패 시나리오</div>
        <div className="field-body">{finding.failureScenario}</div>
      </div>

      <div className="field">
        <div className="field-label">요약</div>
        <div className="field-body">{finding.summary}</div>
      </div>

      {finding.comment !== undefined && finding.comment !== '' && (
        <div className="field">
          <div className="field-label">코멘트</div>
          <div className="field-body">{finding.comment}</div>
        </div>
      )}

      <div className="field">
        <div className="field-label">수정 지시문 (Autofix 가 읽는다)</div>
        <pre className="code">{finding.agentPrompt}</pre>
      </div>

      {finding.suggestedPatch !== undefined && finding.suggestedPatch !== '' && (
        <div className="field">
          <div className="field-label">제안 패치</div>
          <Diff patch={finding.suggestedPatch} />
        </div>
      )}

      <div className="field">
        <div className="field-label">provenance — 왜 이 지적이 나왔나</div>
        <dl className="kv">
          <dt>차원</dt>
          <dd>{p.dimension}</dd>
          <dt>confidence</dt>
          <dd>{percent(finding.confidence)}</dd>
          {p.ruleSource !== undefined && (
            <>
              <dt>룰</dt>
              <dd>{p.ruleSource}</dd>
            </>
          )}
          {p.linterSource !== undefined && (
            <>
              <dt>린터</dt>
              <dd>{p.linterSource}</dd>
            </>
          )}
          {p.verifiedBy !== undefined && (
            <>
              <dt>검증</dt>
              <dd>{p.verifiedBy}</dd>
            </>
          )}
          {finding.reachability !== undefined && (
            <>
              <dt>도달 가능성</dt>
              <dd>{finding.reachability}</dd>
            </>
          )}
          {finding.exploitability !== undefined && (
            <>
              <dt>악용 난이도</dt>
              <dd>{finding.exploitability}</dd>
            </>
          )}
          {finding.estimatedReviewMinutes !== undefined && (
            <>
              <dt>리뷰 추정</dt>
              <dd>{finding.estimatedReviewMinutes}분</dd>
            </>
          )}
          <dt>id</dt>
          <dd>{finding.id}</dd>
        </dl>
      </div>

      <div className="detail-actions">
        <button
          type="button"
          className="btn"
          onClick={() => void navigator.clipboard?.writeText(finding.agentPrompt)}
        >
          수정 지시문 복사
        </button>
        <button type="button" className="btn" onClick={onDismiss} disabled={dismissing}>
          {dismissing ? '무시 중…' : '이 결함 무시'}
        </button>
      </div>
    </aside>
  )
}

/**
 * 통합 diff 를 색으로 구분한다.
 *
 * `---`·`+++` 헤더를 추가·삭제로 착각하지 않도록 **헤더를 먼저 걸러낸다** —
 * 순서를 뒤집으면 모든 패치의 첫 두 줄이 초록·빨강으로 칠해진다.
 */
export function Diff({ patch }: { patch: string }): JSX.Element {
  // 줄 내용은 중복될 수 있다. **문자 오프셋**을 키로 쓴다 — 인덱스와 달리
  // 패치 안에서 유일하고, 목록이 재배열되지 않으므로 안정적이다.
  let offset = 0
  const lines = patch.split('\n').map((text) => {
    const key = `@${offset}`
    offset += text.length + 1
    return { key, text }
  })
  return (
    <pre className="code diff">
      {lines.map((l) => (
        <span key={l.key} className={diffClass(l.text)}>
          {l.text}
          {'\n'}
        </span>
      ))}
    </pre>
  )
}

export function diffClass(line: string): string {
  if (line.startsWith('+++') || line.startsWith('---')) return ''
  if (line.startsWith('@@')) return 'hunk'
  if (line.startsWith('+')) return 'add'
  if (line.startsWith('-')) return 'del'
  return ''
}
