import type {
  Category,
  ChangeKind,
  Effort,
  Finding,
  FindingType,
  Hunk,
  MergeReadiness,
  ReadinessBand,
  ReadinessConfidence,
  ReadinessDriver,
  RichKind,
  Severity,
  Triaged,
  TriageSection,
  ViewableFinding,
  ViewStatus,
} from '@veriqo/core'

/**
 * 데몬 API 의 응답 모양.
 *
 * `@veriqo/core` 의 타입을 **다시 정의하지 않고 그대로 쓴다.** 대시보드가 자기
 * 어휘를 만들면 severity·verdict 같은 닫힌 집합이 둘로 갈라지고, 한쪽만 고쳐지는
 * 순간 화면이 조용히 거짓말을 한다.
 */

export type {
  Category,
  ChangeKind,
  Effort,
  Finding,
  FindingType,
  Hunk,
  MergeReadiness,
  ReadinessBand,
  ReadinessConfidence,
  ReadinessDriver,
  RichKind,
  Severity,
  Triaged,
  TriageSection,
  ViewableFinding,
  ViewStatus,
}

export type Session = {
  token: string
  /**
   * 디스크의 빌드가 이 데몬 프로세스보다 새롭다.
   *
   * **옛 빌드로 떠 있는 데몬은 조용히 옛 화면을 준다.** 코드를 고쳐도 새
   * 화면이 안 보이는데 이유를 알 수 없다. 모르는 데몬(옛 버전)은 이 필드를
   * 주지 않으므로 `undefined` 를 "낡았다"로 읽으면 안 된다.
   */
  buildStale?: boolean
  version: string
  pid: number
  port: number
  /** UI 가 번들로 서브되고 있나. false 면 개발 서버에서 보고 있다 */
  bundled: boolean
}

export type RepoEntry = {
  repoId: string
  /** 로컬 워킹 트리 경로. 없으면 DB 에 리뷰만 있고 리포 등록이 없다 */
  path?: string
  /**
   * 그 경로가 아직 있나. 경로를 모르면 없다.
   *
   * `false` 면 리뷰를 돌릴 수 없다 — 지운 클론이 목록에 남아 있는 경우다.
   */
  pathExists?: boolean
  trusted: boolean
  reviews: number
  lastStartedAt: number
  lastStatus: ViewStatus
}

export type ReviewListItem = {
  id: number
  reviewKey: string
  patchId: string
  status: ViewStatus
  trigger: string
  startedAt: number
  finishedAt?: number
  costUsd: number
  durationMs?: number
  statusDetail?: string
  /** 무시되지 않은 finding 수 */
  findings: number
  /** severity 별 개수. 0 인 버킷은 없다 */
  bySeverity: Partial<Record<Severity, number>>
}

export type SeverityBucket = { severity: Severity; count: number }

/** 감시 중인 조직. 대시보드의 설정 화면이 읽고 쓴다 */
export type OrgEntry = {
  org: string
  enabled: boolean
  intervalSeconds: number
  maxPerCycle: number
  commands: boolean
  /**
   * 이 심각도 이상이면 상태 체크를 `failure` 로 내 **머지를 막는다**.
   *
   * 없으면 막지 않는다 — finding 이 있어도 `neutral` 이고, GitHub commit
   * status 에 `neutral` 이 없어 `success` 로 나간다.
   */
  failOn?: 'critical' | 'major' | 'minor'
  /** 마지막 폴링 시각 (epoch 초). 아직 안 돌았으면 없다 */
  lastPolledAt?: number
  /** 마지막 폴링이 실패했으면 이유. 성공하면 사라진다 */
  lastError?: string
}

export type OrgsResponse = {
  orgs: OrgEntry[]
  /** 감시 루프가 살아 있나. false 면 저장은 되지만 돌지 않는다 */
  watching: boolean
  /** 지금 폴링 중인 조직 */
  running: string[]
}

/** 설정 라이브 Preview (ADR-0020) */
export type PreviewRow = {
  label: string
  value: string
  effect?: string
  warn?: boolean
}

export type ConfigResponse = {
  yaml: string
  preview: {
    rows: PreviewRow[]
    excluded: Array<{ path: string; rule: string }>
    instructions: Array<{ path: string; files: number }>
    /** 계산할 수 없는 것. **모른다고 말한다** */
    unknown: string[]
  }
  /** 실제로 읽힌 설정 파일. 비어 있으면 전부 기본값이다 */
  files: string[]
}

/** Change Stack (ADR-0020). **레이어 > 파일 > range** */
export const PRIMARY_VIEWS = ['overview', 'layer', 'blast-radius', 'architecture'] as const
export type PrimaryView = (typeof PRIMARY_VIEWS)[number]

export type StackRange = {
  start: number
  end: number
  summary: string
  complexity: 'low' | 'medium' | 'high'
}

export type StackFile = { path: string; ranges: StackRange[] }

export type StackLayer = {
  number: number
  title: string
  rationale: string
  files: StackFile[]
  dependsOn: number[]
  diagram?: { kind: string; mermaid: string }
}

export type LayerSummary = {
  number: number
  title: string
  files: number
  ranges: number
  findings: number
  /** 없으면 finding 이 없다. **`none` 과 다르다** */
  topSeverity?: Severity
  dependsOn: number[]
}

