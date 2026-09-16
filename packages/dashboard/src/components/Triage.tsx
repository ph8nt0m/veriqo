import type { JSX } from 'react'
import { percent, shortenPath } from '../format'
import type { Triaged, TriageSection, ViewableFinding } from '../types'
import { SECTION_HINT, SECTION_LABEL, TRIAGE_ORDER } from '../vocab'
import { CategoryTag, EffortTag, SeverityText, Tag, TypeTag } from './atoms'

/**
 * Needs your attention — **4 섹션, triage 순서**.
 *
 * severity 순서가 아니다. `pending` 은 severity 가 높아도 **작업이 아니라 확인
 * 대상**이다 — 검증이 실행 경로를 확정하지 못했으므로 "고쳐라"가 아니라
 * "확인하라"다. 이 구분이 pending 섹션의 존재 이유다.
 *
 * **빈 섹션도 렌더한다.** 4개가 항상 보여야 사용자가 "Blockers 가 없다"와
 * "Blockers 섹션이 화면에 없다"를 구분할 수 있다.
 *
 * 다만 **한 줄로 접는다.** 실측에서 finding 1개짜리 리뷰를 띄웠더니 빈 섹션
 * 셋이 700px 를 먹고 진짜 지적이 접힘 아래로 밀렸다 — 0개를 알리려다 있는
 * 것을 가린 셈이다. 제목·개수는 남기고 설명과 "없다" 줄을 뺀다.
 */
export function Triage({
  triaged,
  selectedId,
  onSelect,
}: {
  triaged: Triaged
  selectedId?: string | undefined
  onSelect: (id: string) => void
}): JSX.Element {
  return (
    <div>
      <h2 className="section-title">NEEDS YOUR ATTENTION</h2>
      {TRIAGE_ORDER.map((section) => (
        <Section
          key={section}
          section={section}
          findings={triaged[section] as ViewableFinding[]}
          selectedId={selectedId}
          onSelect={onSelect}
        />
      ))}
    </div>
  )
}

function Section({
  section,
  findings,
  selectedId,
  onSelect,
}: {
  section: TriageSection
  findings: ViewableFinding[]
  selectedId?: string | undefined
  onSelect: (id: string) => void
}): JSX.Element {
  const empty = findings.length === 0
  return (
    <section
      // `empty` 는 쓰지 않는다 — 독립 빈 화면 블록(`.empty`)의 점선 테두리와
      // 가운데 정렬이 함께 걸려 섹션이 커다란 상자로 그려진다.
      className={empty ? 'section section-empty' : 'section'}
      aria-label={SECTION_LABEL[section]}
    >
      <header className="section-head">
        <span className="section-name">{SECTION_LABEL[section]}</span>
        <span className="section-count">{findings.length}</span>
        {/* 설명은 **내용이 있을 때만** 쓴다. 비었을 때는 그 섹션이 무엇인지보다
            "여기엔 없다"가 전부이고, 그 말은 개수 `0` 이 이미 하고 있다. */}
        {!empty && <span className="section-hint">{SECTION_HINT[section]}</span>}
      </header>
      {!empty &&
        findings.map((f) => (
          <FindingRow
            key={f.id}
            finding={f}
            selected={f.id === selectedId}
            onSelect={() => onSelect(f.id)}
          />
        ))}
    </section>
  )
}

function FindingRow({
  finding,
  selected,
  onSelect,
}: {
  finding: ViewableFinding
  selected: boolean
  onSelect: () => void
}): JSX.Element {
  const lines =
    finding.lineStart === finding.lineEnd
      ? `${finding.lineStart}`
      : `${finding.lineStart}-${finding.lineEnd}`
  return (
    <button
      type="button"
      className="finding"
      aria-current={selected}
      onClick={onSelect}
      data-finding-id={finding.id}
    >
      <SeverityText severity={finding.severity} />
      <span className="finding-main">
        <span className="finding-sum">{finding.shortSummary}</span>
        <span className="finding-meta">
          <span title={finding.file}>
            {shortenPath(finding.file)}:{lines}
          </span>
          <span>{percent(finding.confidence)}</span>
          <span>{finding.provenance.dimension}</span>
        </span>
      </span>
      <span className="finding-tags">
        {/* PLAUSIBLE 은 확인 대상이라는 표시다. CONFIRMED 에는 배지를 붙이지 않는다 —
            모든 행에 배지가 있으면 아무 행도 눈에 띄지 않는다. */}
        {finding.verdict === 'PLAUSIBLE' && (
          <Tag tone="plausible" title="검증이 실행 경로를 확정하지 못했다">
            plausible
          </Tag>
        )}
        {finding.resolved === true && <Tag tone="resolved">해결됨</Tag>}
        {finding.outdated === true && <Tag tone="outdated">오래됨</Tag>}
        <TypeTag type={finding.type} />
        <CategoryTag category={finding.category} />
        <EffortTag effort={finding.effort} />
      </span>
    </button>
  )
}
