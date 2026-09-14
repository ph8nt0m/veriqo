import type { JSX, ReactNode } from 'react'
import { effortText, SEVERITY_LABEL, SEVERITY_TONE, STATUS_TONE } from '../format'
import type { Category, Effort, FindingType, Severity, ViewStatus } from '../types'
import { CATEGORY_LABEL, CATEGORY_TONE, RUN_STATUS_LABEL } from '../vocab'

/**
 * 작은 표시 조각들.
 *
 * **색만으로 구분되는 정보는 두지 않는다.** 점 옆에는 항상 글자가 있고,
 * 이모지를 아이콘으로 쓰지 않는다 — 폰트에 따라 정렬이 깨지고 스크린리더가
 * 읽는 내용이 달라진다.
 */

export function Dot({ tone, label }: { tone: string; label: string }): JSX.Element {
  // 점은 장식이다. 의미는 옆의 글자가 나른다.
  return <span className={`dot ${tone}`} aria-hidden="true" title={label} />
}

export function StatusDot({ status }: { status: ViewStatus }): JSX.Element {
  return <Dot tone={STATUS_TONE[status]} label={RUN_STATUS_LABEL[status]} />
}

export function SeverityText({ severity }: { severity: Severity }): JSX.Element {
  return (
    <span className={`finding-sev ${SEVERITY_TONE[severity]}`}>
      <Dot tone={SEVERITY_TONE[severity]} label={SEVERITY_LABEL[severity]} />
      {SEVERITY_LABEL[severity]}
    </span>
  )
}

export function Tag({
  children,
  tone,
  title,
}: {
  children: ReactNode
  // `?:` 와 `| undefined` 를 함께 쓴다. exactOptionalPropertyTypes 아래에서
  // `tone={undefined}` 를 합법으로 만들어야 조건부 전달이 가능하다.
  tone?: string | undefined
  title?: string | undefined
}): JSX.Element {
  return (
    <span
      className={tone === undefined ? 'tag' : `tag ${tone}`}
      {...(title !== undefined ? { title } : {})}
    >
      {children}
    </span>
  )
}

export function CategoryTag({ category }: { category: Category }): JSX.Element {
  return (
    <Tag tone={CATEGORY_TONE[category]} title={category}>
      {CATEGORY_LABEL[category]}
    </Tag>
  )
}

/** effort × reward 2×2. **severity 사다리가 아니다** — 다음 행동을 바꾸는 축이다 */
export function EffortTag({ effort }: { effort: Effort }): JSX.Element {
  return <Tag title={`effort ${effort.effort} · reward ${effort.reward}`}>{effortText(effort)}</Tag>
}

export function TypeTag({ type }: { type: FindingType }): JSX.Element {
  return <Tag>{type}</Tag>
}

/** 아이콘은 SVG 로 그린다 (Lucide 의 `x`). 이모지를 쓰지 않는다 */
export function CloseIcon(): JSX.Element {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  )
}