export type StackResponse = {
  stack: { snapshotId: string; origin: string; layers: StackLayer[]; notes: string[] }
  origin: 'generated' | 'repaired' | 'synthetic' | 'deferred'
  originLabel: string
  notes: string[]
  overview: {
    layers: LayerSummary[]
    totalFiles: number
    totalFindings: number
    /** 어느 레이어에도 못 붙은 finding. **숨기지 않는다** */
    unanchored: number
    complete: boolean
    notes: string[]
  }
  blastRadius: {
    nodes: Array<{ path: string; layers: number[]; findings: number; ranges: number }>
    crossLayer: string[]
  }
  architecture: {
    layers: Array<{ number: number; title: string; diagram?: { kind: string; mermaid: string } }>
    edges: Array<{ from: number; to: number }>
    withDiagram: number
    cycles: number[][]
  }
  anchored: Array<{
    findingId: string
    layer: number
    path: string
    range?: { start: number; end: number }
  }>
}

export type SnapshotEntry = {
  snapshotId: string
  origin: 'generated' | 'repaired' | 'synthetic' | 'deferred'
  layers: number
  createdAt: number
  reviewId?: number
}

/** learning 한 건 (ADR-0008) */
export type LearningEntry = {
  id: number
  repoId: string
  text: string
  scope: 'auto' | 'local' | 'global'
  status: 'pending' | 'approved' | 'rejected'
  source: 'chat' | 'file' | 'csv' | 'auto'
  prScoped: boolean
  usageCount: number
  createdAt: number
  updatedAt: number
  createdBy?: string
  filePattern?: string
  sourcePrNumber?: number
  /** 한 번도 안 썼으면 없다. **0 이 아니다** */
  lastUsedAt?: number
  approvedAt?: number
}

/** KPI 카드 4개. **필터와 무관하게 리포 전체를 센다** */
export type LearningStats = {
  total: number
  active: number
  neverUsed: number
  createdThisWeek: number
}

export type LearningsResponse = {
  learnings: LearningEntry[]
  stats: LearningStats
  sourcePrs: number[]
}

export type LearningFilter = {
  status?: 'pending' | 'approved' | 'rejected'
  createdBy?: string
  filePattern?: string
}

export type ReviewDetail = {
  id: number
  /** GitHub PR 링크. **만들 수 있을 때만 온다** — 로컬 리뷰에는 없다 */
  prUrl?: string
  status: ViewStatus
  reviewKey: string
  patchId: string
  repoId: string
  trigger: string
  startedAt: number
  finishedAt?: number
  durationMs?: number
  costUsd: number
  statusDetail?: string
  /** 실제로 돌아간 정적분석 도구 수. null 이면 기록되지 않은 옛 리뷰다 */
  toolsRan?: number
  /** 게이트가 보류한 수 */
  heldCount?: number
  buckets: SeverityBucket[]
  triage: Triaged
  /**
   * 게이트가 보류한 것.
   *
   * `heldCount` 와 따로 두는 이유: 옛 리뷰는 보류를 저장하지 않았으므로
   * 개수는 있는데 목록이 빈 경우가 있다. 목록이 비었다고 `heldCount` 를
   * 0 으로 고쳐 쓰면 "기록되지 않았다"가 "없었다"로 둔갑한다.
   */
  held?: HeldFindingView[]
  readiness: MergeReadiness
  /** 필터 전 전체 */
  total: number
  /** 필터 후 보이는 수 */
  visible: number
}

/** 보류된 finding — 게시된 것과 같은 모양에 사유가 붙는다 */
export type HeldFindingView = ViewableFinding & { heldReason: string }

/** 진행 상황 SSE 페이로드. 종류가 많으므로 좁히지 않고 최소만 읽는다 */
export type ProgressLine = { kind?: string; message?: string; [k: string]: unknown }

/**
 * 리뷰가 본 변경 (`/api/reviews/:id/diff`).
 *
 * diff 는 저장되지 않고 `base_sha`+`head_sha` 로 다시 뜬다. 그래서 **못 주는
 * 경우가 여러 가지**이고 이유가 각각 다르다 — 빈 화면을 "변경 없음"으로 읽게
 * 두면 안 된다.
 */
export type ReviewDiff =
  | { available: false; reason: string }
  | {
      available: true
      /**
       * 다시 뜬 변경이 리뷰된 것과 같은가.
       *
       * `false` 면 보여는 주되 **리뷰 결과인 척하지 않는다.** 워킹 트리가
       * 바뀌었거나 설정이 바뀐 경우다.
       */
      verified: boolean
      reason?: string
      baseSha: string
      headSha?: string | null
      files: DiffFile[]
    }

export type DiffFile = {
  path: string
  kind: ChangeKind
  binary: boolean
  /** 공백만 바뀐 파일. 기본으로 접는다 */
  whitespaceOnly: boolean
  rich: RichKind
  hunks: Hunk[]
}

/**
 * Code Peek 결과 (`/api/repos/:id/peek`).
 *
 * **`approximate` 는 늘 true 다.** `git grep` 문자열 매칭이라 같은 이름의 다른
 * 심볼이 섞인다 — "정의로 이동"이 아니라 "이 이름이 선언된 곳 후보"다.
 */
export type PeekResult = {
  hits: Array<{ path: string; line: number; text: string }>
  approximate: boolean
  note: string
}
