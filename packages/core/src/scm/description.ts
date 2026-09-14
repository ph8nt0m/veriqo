import type { CodeRabbitConfig } from '@veriqo/config'

/**
 * PR 설명 갱신 (research/02 §1-1).
 *
 * **원래 설계에 없던 것이다.** Veriqo 는 PR 설명을 건드리지 않는 설계였는데
 * CodeRabbit 은 설명을 쓴다 — 패리티에 필수다.
 *
 * 규칙:
 * - 플레이스홀더(`@coderabbitai summary` 기본)가 있으면 **그 자리에** 치환한다
 * - 없으면 설명 **하단에 append** 한다
 * - 매 증분 푸시마다 재생성한다 → 우리가 쓴 구간을 마커로 감싸 교체 가능하게
 * - `high_level_summary: false` 여도 **플레이스홀더가 있으면 여전히 삽입한다**
 *   (문서가 명시. 사용자가 자리를 지정했다면 그게 더 강한 의사표시다)
 */

export const DEFAULT_SUMMARY_PLACEHOLDER = '@coderabbitai summary'
export const DEFAULT_TITLE_PLACEHOLDER = '@coderabbitai'

/** 우리가 쓴 구간. 재생성 때 이 사이만 교체한다 */
export const SUMMARY_BEGIN = '<!-- veriqo:summary:begin -->'
export const SUMMARY_END = '<!-- veriqo:summary:end -->'

export function summaryPlaceholder(config: CodeRabbitConfig): string {
  const v = config.reviews?.high_level_summary_placeholder
  return typeof v === 'string' && v.trim() !== '' ? v : DEFAULT_SUMMARY_PLACEHOLDER
}

export function titlePlaceholder(config: CodeRabbitConfig): string {
  const v = config.reviews?.auto_title_placeholder
  return typeof v === 'string' && v.trim() !== '' ? v : DEFAULT_TITLE_PLACEHOLDER
}

/**
 * 요약을 설명에 넣을지 판단한다.
 *
 * `high_level_summary` 가 false 여도 플레이스홀더가 있으면 넣는다 — 문서 명시.
 * 워크스루로 옮기는 토글이 켜져 있으면 설명에는 넣지 않는다.
 */
export function shouldWriteSummary(config: CodeRabbitConfig, body: string): boolean {
  const r = config.reviews ?? {}
  if (r.high_level_summary_in_walkthrough === true) return false
  if (body.includes(summaryPlaceholder(config))) return true
  return r.high_level_summary !== false
}

function wrap(summary: string): string {
  return [SUMMARY_BEGIN, summary.trim(), SUMMARY_END].join('\n')
}

/**
 * 설명 본문에 요약을 반영한 새 본문을 만든다.
 *
 * 순서가 중요하다:
 * 1. 이미 우리 구간이 있으면 **그 안만 교체** — 사용자가 구간 밖에 쓴 내용을 지우지 않는다
 * 2. 플레이스홀더가 있으면 그 자리에 치환
 * 3. 둘 다 없으면 하단에 append
 */
export function applySummary(body: string, summary: string, config: CodeRabbitConfig): string {
  const block = wrap(summary)
  const begin = body.indexOf(SUMMARY_BEGIN)
  const end = body.indexOf(SUMMARY_END)

  if (begin !== -1 && end !== -1 && end > begin) {
    return body.slice(0, begin) + block + body.slice(end + SUMMARY_END.length)
  }

  const ph = summaryPlaceholder(config)
  if (body.includes(ph)) {
    // 플레이스홀더는 **한 번만** 치환한다. 여러 개면 첫 자리가 사용자 의도다.
    return body.replace(ph, block)
  }

  const base = body.trimEnd()
  return base === '' ? block : `${base}\n\n${block}`
}

/** 우리가 쓴 요약 구간만 제거한다. 나머지 본문은 건드리지 않는다 */
export function stripSummary(body: string): string {
  const begin = body.indexOf(SUMMARY_BEGIN)
  const end = body.indexOf(SUMMARY_END)
  if (begin === -1 || end === -1 || end < begin) return body
  return (body.slice(0, begin) + body.slice(end + SUMMARY_END.length)).replace(/\n{3,}/g, '\n\n')
}

/**
 * 제목을 자동 생성할지.
 *
 * **제목은 플레이스홀더가 있을 때만 건드린다.** 설명과 달리 제목은 사용자가
 * 신중히 쓴 것일 가능성이 높고, 덮어쓰면 되돌리기 번거롭다.
 */
export function shouldWriteTitle(config: CodeRabbitConfig, title: string): boolean {
  return title.trim() === titlePlaceholder(config)
}
