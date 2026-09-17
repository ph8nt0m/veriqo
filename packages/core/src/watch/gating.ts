import type { CodeRabbitConfig } from '@veriqo/config'
import { isBotAuthor } from '../review/gate.js'

/**
 * 트리거 게이팅 (ADR-0003).
 *
 * **리뷰하지 않을 이유를 먼저 본다.** 자동 리뷰가 켜져 있으면 사용자가 열지도
 * 않은 PR 에 코멘트가 달린다 — 게이팅이 노이즈 억제의 0계층이다.
 *
 * 판정은 항상 **이유를 남긴다.** "왜 이 PR 은 리뷰되지 않았나"에 답할 수 없으면
 * 사용자는 도구가 고장 났다고 생각한다.
 */

export type PrSnapshot = {
  number: number
  headSha: string
  baseRef: string
  /** PR 을 연 사람 */
  authorLogin: string
  draft: boolean
  labels: string[]
  /** ISO 문자열. 푸시 클러스터 감지에 쓴다 */
  updatedAt?: string
}

export type GatingConfig = {
  /** 이 라벨이 하나라도 있으면 리뷰하지 않는다 */
  ignoreLabels?: readonly string[]
  /** 지정하면 이 라벨이 있는 PR만 리뷰한다 */
  onlyLabels?: readonly string[]
  /** 이 base 브랜치만 리뷰한다. 비면 전부 */
  baseBranches?: readonly string[]
  /** draft PR 도 리뷰한다. 기본 false */
  includeDraft?: boolean
  /** 봇이 연 PR 도 리뷰한다. 기본 false */
  includeBots?: boolean
  /** 이 작성자만 리뷰한다. 1인 사용에서 남의 PR 을 건드리지 않으려고 쓴다 */
  onlyAuthors?: readonly string[]
}

/** CodeRabbit 설정에서 게이팅을 읽는다 */
export function gatingFrom(config: CodeRabbitConfig): GatingConfig {
  const r = config.reviews ?? {}
  const auto = (r.auto_review ?? {}) as {
    ignore_title_keywords?: string[]
    labels?: string[]
    drafts?: boolean
    base_branches?: string[]
  }
  const out: GatingConfig = {}
  if (Array.isArray(auto.labels) && auto.labels.length > 0) out.onlyLabels = auto.labels
  if (Array.isArray(auto.base_branches) && auto.base_branches.length > 0) {
    out.baseBranches = auto.base_branches
  }
  if (auto.drafts === true) out.includeDraft = true
  return out
}

export type GateDecision =
  | { review: true }
  | {
      review: false
      reason: string
      /**
       * 이 PR 을 **영영 리뷰하지 않는다**.
       *
       * `false` 면 조건이 바뀌면 리뷰된다 (draft → ready 처럼).
       *
       * 상태 체크를 필수로 걸어 두면 이 구별이 곧 **PR 이 풀리느냐**가 된다.
       * 영영 안 볼 PR 에 아무것도 보고하지 않으면 GitHub 은 무한정 기다리고,
       * 아무도 그것을 풀 수 없다 — 리뷰가 올 리가 없으니까. 실제로 그렇게
       * 됐다: 게이트를 켜자 dependabot PR 이 영구 교착에 빠졌다.
       */
      permanent: boolean
    }

/** base 브랜치 패턴 매칭. 정규식 문자열도 허용한다 (CodeRabbit 이 그렇게 쓴다) */
function matchesBase(baseRef: string, patterns: readonly string[]): boolean {
  return patterns.some((p) => {
    if (p === baseRef) return true
    try {
      return new RegExp(`^${p}$`).test(baseRef)
    } catch {
      // 잘못된 정규식은 문자열 비교로만 본다 — 던지면 리뷰가 멈춘다
      return false
    }
  })
}

/**
 * 이 PR 을 자동 리뷰할지.
 *
 * 순서는 **싼 것부터 · 사용자 의도가 명확한 것부터**다. draft 를 먼저 보는 이유:
 * draft 는 "아직 보지 마라"는 명시적 신호이고, 라벨보다 강하다.
 */
export function shouldReview(pr: PrSnapshot, config: GatingConfig = {}): GateDecision {
  // **draft 는 일시적이다.** `ready_for_review` 가 오면 그때 본다. 그때까지는
  // 머지할 수도 없으므로 무한 대기가 사람을 막지 않는다.
  if (pr.draft && config.includeDraft !== true) {
    return { review: false, reason: 'draft PR (--include-draft 로 켤 수 있다)', permanent: false }
  }
  if (isBotAuthor(pr.authorLogin) && config.includeBots !== true) {
    return { review: false, reason: `봇이 연 PR (${pr.authorLogin})`, permanent: true }
  }
  if (config.onlyAuthors !== undefined && config.onlyAuthors.length > 0) {
    if (!config.onlyAuthors.includes(pr.authorLogin)) {
      return {
        review: false,
        reason: `작성자 ${pr.authorLogin} 가 대상 목록에 없다`,
        permanent: true,
      }
    }
  }
  // 라벨과 base 는 사람이 바꿀 수 있지만, **바꾸라고 요구할 근거가 없다.**
  // 설정이 "보지 않는다"고 정한 PR 이므로 우리 쪽에서 통과를 보고한다.
  if (config.ignoreLabels !== undefined) {
    const hit = pr.labels.find((l) => config.ignoreLabels?.includes(l))
    if (hit !== undefined) {
      return { review: false, reason: `제외 라벨 \`${hit}\``, permanent: true }
    }
  }
  if (config.onlyLabels !== undefined && config.onlyLabels.length > 0) {
    const hit = pr.labels.find((l) => config.onlyLabels?.includes(l))
    if (hit === undefined) {
      return {
        review: false,
        reason: `필요 라벨(${config.onlyLabels.join(', ')})이 없다`,
        permanent: true,
      }
    }
  }
  if (config.baseBranches !== undefined && config.baseBranches.length > 0) {
    if (!matchesBase(pr.baseRef, config.baseBranches)) {
      return {
        review: false,
        reason: `base ${pr.baseRef} 가 대상 브랜치가 아니다`,
        permanent: true,
      }
    }
  }
  return { review: true }
}

/**
 * 푸시 클러스터 감지 (ADR-0003).
 *
 * **5분 이내 3회 이상** 푸시면 사용자가 연속으로 밀어넣고 있는 중이다. 매번
 * 리뷰하면 쿼터를 태우고 코멘트가 쌓인다 — 알리고 잠시 기다리는 편이 낫다.
 */
export const CLUSTER_WINDOW_MS = 5 * 60 * 1000
export const CLUSTER_THRESHOLD = 3

export function detectPushCluster(
  timestamps: readonly number[],
  now = Date.now(),
): { clustered: boolean; recentCount: number } {
  const recent = timestamps.filter((t) => now - t <= CLUSTER_WINDOW_MS)
  return { clustered: recent.length >= CLUSTER_THRESHOLD, recentCount: recent.length }
}

/**
 * 실행 중 리뷰가 superseded 되었는지 (ADR-0003).
 *
 * CodeRabbit 문서: "리뷰 실행 중 새 푸시가 랜딩하면 그 리뷰는 superseded 되고
 * 결과가 PR 에 도달하지 않는다." 대부분 프로젝트에서 리뷰는 5분 이상 걸린다.
 *
 * **조용히 버리지 않는다.** 취소하고 새 head 로 재시작하되 그 사실을 남긴다.
 */
export function isSuperseded(runningHead: string, currentHead: string): boolean {
  return runningHead !== currentHead
}
