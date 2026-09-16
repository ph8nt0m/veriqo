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
  split,
  read,
  onRead,
  blame,
}: {
  finding: ViewableFinding
  onClose: () => void
  onDismiss: () => void
  dismissing: boolean
  /** unified / split. `u` 키가 바꾼다 */
  split?: boolean
  /** 이미 읽었나. **무시와 다르다** */
  read?: boolean
  onRead?: (read: boolean) => void
  /** 이 줄을 누가 바꿨나. 없으면 표시하지 않는다 — 지어내지 않는다 */
  blame?: { author: string; sha: string } | undefined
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
        {/* **blame 은 있을 때만 보여준다.** 커밋 안 된 줄에는 없고,
            없는 것을 "알 수 없음"으로 채우면 줄마다 쓸모없는 칸이 생긴다 */}
        {blame !== undefined && (
          <span className="blame">
            {' '}
            · {blame.author} ({blame.sha.slice(0, 7)})
          </span>
        )}
      </div>

      {onRead !== undefined && (
        <label className="toggle read-toggle">
          <input
            type="checkbox"
            checked={read === true}
            onChange={(e) => onRead(e.currentTarget.checked)}
          />
          {/* 읽음은 무시가 아니다. 라벨이 그것을 말해야 한다 */}
          <span className="layer-meta">읽음 표시 (무시와 다르다 — 지적은 그대로 남는다)</span>
        </label>
      )}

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
          <Diff patch={finding.suggestedPatch} {...(split === true ? { split: true } : {})} />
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
export function Diff({ patch, split }: { patch: string; split?: boolean }): JSX.Element {
  // **split 은 unified 를 두 칸에 나누는 것이 아니다.** 삭제와 추가를 짝지어
  // 같은 행에 둬야 바뀐 줄을 좌우로 비교할 수 있다.
  if (split === true) return <SplitDiff patch={patch} />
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

/**
 * split 뷰.
 *
 * `suggestedPatch` 는 문자열이라 hunk 구조가 없다. 여기서는 **연속한 삭제·추가
 * 블록을 짝지어** 행을 만든다 — `core` 의 `splitRows` 와 같은 규칙이지만
 * 입력이 텍스트다.
 */
export function SplitDiff({ patch }: { patch: string }): JSX.Element {
  const rows = splitPatchLines(patch)
  return (
    <div className="code diff split-diff">
      {rows.map((r) => (
        <div className="split-row" key={r.key}>
          <span className={`split-cell ${r.left === undefined ? 'blank' : 'del'}`}>
            {r.left ?? ''}
          </span>
          <span className={`split-cell ${r.right === undefined ? 'blank' : 'add'}`}>
            {r.right ?? ''}
          </span>
        </div>
      ))}
    </div>
  )
}

export type SplitLine = { key: string; left?: string; right?: string }

/**
 * 패치 텍스트를 좌우 행으로.
 *
 * 컨텍스트 줄은 **양쪽에 같이** 둔다. 한쪽에만 두면 좌우 줄 수가 어긋나
 * 아래 내용이 전부 밀린다.
 */
export function splitPatchLines(patch: string): SplitLine[] {
  const out: SplitLine[] = []
  let dels: string[] = []
  let adds: string[] = []
  let offset = 0

  const flush = (): void => {
    const n = Math.max(dels.length, adds.length)
    for (let i = 0; i < n; i += 1) {
      out.push({
        key: `p${offset}-${i}`,
        ...(dels[i] !== undefined ? { left: dels[i] } : {}),
        ...(adds[i] !== undefined ? { right: adds[i] } : {}),
      })
    }
    dels = []
    adds = []
  }

  for (const line of patch.split('\n')) {
    offset += line.length + 1
    if (line.startsWith('+++') || line.startsWith('---')) continue
    if (line.startsWith('@@')) {
      flush()
      out.push({ key: `h${offset}`, left: line, right: line })
      continue
    }
    if (line.startsWith('-')) {
      dels.push(line)
      continue
    }
    if (line.startsWith('+')) {
      adds.push(line)
      continue
    }
    flush()
    out.push({ key: `c${offset}`, left: line, right: line })
  }
  flush()
  return out
}

export function diffClass(line: string): string {
  if (line.startsWith('+++') || line.startsWith('---')) return ''
  if (line.startsWith('@@')) return 'hunk'
  if (line.startsWith('+')) return 'add'
  if (line.startsWith('-')) return 'del'
  return ''
}
