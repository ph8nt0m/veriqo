import type { CodeRabbitConfig } from '@veriqo/config'
import type { PostMergeAction } from './post-merge.js'
import { type CheckMode, type CustomCheck, modeOf, type PreMergeConfig } from './types.js'

/**
 * 공식 `.coderabbit.yaml` 스키마에서 체크 설정을 읽는다 (ADR-0006).
 *
 * **스키마 값을 손으로 전사하지 않는다.** 설정 타입은 공식 JSON Schema 에서
 * 생성되고, 여기서는 그것을 우리 모양으로 **옮기기만** 한다. 기본값도 스키마가
 * 갖고 있으므로 여기서 다시 정하지 않는다.
 *
 * `post_merge_actions` 가 튜플 유니온(`[] | [A] | [A,B] | …`)인 이유는 스키마가
 * 최대 5개를 타입으로 강제하기 때문이다. 배열로 평탄화해 다룬다.
 */

type Reviews = NonNullable<CodeRabbitConfig['reviews']>
type RawPreMerge = NonNullable<Reviews['pre_merge_checks']>

/** 설정에서 pre-merge 체크를 읽는다 */
export function preMergeFrom(config: CodeRabbitConfig): PreMergeConfig {
  const raw = (config.reviews?.pre_merge_checks ?? {}) as RawPreMerge
  const out: PreMergeConfig = {}

  if (raw.docstrings !== undefined) {
    out.docstrings = {
      ...(raw.docstrings.mode !== undefined ? { mode: raw.docstrings.mode } : {}),
      ...(raw.docstrings.threshold !== undefined ? { threshold: raw.docstrings.threshold } : {}),
    }
  }
  if (raw.title !== undefined) {
    out.title = {
      ...(raw.title.mode !== undefined ? { mode: raw.title.mode } : {}),
      ...(raw.title.requirements !== undefined ? { requirements: raw.title.requirements } : {}),
    }
  }
  if (raw.description !== undefined) {
    out.description = {
      ...(raw.description.mode !== undefined ? { mode: raw.description.mode } : {}),
    }
  }
  if (raw.issue_assessment !== undefined) {
    out.issue_assessment = {
      ...(raw.issue_assessment.mode !== undefined ? { mode: raw.issue_assessment.mode } : {}),
    }
  }

  const custom = toCustomChecks(raw.custom_checks)
  if (custom.length > 0) out.custom_checks = custom
  return out
}

/**
 * 이 설정의 체크가 머지를 막을 수 있나 — `error` 모드가 하나라도 있으면 그렇다.
 *
 * 체크를 돌리지 않고 통과를 먼저 보고할 때 쓴다. 막을 수 있는 체크가 있으면 그
 * 판정이 나오기 전에는 통과라고 말할 수 없다.
 */
export function canBlockMerge(config: PreMergeConfig): boolean {
  const checks = [
    config.docstrings,
    config.title,
    config.description,
    config.issue_assessment,
    ...(config.custom_checks ?? []),
  ]
  return checks.some((c) => c !== undefined && modeOf(c) === 'error')
}

/**
 * 커스텀 체크를 옮긴다.
 *
 * 스키마에서 `name`·`instructions` 가 **선택**이므로 빠진 항목이 올 수 있다.
 * **조용히 버리지 않고** 빈 문자열로 옮겨 `validateCustomChecks` 가 잡게 한다 —
 * 여기서 버리면 사용자는 자기 체크가 왜 안 도는지 알 수 없다.
 */
function toCustomChecks(raw: RawPreMerge['custom_checks']): CustomCheck[] {
  if (!Array.isArray(raw)) return []
  return raw.map((c) => ({
    name: c?.name ?? '',
    instructions: c?.instructions ?? '',
    ...(c?.mode !== undefined ? { mode: c.mode as CheckMode } : {}),
  }))
}

/**
 * 설정에서 post-merge 액션을 읽는다.
 *
 * **`enabled: false` 인 것은 뺀다.** 목록에 남겨 두고 나중에 거르면 "5개 한도"
 * 검증이 꺼진 것까지 세게 된다.
 */
export function postMergeFrom(config: CodeRabbitConfig): PostMergeAction[] {
  const raw = config.reviews?.post_merge_actions
  if (!Array.isArray(raw)) return []
  return (raw as Array<{ enabled?: boolean; name?: string; prompt?: string }>)
    .filter((a) => a?.enabled !== false)
    .map((a) => ({
      name: a?.name ?? '',
      prompt: a?.prompt ?? '',
      ...(a?.enabled !== undefined ? { enabled: a.enabled } : {}),
    }))
}

/** `override_requested_reviewers_only`. 기본 false */
export function requestedReviewersOnly(config: CodeRabbitConfig): boolean {
  const raw = (config.reviews?.pre_merge_checks ?? {}) as RawPreMerge
  return raw.override_requested_reviewers_only === true
}

/** `reviews.request_changes_workflow`. 기본 false */
export function requestChangesEnabled(config: CodeRabbitConfig): boolean {
  return config.reviews?.request_changes_workflow === true
}
