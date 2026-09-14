import { blocksMerge, type CheckResult, type CheckStatus, STATUS_BADGE } from './types.js'

/**
 * 체크 결과 렌더 (ADR-0017).
 *
 * **테이블을 둘로 나눈다.** 실패한 것은 눈에 띄게, 통과한 것은 접어서.
 * 하나로 합치면 통과 10개 사이에 실패 1개가 묻힌다.
 *
 * 테이블에는 **프리뷰만** 넣고 전체 설명은 per-check `Full details` 에 붙인다.
 * 표 안에 긴 글을 넣으면 행 높이가 제각각이 되어 스캔이 불가능해진다.
 */

/** 표 칸에 넣을 길이. 넘으면 `Full details` 로 간다 */
export const PREVIEW_LIMIT = 120

export function preview(text: string, limit = PREVIEW_LIMIT): string {
  // 표 안에서 줄바꿈은 셀을 깨뜨린다.
  const flat = text.replace(/\s*\n\s*/g, ' ').trim()
  if (flat.length <= limit) return flat
  return `${flat.slice(0, limit - 1).trimEnd()}…`
}

/** 표의 `|` 를 이스케이프한다. 안 하면 열이 밀린다 */
function cell(text: string): string {
  return text.replace(/\|/g, '\\|')
}

/**
 * 실패로 **보이는** 결과인가.
 *
 * `inconclusive` 를 실패 테이블에 둔다 — 막지는 않지만 **판정이 나지 않았다는
 * 것을 사용자가 알아야 한다.** 통과 테이블에 접어 넣으면 검사했고 괜찮았던
 * 것으로 읽힌다.
 */
export function needsAttention(status: CheckStatus): boolean {
  return status !== 'passed'
}

export type RenderOptions = {
  /** `Ignore failed checks` 체크박스를 그린다 */
  showIgnoreBox?: boolean
  /** 이미 무시된 상태 */
  ignoreChecked?: boolean
  /**
   * 요청된 리뷰어만 오버라이드할 수 있나.
   * 켜져 있으면 누가 쓸 수 있는지 함께 알린다 (`override_requested_reviewers_only`).
   */
  requestedReviewersOnly?: boolean
}

export function renderChecks(results: readonly CheckResult[], opts: RenderOptions = {}): string {
  if (results.length === 0) return ''

  const failed = results.filter((r) => needsAttention(r.status))
  const passed = results.filter((r) => !needsAttention(r.status))
  const out: string[] = []

  if (failed.length > 0) {
    out.push(`### Pre-merge checks — 확인 필요 ${failed.length}건`, '', table(failed), '')
    if (opts.showIgnoreBox === true) {
      const box = opts.ignoreChecked === true ? 'x' : ' '
      out.push(
        `- [${box}] **Ignore failed checks** — 이 PR 에만 적용한다`,
        ...(opts.requestedReviewersOnly === true
          ? ['  (요청된 리뷰어만 쓸 수 있다. 작성자는 제외된다)']
          : []),
        '',
      )
    }
  }

  if (passed.length > 0) {
    out.push(
      '<details>',
      `<summary>통과한 체크 ${passed.length}건</summary>`,
      '',
      table(passed),
      '',
      '</details>',
      '',
    )
  }

  // 전체 설명은 표 밖에 둔다 — 표 안에 넣으면 스캔이 불가능해진다.
  const details = results.filter((r) => hasMore(r))
  if (details.length > 0) {
    out.push('<details>', '<summary>Full details</summary>', '')
    for (const r of details) {
      out.push(`#### ${r.name}${r.ignored === true ? ' `[IGNORED]`' : ''}`, '')
      out.push(r.explanation, '')
      if (r.resolution !== undefined && r.resolution !== '') {
        out.push(`**Resolution**: ${r.resolution}`, '')
      }
    }
    out.push('</details>', '')
  }

  return out.join('\n').trimEnd()
}

function table(rows: readonly CheckResult[]): string {
  const lines = ['| Objective | Status | Explanation | Resolution |', '|---|---|---|---|']
  for (const r of rows) {
    // **무시해도 결과를 지우지 않는다.** 태그만 붙인다 — 지우면 왜 언블록
    // 됐는지 나중에 알 수 없다.
    const status = `${STATUS_BADGE[r.status]}${r.ignored === true ? ' `[IGNORED]`' : ''}`
    lines.push(
      `| ${cell(r.objective)} | ${status} | ${cell(preview(r.explanation))} | ${cell(
        preview(r.resolution ?? '—'),
      )} |`,
    )
  }
  return lines.join('\n')
}

/** 표 프리뷰에 다 담기지 않아 `Full details` 가 필요한가 */
export function hasMore(r: CheckResult): boolean {
  if (preview(r.explanation) !== r.explanation.replace(/\s*\n\s*/g, ' ').trim()) return true
  if (r.explanation.includes('\n')) return true
  const res = r.resolution
  if (res !== undefined && res !== '' && preview(res) !== res) return true
  return false
}

/**
 * 체크 결과가 머지를 막나.
 *
 * **무시된 것은 세지 않는다.** 그것이 `Ignore failed checks` 의 존재 이유다.
 */
export function blockingChecks(results: readonly CheckResult[]): CheckResult[] {
  return results.filter((r) => blocksMerge(r.status) && r.ignored !== true)
}

/** 한 줄 요약. 상태 체크 설명에 쓴다 */
export function summarize(results: readonly CheckResult[]): string {
  if (results.length === 0) return '체크 없음'
  const counts = new Map<CheckStatus, number>()
  for (const r of results) counts.set(r.status, (counts.get(r.status) ?? 0) + 1)
  const order: CheckStatus[] = ['error', 'warning', 'inconclusive', 'passed']
  return order
    .filter((s) => (counts.get(s) ?? 0) > 0)
    .map((s) => `${STATUS_BADGE[s]} ${counts.get(s)}`)
    .join(' · ')
}
