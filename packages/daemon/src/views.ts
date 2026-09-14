import { type FindingRowLike, rowToFinding, type ViewableFinding } from '@veriqo/core'

/**
 * DB 행 → 대시보드가 읽는 finding.
 *
 * `resolved`·`outdated` 는 스냅샷 비교(P16)가 채운다. **지금은 추측하지 않는다** —
 * 없는 정보를 기본값으로 채우면 UI 가 거짓을 말한다.
 */
export function rowToFindingView(row: FindingRowLike): ViewableFinding {
  return rowToFinding(row)
}
