import type { Category, FindingType, Severity, TriageSection, ViewStatus } from './types'

/**
 * 닫힌 어휘의 **브라우저 사본**.
 *
 * `@veriqo/core` 에서 값을 임포트하면 `node:crypto`·`better-sqlite3` 가 딸려와
 * 브라우저 번들이 깨진다. 그래서 타입은 빌려 오고 **값은 여기 복제한다**.
 *
 * 정본은 core 다. `vocab.test.ts` 가 두 쪽이 벌어지는 순간 실패한다 — 사본을
 * 두면서 드리프트를 막는 유일한 방법이고, 이 테스트가 없으면 severity 하나가
 * 조용히 빠져 화면에서 사라진다.
 */

export const SEVERITY_ORDER: readonly Severity[] = [
  'critical',
  'major',
  'minor',
  'trivial',
  'info',
  'none',
]

/** 화면에 보이는 상태 = 결과 5상태 + 진행 중 */
export const RUN_STATUS_LABEL: Record<ViewStatus, string> = {
  success: '완료',
  skipped: '건너뜀',
  error: '오류',
  rate_limited: '한도 초과',
  cancelled: '취소',
  running: '진행 중',
}

/**
 * **`success` 만 findings 를 생산한다** (ADR-0020).
 * 나머지 다섯은 "아무것도 말해주지 않았다"는 뜻이다.
 */
export function producedFindings(status: ViewStatus): boolean {
  return status === 'success'
}

/** triage 순서. **severity 순서가 아니다** */
export const TRIAGE_ORDER: readonly TriageSection[] = [
  'blockers',
  'highPriority',
  'pending',
  'advisory',
]

export const SECTION_LABEL: Record<TriageSection, string> = {
  blockers: 'Blockers',
  highPriority: 'High priority',
  pending: 'Pending',
  advisory: 'Advisory',
}

export const SECTION_HINT: Record<TriageSection, string> = {
  blockers: '안전한 머지를 막는다 — 지금 치울 것',
  highPriority: '곧 봐야 한다',
  pending: '작업이 아니라 확인 대상 — 실행 경로가 확정되지 않았다',
  advisory: '선택적. 남겨두고도 ship 가능',
}

/**
 * category 6개의 **텍스트 라벨**. core 의 배지는 이모지를 쓰지만 화면에서는
 * 색과 글자로 구분한다 — 이모지를 아이콘으로 쓰면 폰트에 따라 정렬이 깨진다.
 */
export const CATEGORY_LABEL: Record<Category, string> = {
  'functional correctness': '기능 정확성',
  'security and privacy': '보안·프라이버시',
  'data integrity and integration': '데이터 정합성',
  'performance and scalability': '성능·확장성',
  'stability and availability': '안정성·가용성',
  'maintainability and code quality': '유지보수성',
}

/** category → 색 토큰. 보안만 따로 눈에 띄어야 한다 */
export const CATEGORY_TONE: Record<Category, string> = {
  'security and privacy': 'cat-security',
  'stability and availability': 'cat-stability',
  'data integrity and integration': 'cat-data',
  'functional correctness': 'cat-correctness',
  'performance and scalability': 'cat-perf',
  'maintainability and code quality': 'cat-maint',
}

/** 지적의 종류 3개 */
export const TYPE_LABEL: Record<FindingType, string> = {
  Nitpick: 'Nitpick',
  'Potential issue': 'Potential issue',
  'Refactor suggestion': 'Refactor suggestion',
}
