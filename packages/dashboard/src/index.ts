/**
 * @veriqo/dashboard — Change Stack UI (React + Vite)
 *
 * **런타임 엔트리가 아니다.** 화면은 `main.tsx` 가 띄우고, 데몬은 `dist/` 를
 * 정적으로 서브한다 (`./static` 익스포트). 이 파일은 순수 판단 계층을 노출해
 * 테스트와 타입 검사가 브라우저 없이 돌게 한다.
 */

export {
  ApiError,
  Client,
  type FilterQuery,
  filterQuery,
  reviewDetailPath,
  reviewListPath,
} from './api'
export { type Banner, type BannerTone, emptyMessage, statusBanner } from './banner'
export {
  BAND_TONE,
  CONFIDENCE_NOTE,
  effortText,
  formatCost,
  formatDuration,
  formatRelative,
  percent,
  SEVERITY_LABEL,
  SEVERITY_TONE,
  STATUS_TONE,
  shortenPath,
} from './format'
export { parseHash, type Route, sameRoute, toHash } from './route'
export {
  type FlatEntry,
  flatten,
  KEY_HINTS,
  type KeyAction,
  keyAction,
  move,
  totalCount,
} from './select'
export { formatProgress } from './useEvents'
export {
  CATEGORY_LABEL,
  CATEGORY_TONE,
  producedFindings,
  RUN_STATUS_LABEL,
  SECTION_HINT,
  SECTION_LABEL,
  SEVERITY_ORDER,
  TRIAGE_ORDER,
  TYPE_LABEL,
} from './vocab'

export const PACKAGE_NAME = '@veriqo/dashboard' as const
