import type { CodeRabbitConfig, PathInstruction } from '@veriqo/config'
import { filterPaths, instructionsFor } from '@veriqo/config'
import type { Db, NewFinding, TriggerKind } from '@veriqo/store'
import {
  activeFindings,
  cancelStaleRunning,
  clearDimensionResults,
  deleteReview,
  findByKey,
  findReusable,
  finishReview,
  loadDimensionResult,
  saveDimensionResult,
  saveFindings,
  saveRejected,
  startReview,
} from '@veriqo/store'
import { patchId, reviewKey, stableHash } from '../diff/normalize.js'
import type { FileDiff } from '../diff/parse.js'
import { baseOf, collectDiffWithScope, type ScopeFlags } from '../diff/scope.js'
import {
  type Category,
  type Exploitability,
  type Finding,
  type FindingType,
  type Reachability,
  type Severity,
  severityRank,
} from '../finding.js'
import { git, headSha } from '../git/run.js'
import {
  type AssembledPrompt,
  assembleCombinedPrompt,
  assemblePrompt,
  auditPrefix,
  type ContextPack,
  DIMENSIONS,
  type Dimension,
  type RuleEntry,
} from '../prompt/assemble.js'
import {
  formatMaskHits,
  knownSecretValues,
  maskAll,
  maskDeep,
  maskFileDiffs,
} from '../prompt/mask.js'
import { isShuttingDown } from '../provider/children.js'
import { REVIEW_TOOL_POLICY, runClaude } from '../provider/claude.js'
import { runDevin } from '../provider/devin.js'
import { didNoWork, isRateLimitBlocking, type ProviderEvent } from '../provider/events.js'
import { runOpenRouter } from '../provider/openrouter.js'
import type { WalkthroughData } from '../scm/walkthrough.js'
import { trackReview } from './active.js'
import { runStaticAnalysis } from './analyze.js'
import { readFullFiles } from './full-files.js'
import {
  applyGate,
  type GateConfig,
  type HeldFinding,
  mergeAcrossDimensions,
  skipReason,
} from './gate.js'
import { planIncremental } from './incremental.js'
import { languageInstruction } from './language.js'
import { renderLinkInfo, resolveLinkedRepos } from './linked.js'
import { changedSymbols, renderUsages, scanUsages, type UsageScan } from './linked-usage.js'
import { Semaphore } from './pool.js'
import { queuePriority, sizePenaltyMs, withQueuePriority } from './priority.js'
import { parseReviewOutput, REVIEW_OUTPUT_SCHEMA, toFinding } from './schema.js'
import {
  assembleSummaryPrompt,
  parseSummaryOutput,
  SUMMARY_OUTPUT_SCHEMA,
  walkthroughAddendum,
} from './summarize.js'
import {
  applyVerdict,
  assembleVerifyPrompt,
  parseVerifyOutput,
  VERIFY_OUTPUT_SCHEMA,
  type VerifyResult,
} from './verify.js'

/** 엔진 동작이 바뀌면 올린다. reviewKey 에 들어가 캐시를 무효화한다 (ADR-0003) */
export const ENGINE_VERSION = 'p7'

/**
 * 한 리뷰 안에서 동시에 띄우는 모델 세션 수. 차원·검증·워크스루가 이 자리를 나눠 쓴다.
 *
 * **차원 수(6)와 같게 둔다.** 4 였을 때 6개 차원이 두 번에 나눠 돌았고, SWE-2 는
 * 차원 하나가 6~13분이라 리뷰 하나가 33분 걸렸다 (2026-09-18, 사용자 결정으로 6).
 * 데몬은 리포를 동시에 여러 개 돌리므로 머신 전체로는 이것의 배수가 뜬다.
 */
export const DEFAULT_CONCURRENCY = 6

/**
 * 이 시간보다 오래 `running` 인 행은 죽은 프로세스가 남긴 것으로 본다.
 * 큰 diff 의 6차원 리뷰가 수 분대이므로 넉넉히 잡는다 (ADR-0014).
 */
/*
 * Devin 은 한 호출이 최대 40분이고 차원과 검증 두 단계라 한 리뷰가 60분을
 * 넘을 수 있다. 60분이면 **살아 있는 리뷰**를 낡았다고 보고 취소하거나 중복
 * 실행을 허용한다. 프로세스가 죽어 남은 행은 데몬 시작·종료 때 따로 치운다.
 */
export const STALE_RUNNING_SECONDS = 2 * 60 * 60

/**
 * 리뷰 기본 모델·effort (ADR-0014).
 *
 * **명시하지 않으면 `claude` CLI 기본값으로 돌아간다** — ADR 은 "모든 리뷰는
 * Opus + xhigh" 라고 정했는데 그것을 보장하는 코드가 없었다. 기본값을 코드에
 * 박아 두지 않으면 문서만 그렇다고 말하는 상태가 된다.
 */
export const REVIEW_MODEL = 'claude-opus-5'
export const REVIEW_EFFORT = 'xhigh' as const

type ResultEvent = Extract<ProviderEvent, { type: 'result' }>

export type ReviewRequest = {
  /** 리뷰 대상 리포 루트 */
  cwd: string
  /** 안정적 리포 식별자. 예: `github.com/acme/app` */
  repoId: string
  scope?: ScopeFlags
  config: CodeRabbitConfig
  dimensions?: readonly Dimension[]
  /** 프롬프트만 만들고 claude 를 호출하지 않는다 */
  dryRun?: boolean
  model?: string
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  /** 캐시를 무시하고 다시 리뷰한다 */
  force?: boolean
  /** 진행 상황. CLI 가 렌더링한다 */
  /**
   * 이 커밋 이후만 리뷰한다 (증분).
   *
   * 직전 성공 리뷰의 head 를 넣는다. 조상이 아니거나(force-push) 바뀐 파일이
   * 없으면 **조용히 전체 리뷰로 돌아간다** — 덜 보는 쪽으로 틀리면 결함을
   * 놓치고, 더 보는 쪽으로 틀리면 돈만 더 든다.
   */
  incrementalFrom?: string
  /**
   * 직전 성공 리뷰가 비교한 base 커밋 (`reviews.base_sha`).
   *
   * 있으면 force-push·rebase 뒤에도 **PR 이 그 파일에 한 일이 그대로인 파일**을
   * 가려내 증분으로 본다. 없으면 예전처럼 전체를 본다.
   */
  incrementalBase?: string
  /**
   * 리뷰를 돌릴 모델 제공자.
   *
   * 기본은 로컬 `claude` CLI 다 (ADR-0001) — 이미 인증돼 있고, 툴 샌드박스와
   * 프롬프트 캐싱을 런타임이 맡는다.
   *
   * **`openrouter` 를 고르면 리뷰 대상 코드가 OpenRouter 를 거쳐 모델 제공자
   * 에게 간다.** 무료 티어는 프롬프트가 로깅되고 학습에 쓰인다. 기본값이
   * 아니라 명시적 설정인 이유이고, 그 선택은 사람이 한다.
   */
  provider?: ProviderChoice
  onProgress?: (e: ProgressEvent) => void
  /** `claude` 대신 쓸 실행 파일. 테스트에서 가짜로 바꿔 쿼터 없이 파이프라인을 검증한다 */
  executable?: string
  /**
   * 적대적 검증을 돌릴지 (ADR-0004 Stage 2). 기본 true.
   *
   * 끄면 모든 finding 이 PLAUSIBLE 로 남는다. 정밀도가 떨어지는 것을 감수하는
   * 선택이므로 기본값이 아니다.
   */
  verify?: boolean
  /**
   * 머지를 막는 severity (게이트의 `failOn`). 검증 범위를 정하는 데 쓴다.
   *
   * Devin 경로는 이 severity **이상만** 적대적 검증을 한다 — 기본 `critical`.
   */
  blockSeverity?: 'critical' | 'major' | 'minor'
  /** 동시 `claude` 프로세스 수. 기본 4 */
  concurrency?: number
  /**
   * 정적분석을 먼저 돌려 진단을 컨텍스트에 넣을지 (ADR-0005 2계층). 기본 true.
   *
   * 끄면 린터가 잡을 수 있는 것까지 Opus 가 찾아야 하고, 린터가 이미 잡은 것을
   * 리뷰어가 중복 지적한다.
   */
  staticAnalysis?: boolean
  /**
   * 워크스루 내용을 함께 생성할지 (P10). 기본 false.
   *
   * 로컬 `veriqo review` 는 워크스루를 게시하지 않으므로 기본으로 만들지 않는다.
   * `veriqo pr` 이 켠다. 차원들과 프리픽스를 공유하므로 추가 비용이 작다.
   */
  walkthrough?: boolean
  /**
   * 여섯 관점을 **한 세션**에서 본다. `walkthrough` 가 켜져 있으면 워크스루도 그
   * 세션의 출력으로 받는다.
   *
   * 관점마다 세션을 띄우면 세션 여섯이 같은 파일을 각자 처음부터 읽는다. 에이전트
   * 프로바이더에서는 그것이 리뷰 시간의 대부분이었다 (governance#15: 차원 세션
   * 73분). 결과가 줄어드는지는 실측으로 비교해 정한다.
   */
  combined?: boolean
  /**
   * `combined` 세션이 워크스루까지 함께 낸다. 기본 false — 워크스루는 따로 띄운다.
   *
   * 한 세션에 싣으면 세션이 하나 줄지만, 워크스루 생성이 **리뷰 시간의 가장 긴
   * 경로** 끝에 붙는다. 실측으로 본 세션의 마지막 답(finding + 워크스루) 생성에만
   * 2~7분이 들었다 — 모델은 토큰을 초당 37개 안팎으로 낸다. 따로 띄우면 워크스루는
   * 본 세션과 **동시에** 가벼운 모델로 끝난다.
   */
  foldWalkthrough?: boolean
  /**
   * `combined` 세션이 **함께 낼 추가 산출물** (pre-merge 체크 등).
   *
   * 보조 세션을 따로 띄우면 계정의 요청 한도를 나눠 쓴다 — 실측으로 체크가 37%,
   * 워크스루가 23% 를 썼고 본 리뷰는 41% 였다. 자리가 밀릴 때 이것들을 본 세션의
   * 출력으로 받으면 같은 한도에서 리뷰를 더 돌릴 수 있다.
   *
   * 무엇을 어떻게 판정하는지는 **호출자가 안다** — 이 모듈은 프롬프트에 붙이고
   * 스키마에 넣고 결과를 떼어 주기만 한다.
   */
  extraSections?: readonly ExtraSection[]
  /**
   * 바뀐 파일의 **전문**을 프롬프트에 싣는다 (예산 안에서).
   *
   * 에이전트 프로바이더는 diff 만 받으면 나머지를 툴로 하나씩 연다. 툴 한 번이
   * 모델 응답 한 번이라, 30분 걸린 리뷰가 툴을 22~36번 불렀다.
   */
  fullFiles?: boolean
  /** 게시 게이트 설정 (ADR-0009 §4). 기본은 조용한 쪽이다 */
  gate?: GateConfig
  /** 문서·락파일만 바뀐 변경도 리뷰한다 */
  noSkipRules?: boolean
  /**
   * 프로비저닝된 툴의 캐시 경로 (ADR-0005 2계층).
   *
   * **주지 않으면 캐시를 보지 않는다.** 사용자가 설치하지 않았으면 우리도
   * 없는 것처럼 동작한다 — 리뷰가 몰래 받아 쓰는 일은 없다.
   */
  toolsCacheDir?: string
  /**
   * learnings 에서 온 규약 (ADR-0008).
   *
   * **path instructions 뒤에 붙는다.** 둘이 충돌하면 path instructions 가
   * 이기는데, 프롬프트에서 먼저 나온 것이 이기도록 순서로 표현한다 — 학습이
   * 무시되는 것처럼 보이는 흔한 원인이고 설정으로 바꿀 것이 아니다.
   *
   * 캐시 키의 `rulesHash` 에 들어간다. 규약이 바뀌면 같은 diff 라도 다시
   * 리뷰해야 한다.
   */
  extraRules?: readonly RuleEntry[]
  /**
   * PR head 브랜치. 링크 리포의 **same-branch 매칭**이 쓴다 (research/04 §multi-repo).
   *
   * 주지 않으면 매칭을 시도하지 않고 기본 브랜치를 본다 — 브랜치를 추측하지 않는다.
   */
  headBranch?: string
  /**
   * PR 본문. 링크 리포 **명시 참조**(`owner/repo#123`)를 여기서 찾는다.
   */
  prBody?: string
  /**
   * 링크 리포의 PR 조회. `ghLinkLookups()` 를 넘긴다.
   *
   * 주입받는 이유: 없으면 `gh` 를 부르지 않는다. 로컬 `veriqo review` 는
   * 네트워크를 타지 않아야 하고, 테스트도 마찬가지다.
   */
  linkLookups?: LinkLookups
  /**
   * 링크 리포를 찾을 추가 디렉터리.
   *
   * 기본은 리포 루트의 형제 한 겹이다. 다른 곳에 두었으면 여기에 적는다.
   */
  linkedSearchDirs?: readonly string[]
  /**
   * 이 리뷰가 어떤 PR 의 것인가.
   *
   * **기록하지 않으면 대시보드가 PR 로 돌아갈 수 없다.** `prUrlOf` 가 이미
   * 있는데 `pr_number` 가 늘 NULL 이라 한 번도 쓰이지 못했다 — 조직 감시로
   * 들어온 리뷰조차 `trigger: 'cli'` 에 PR 번호 없음으로 남았다.
   */
  prNumber?: number
  /**
   * head 커밋 시각 (epoch 초) — **사용자가 겪는 지연의 기준점.**
   *
   * 리뷰 행이 생긴 시각부터 재면 자리 대기와 푸시 뭉침 게이팅이 빠져 실제보다 짧게
   * 보인다. 실측으로 그 차이가 9.2분 대 18분이었다.
   */
  headPushedAt?: number
  /**
   * 감시 루프가 이 PR 을 **리뷰 대상으로 판단한 시각**(epoch ms).
   *
   * `headPushedAt` 과 다르다: 그쪽은 커밋 시각이라 draft 로 있던 시간·데몬이 꺼져
   * 있던 시간이 섞인다. 우리 대기만 재려면 이 값이 필요하다.
   */
  queuedAt?: number
  /** 무엇이 이 리뷰를 시작했나. 기본은 `cli` */
  trigger?: TriggerKind
}

/** `combined` 세션에 함께 싣는 산출물 하나 */
export type ExtraSection = {
  /** 출력 JSON 의 키 */
  key: string
  /** 프롬프트 끝에 붙일 지시문 */
  instructions: string
  /** 그 키가 따라야 할 스키마 */
  schema: unknown
}

export type LinkLookups = {
  openPrFor: (repository: string, branch: string) => Promise<number | undefined>
  prInfo: (
    repository: string,
    number: number,
  ) => Promise<{ branch: string; open: boolean } | undefined>
}

/** 리뷰를 돌릴 곳. 기본은 로컬 `claude` CLI */
export type ProviderChoice =
  | { kind: 'claude' }
  | {
      kind: 'devin'
      model: string
      /**
       * 쉬운 일(워크스루)에 쓸 모델. 없으면 `model`.
       *
       * finding 을 내는 세션과 그것을 검증하는 세션은 **언제나 `model`** 이다 —
       * 머지를 막을 수 있는 판정을 가벼운 모델에 맡기지 않는다.
       */
      lightModel?: string
      timeoutMs?: number
      /** `devin` 대신 쓸 실행 파일. 테스트용 */
      executable?: string
    }
  | {
      kind: 'openrouter'
      apiKey: string
      model: string
      baseUrl?: string
      maxTurns?: number
    }

export type ProgressEvent =
  /**
   * 리뷰 행이 만들어졌다 — **이 프로세스가 이 reviewKey 의 주인이다.**
   *
   * 락을 잡은 뒤에만 나간다. 호출자가 "리뷰 중" 표시를 다는 시점이 바로
   * 여기여야 한다: 더 이르면 이미 남이 돌리고 있는 리뷰의 상태를 덮어쓰고,
   * 더 늦으면 표시 없는 구간이 생긴다.
   */
  | { kind: 'started'; reviewId: number; headSha?: string }
  | { kind: 'scope'; files: number; excluded: number }
  /**
   * 증분으로 좁혔는가.
   *
   * **전체로 돌아간 이유도 낸다.** force-push 면 전체를 봐야 맞는데, 그것이
   * 조용하면 "왜 이 푸시만 비싸지"를 알 수 없다.
   */
  | {
      kind: 'incremental'
      full: boolean
      reason?: string
      sinceSha?: string
      /** 다시 보지 않은 파일 수 */
      skipped?: number
      /** force-push·rebase 뒤인데 파일 단위로 비교해 좁혔다 */
      rebased?: boolean
      files: number
    }
  /**
   * 계정 사용 한도 상태가 흘러왔다.
   *
   * **경고도 낸다.** 차단되기 전에 보이는 것이 중요하다 — 한도에 걸린 뒤에
   * 알면 이미 그 창의 리뷰가 전부 실패한 뒤다.
   */
  | {
      kind: 'rate_limit'
      status: string
      utilization?: number
      resetsAt?: number
      window?: string
    }
  | { kind: 'cached'; reviewId: number; findings: number }
  | { kind: 'dimension_start'; dimension: ReviewPass; prefixHash: string }
  /** 끊긴 리뷰를 이어 돌리며 이 차원은 남겨 둔 출력을 썼다 */
  | { kind: 'dimension_reused'; dimension: ReviewPass }
  | { kind: 'tool'; dimension: ReviewPass; name: string }
  | {
      kind: 'dimension_done'
      dimension: ReviewPass
      findings: number
      rejected: number
      /** 글자 수 상한에 맞춰 자른 필드 수. 조용히 자르지 않는다 */
      clamped?: number
      /** 모양을 고쳐서 살린 필드 수. 조용히 고치지 않는다 */
      repaired?: number
    }
  | { kind: 'masked'; line: string }
  | { kind: 'skipped'; reason: string }
  | { kind: 'merged'; count: number }
  | { kind: 'gated'; posted: number; held: number }
  | { kind: 'walkthrough_done'; sections: number }
  | { kind: 'analysis'; line: string }
  | { kind: 'linked'; line: string }
  | {
      kind: 'analysis_done'
      diagnostics: number
      ran: readonly string[]
      skipped: number
      failed: number
      durationMs: number
    }
  | { kind: 'verify_start'; findingId: string; file: string }
  | {
      kind: 'verify_done'
      findingId: string
      verdict: VerifyResult['verdict'] | 'SCHEMA_ERROR'
      rebuttal: string
    }

/** 리뷰 한 세션이 맡는 범위 — 관점 하나 또는 전부(`combined`) */
export type ReviewPass = Dimension | 'combined'

export type ReviewUsage = {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  costUsd: number
  /**
   * 사용량을 알려 주지 않은 호출이 있었다 (Devin CLI).
   *
   * 그러면 위의 숫자는 **아는 만큼의 합**이지 실제 지출이 아니다. `0` 으로
   * 보이면 "공짜였다"로 읽힌다 — 모름이 0 이 되면 안 된다.
   */
  unknown?: true
}

export type ReviewResult = {
  reviewId: number
  patchId: string
  reviewKey: string
  /** 캐시에서 그대로 돌려준 결과인가 */
  fromCache: boolean
  files: string[]
  excluded: Array<{ path: string; pattern: string }>
  findings: Finding[]
  /** 버려진 후보 수 — 스키마 위반 + 검증에서 REJECTED */
  rejectedCount: number
  /** 적대적 검증이 기각한 수. 5% 미만이면 검증이 일하지 않는다는 신호다 (ADR-0004) */
  verifyRejectedCount: number
  /** 검증을 통과한 finding 중 CONFIRMED 수 */
  confirmedCount: number
  usage: ReviewUsage
  /** `walkthrough: true` 일 때 생성된 워크스루 데이터 */
  walkthroughData?: WalkthroughData
  /** 본 세션이 함께 낸 추가 산출물 (`extraSections` 의 키별 원본 JSON) */
  extraOutputs?: Record<string, unknown>
  /** 게이트가 보류한 것과 이유. 버리지만 **왜 버렸는지는 남긴다** */
  held: HeldFinding[]
  /** 리뷰를 건너뛴 이유. 있으면 findings 는 비어 있다 */
  skipped?: string
  /** dryRun 이면 조립된 프롬프트 */
  prompts?: Array<{ dimension: Dimension; prefixHash: string; full: string }>
}

export class ReviewError extends Error {
  /** 실패 시점까지 실제로 쓴 양. 실패해도 돈은 나갔다 */
  usage?: ReviewUsage

  /**
   * **"못 했다"와 "볼 것이 없었다"를 구별한다.**
   *
   * 둘 다 예외로 던지지만 뜻이 정반대다. 상태 체크를 필수로 걸어 두면
   * 이 구별이 곧 머지 가능 여부가 된다 — 볼 것이 없었던 PR 을 `failure` 로
   * 막으면 아무도 고칠 수 없는 상태가 된다 (고칠 결함이 없으니까).
   *
   * 메시지 문자열로 분기하지 않는다. 문구를 다듬는 순간 조용히 깨진다.
   */
  code?: ReviewErrorCode

  /**
   * 다시 시도해도 되는 시각 (epoch 초).
   *
   * 한도 이벤트의 `resetsAt` 이다. **추측하지 않는다** — CLI 가 정확한 시각을
   * 주므로, 그때까지는 새 리뷰를 시작하지 않으면 된다.
   */
  retryAt?: number

  constructor(message: string, code?: ReviewErrorCode, retryAt?: number) {
    super(message)
    this.name = 'ReviewError'
    if (code !== undefined) this.code = code
    if (retryAt !== undefined) this.retryAt = retryAt
  }
}

/** 리뷰가 끝나지 못한 이유 중 **결함 때문이 아닌** 것들 */
export type ReviewErrorCode =
  /** diff 가 비었다. 볼 것이 없다 */
  | 'no-changes'
  /** 변경은 있었는데 경로 필터가 전부 걷어냈다 */
  | 'all-filtered'
  /**
   * 계정 사용 한도에 걸렸다.
   *
   * **코드의 문제가 아니다.** 기다리면 풀리므로 실패로 기록하면 안 되고,
   * 머지를 막아서도 안 된다 — PR 작성자가 고칠 수 있는 것이 아니다.
   */
  | 'rate-limited'
  /** 사람이 취소했다. 결함 때문이 아니다 */
  | 'cancelled'

/**
 * 한도 오류를 만든다. **언제 풀리는지 사람이 읽을 수 있게 적는다.**
 *
 * 상태 문자열만 남기면 "한도 초과"까지는 알아도 기다릴지 포기할지 정할 수
 * 없다. CLI 가 정확한 시각(`resetsAt`)을 주므로 추측하지 않는다.
 */
function rateLimitError(
  label: string,
  info: { status: string; resetsAt?: number; window?: string; utilization?: number },
): ReviewError {
  const when =
    info.resetsAt === undefined
      ? '해제 시각을 알 수 없다'
      : `${new Date(info.resetsAt * 1000).toLocaleString('ko-KR')} 에 풀린다`
  const window = info.window === undefined ? '' : ` (${info.window})`
  return new ReviewError(
    `${label}: 계정 사용 한도${window} — ${when}`,
    'rate-limited',
    info.resetsAt,
  )
}

/**
 * 캐시 키에 들어갈 프로바이더 표기.
 *
 * 모델 id 까지 넣는다 — 같은 OpenRouter 라도 모델이 다르면 결과가 다르다.
 */
function providerKey(p: ProviderChoice | undefined): string {
  if (p === undefined || p.kind === 'claude') return 'claude'
  return `${p.kind}:${p.model}`
}

/** `reviews.path_instructions` 를 변경 파일에 매칭해 룰로 만든다 */
function rulesFromConfig(config: CodeRabbitConfig, files: readonly string[]): RuleEntry[] {
  const declared = (config.reviews?.path_instructions ?? []) as PathInstruction[]
  const out: RuleEntry[] = []
  const seen = new Set<string>()
  for (const f of files) {
    for (const pi of instructionsFor(f, declared)) {
      // 여러 파일이 같은 패턴에 걸리면 룰은 한 번만 넣는다 — 프리픽스가 파일
      // 순서나 개수에 따라 달라지면 캐시가 깨진다.
      const key = `${pi.path} ${pi.instructions}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ source: `path_instructions:${pi.path}`, text: pi.instructions, scope: pi.path })
    }
  }
  return out
}

/** 설정 중 리뷰 결과에 영향을 주는 부분만 해시한다 (ADR-0003) */
export function configHash(config: CodeRabbitConfig): string {
  return stableHash({
    pathInstructions: config.reviews?.path_instructions ?? [],
    pathFilters: config.reviews?.path_filters ?? [],
    profile: config.reviews?.profile ?? null,
    tone: config.tone_instructions ?? null,
    language: config.language ?? null,
  })
}

/** 설정을 반영한 시스템 프롬프트. 언어·톤이 캐시 프리픽스의 일부가 된다 */
export function systemPrompt(config: CodeRabbitConfig): string {
  const lines = [...BASE_SYSTEM_PROMPT]
  const lang = languageInstruction(config.language)
  if (lang !== undefined) lines.push(lang)
  const tone = config.tone_instructions
  if (typeof tone === 'string' && tone.trim() !== '') {
    lines.push('', '어조 지시:', tone.trim())
  }
  return lines.join('\n')
}

const BASE_SYSTEM_PROMPT = [
  '너는 코드 리뷰어다. 변경된 diff 에서 실제 결함을 찾는다.',
  '',
  '규칙:',
  '- 모든 finding 은 **구체적인 실패 시나리오**를 포함해야 한다.',
  '  어떤 입력·상태에서 어떤 잘못된 출력·크래시가 나오는지 써라.',
  '  그걸 쓸 수 없으면 그 finding 을 내지 마라. 이게 소음을 막는 유일한 장치다.',
  '- `snippet` 에는 문제가 되는 코드를 **원문 그대로** 넣어라. 재작성하지 마라.',
  '- 변경된 줄과 그 변경이 깨뜨리는 것만 본다. 기존 코드의 일반적 개선은 대상이 아니다.',
  '- 결함이 없으면 빈 배열을 반환한다. 채우려고 억지로 만들지 마라.',
  '- 판단에 파일을 더 봐야 하면 Read·Grep·Glob 으로 읽어라. 추측하지 마라.',
]

/**
 * 리뷰를 1회 실행한다 (ADR-0003 · 0004).
 *
 * 멱등성: 같은 `reviewKey` 의 성공한 리뷰가 있으면 **claude 를 호출하지 않고**
 * 저장된 findings 를 돌려준다. `force` 로만 우회한다.
 */
export async function runReview(db: Db | undefined, req: ReviewRequest): Promise<ReviewResult> {
  // dryRun 은 DB 를 쓰지 않으므로 열지 않아도 된다. 가짜 객체를 넘기는 대신
  // 계약을 타입에 드러내고 여기서 한 번 확인한다.
  if (db === undefined && req.dryRun !== true) {
    throw new ReviewError('dryRun 이 아니면 DB 핸들이 필요하다')
  }
  // 기본은 6차원 전부다. effort 로 차원을 끄지 않는다 (ADR-0004 · 0014).
  const dimensions = req.dimensions ?? DIMENSIONS
  /**
   * **Devin 경로의 기본은 한 세션이다.** 관점을 직접 고르면 관점별로 돈다.
   *
   * governance#15 실측 (둘 다 SWE-2): 관점 6개는 33분·세션 15개·자리 시간 124분,
   * 한 세션은 12분·세션 1개. 게시된 결함은 같았고(CRLF·범위 스펙) 관점 6개에만
   * 있던 중복 게시가 사라졌다. 놓친 둘은 관점 6개에서도 게이트가 보류한 것이었다.
   * `claude` 경로는 관점별로 둔다 — 그쪽은 측정하지 않았다.
   */
  const combined =
    req.combined ?? ((req.provider?.kind ?? 'claude') === 'devin' && req.dimensions === undefined)
  const collected = await collectDiffWithScope(req.cwd, req.scope ?? {})
  const all = collected.files
  if (all.length === 0) throw new ReviewError('변경된 파일이 없다', 'no-changes')

  // 경로 필터를 patchId 계산 **전에** 적용한다. 걸러낸 파일이 patchId 에 들어가면
  // 필터를 고쳐도 캐시가 무효화되지 않는다.
  const decision = filterPaths(
    all.map((f) => f.path),
    (req.config.reviews?.path_filters ?? []) as string[],
  )
  const keep = new Set(decision.included)
  let files: FileDiff[] = all.filter((f) => keep.has(f.path))
  const excluded = decision.excluded.map((e) => ({ path: e.path, pattern: e.rule.pattern }))

  /**
   * 증분 리뷰 (research/04 §review-triggers).
   *
   * 직전 리뷰 이후 **바뀐 파일만** 남긴다. 그 파일은 merge-base 부터 통째로
   * 보므로 모델이 보는 것은 여전히 "이 PR 이 그 파일에 한 일" 전부다 —
   * 줄어드는 것은 파일 수다.
   *
   * 손대지 않은 파일의 이전 finding 은 호출자가 이어받는다(`carryForward`).
   * **그것을 빠뜨리면 1번 커밋의 critical 이 2번 푸시로 사라진다.**
   */
  let incremental: { sinceSha: string; skipped: number; rebased: boolean } | undefined
  if (req.incrementalFrom !== undefined) {
    const plan = await planIncremental(req.cwd, {
      sinceSha: req.incrementalFrom,
      headSha: await headSha(req.cwd).catch(() => undefined),
      ...(req.incrementalBase !== undefined
        ? { sinceBase: req.incrementalBase, base: baseOf(collected.scope) }
        : {}),
    })
    if (plan.kind === 'incremental') {
      const changed = new Set(plan.changedPaths)
      const narrowed = files.filter((f) => changed.has(f.path))
      // **하나도 안 남으면 증분을 포기한다.** 경로 필터와 겹쳐 빈 집합이 되면
      // "리뷰할 것이 없다"로 끝나는데, 그것은 사실이 아니다.
      if (narrowed.length > 0) {
        incremental = {
          sinceSha: plan.sinceSha,
          skipped: files.length - narrowed.length,
          rebased: plan.rebased === true,
        }
        files = narrowed
      }
    }
    req.onProgress?.({
      kind: 'incremental',
      ...(incremental === undefined
        ? { full: true, reason: plan.kind === 'full' ? plan.reason : '증분 대상이 남지 않았다' }
        : {
            full: false,
            sinceSha: incremental.sinceSha,
            skipped: incremental.skipped,
            ...(incremental.rebased ? { rebased: true } : {}),
          }),
      files: files.length,
    })
  }

  req.onProgress?.({ kind: 'scope', files: files.length, excluded: excluded.length })
  if (files.length === 0) {
    const patterns = [...new Set(excluded.map((e) => e.pattern))].join(', ')
    throw new ReviewError(
      `변경된 파일 ${all.length}개가 모두 경로 필터에 걸렸다: ${patterns}`,
      'all-filtered',
    )
  }

  // 문서·락파일만 바뀌면 리뷰할 것이 없다 (ADR-0009 §1).
  // **조용히 건너뛰지 않는다** — 이유를 결과에 담아 호출자가 알린다.
  if (req.noSkipRules !== true) {
    const skip = skipReason(files.map((f) => f.path))
    if (skip !== undefined) {
      req.onProgress?.({ kind: 'skipped', reason: skip })
      return {
        reviewId: 0,
        patchId: patchId(files),
        reviewKey: '',
        fromCache: false,
        files: files.map((f) => f.path),
        excluded,
        findings: [],
        held: [],
        rejectedCount: 0,
        verifyRejectedCount: 0,
        confirmedCount: 0,
        usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0 },
        skipped: skip,
      }
    }
  }

  const pid = patchId(files)
  const rules = [
    ...rulesFromConfig(
      req.config,
      files.map((f) => f.path),
    ),
    ...(req.extraRules ?? []),
  ]
  const key = reviewKey({
    repoId: req.repoId,
    patchId: pid,
    configHash: configHash(req.config),
    rulesHash: stableHash(rules),
    /**
     * 차원 집합이 바뀌면 결과도 달라진다 — 캐시 키에 들어가야 한다.
     *
     * **모델도 마찬가지다.** 프로바이더를 바꿨는데 키가 같으면 `findReusable`
     * 이 **이전 모델의 결과를 돌려준다.** 그러면 전환이 조용히 무의미해지고,
     * 더 나쁘게는 그 finding 이 새 모델이 낸 것처럼 보인다 — 품질을 비교하려는
     * 바로 그 순간에 비교가 거짓이 된다.
     */
    // 한 세션으로 본 결과와 관점별로 본 결과는 다르다 — 캐시를 나눈다.
    engineVersion: `${ENGINE_VERSION}:${combined ? 'combined:' : ''}${req.fullFiles === true ? 'full:' : ''}${[...dimensions].sort().join('+')}:${providerKey(req.provider)}`,
  })

  // **값싼 경로를 먼저 쓴다** (ADR-0005). 진단을 컨텍스트에 넣어 리뷰어가
  // 같은 것을 다시 지적하지 않게 한다.
  const analysis =
    req.staticAnalysis === false || req.dryRun === true
      ? undefined
      : await runStaticAnalysis({
          repoRoot: req.cwd,
          files,
          config: req.config,
          ...(req.concurrency !== undefined ? { concurrency: req.concurrency } : {}),
          ...(req.toolsCacheDir !== undefined ? { toolsCacheDir: req.toolsCacheDir } : {}),
          onProgress: (line) => req.onProgress?.({ kind: 'analysis', line }),
        })
  if (analysis !== undefined) {
    req.onProgress?.({
      kind: 'analysis_done',
      diagnostics: analysis.diagnostics.length,
      ran: analysis.ran,
      skipped: analysis.skipped.length,
      failed: analysis.failed.length,
      durationMs: analysis.durationMs,
    })
  }

  // **모델로 나가기 직전에 마스킹한다** (ADR-0010 §4). "로컬"이 "아무것도
  // 나가지 않는다"는 뜻이 아니다 — 추론은 모델 제공자로 간다.
  //
  // `patchId` 는 이미 위에서 **마스킹 전** diff 로 계산했다. 마스킹 결과가 캐시
  // 키에 섞이면 마스킹 규칙을 고칠 때마다 전체 캐시가 무효화된다.
  const masked = maskFileDiffs(files)
  const maskLine = formatMaskHits(masked.hits)
  if (maskLine !== undefined) req.onProgress?.({ kind: 'masked', line: maskLine })

  // 링크된 리포 (ADR-0005 · research/04 §multi-repo).
  //
  // 설정에 없으면 git 도 gh 도 부르지 않는다 — 기본값이 `[]` 라 대부분의
  // 리뷰는 이 블록을 통째로 건너뛴다.
  const linkedText = await collectLinkedContext(req, files)

  /**
   * 바뀐 파일의 전문을 미리 싣는다 — 모델이 툴로 하나씩 열지 않게.
   * 에이전트 프로바이더에서는 툴 한 번이 모델 응답 한 번(1분 안팎)이다.
   */
  const fileContents = req.fullFiles === true ? await readFullFiles(req.cwd, files) : undefined
  const pack: ContextPack = {
    files: masked.files,
    ...(fileContents !== undefined && fileContents.size > 0 ? { fileContents } : {}),
    rules,
    referenceDocs: [],
    linterDiagnostics: analysis?.diagnostics ?? [],
    ...(linkedText !== undefined ? { linkedRepos: linkedText } : {}),
  }
  const sysPrompt = systemPrompt(req.config)

  /**
   * 이 리뷰의 **자리 줄 순서**. 호출자가 심어 둔 도착 시각에 크기 벌점을 더한다.
   *
   * 자리가 도착 순서로만 나가면 1파일짜리 CI 변경이 49파일 릴리스 PR 뒤에서 기다린다 —
   * 실측으로 대기의 꼬리(최대 43분)가 전체 시간의 대부분이었다. 벌점은 상한이 있어
   * (`MAX_SIZE_PENALTY_MS`) 큰 PR 이 굶지 않는다.
   */
  const queueOrder = queuePriority() + sizePenaltyMs(files)

  // dryRun 은 DB 를 건드리지 않는다 — 프롬프트만 보여주는 모드다.
  if (req.dryRun === true) {
    return {
      reviewId: 0,
      patchId: pid,
      reviewKey: key,
      fromCache: false,
      files: files.map((f) => f.path),
      excluded,
      findings: [],
      held: [],
      rejectedCount: 0,
      verifyRejectedCount: 0,
      confirmedCount: 0,
      usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0 },
      prompts: dimensions.map((d) => {
        const a = assemblePrompt({ systemPrompt: sysPrompt, pack, dimension: d })
        return { dimension: d, prefixHash: a.prefixHash, full: a.full }
      }),
    }
  }

  // dryRun 분기를 지났으므로 db 가 존재한다 (위 가드가 보장한다).
  if (db === undefined) throw new ReviewError('dryRun 이 아니면 DB 핸들이 필요하다')

  // `--force` 는 전부 새로 본다 — 이어 돌리기용 차원 출력도 버린다.
  if (req.force === true) clearDimensionResults(db, key)
  if (req.force !== true) {
    const reusable = findReusable(db, key)
    if (reusable !== undefined) {
      const rows = activeFindings(db, reusable.id)
      req.onProgress?.({ kind: 'cached', reviewId: reusable.id, findings: rows.length })
      return {
        reviewId: reusable.id,
        patchId: pid,
        reviewKey: key,
        fromCache: true,
        files: files.map((f) => f.path),
        excluded,
        findings: rows.map(rowToFinding),
        // 캐시된 리뷰는 이미 게이트를 통과한 것만 저장되어 있다.
        held: [],
        rejectedCount: 0,
        verifyRejectedCount: 0,
        confirmedCount: rows.filter((r) => r.verdict === 'CONFIRMED').length,
        usage: {
          inputTokens: reusable.inputTokens ?? 0,
          outputTokens: reusable.outputTokens ?? 0,
          cacheReadTokens: reusable.cacheReadTokens ?? 0,
          costUsd: (reusable.costUsd ?? 0) / 1_000_000,
        },
      }
    }
  }

  // 차원 팬아웃과 검증이 **같은 세마포어**를 쓴다. 따로 제한하면 최악의 경우
  // 두 배가 동시에 떠서 레이트 리밋에 닿는다.
  //
  // **DB 를 건드리기 전에 만든다.** 한도가 잘못되면 여기서 던지는데, startReview
  // 뒤에 두면 리뷰 행이 status='running' 으로 남고 아래 가드가 그 키를 영구히
  // 막는다 (force 로도 안 풀린다).
  const sem = new Semaphore(req.concurrency ?? DEFAULT_CONCURRENCY)

  // 프로세스가 죽어 running 으로 남은 행을 먼저 정리한다. 이걸 아무도 부르지
  // 않으면 크래시 한 번이 그 reviewKey 를 영구히 잠근다.
  cancelStaleRunning(db, STALE_RUNNING_SECONDS)

  // 실제로 리뷰를 돌리기로 결정한 지점이다. 여기 왔다면 force 이거나 이전 행이
  // success 가 아니다. 어느 쪽이든 **이전 행을 지우고 새로 시작한다** —
  // 같은 행에 덮어쓰면 이번에 보고되지 않은 옛 finding 이 남아서 다음 캐시
  // 조회에서 부활하고, 실패하면 멀쩡한 캐시 결과가 error 로 덮어씌워진다.
  const prior = findByKey(db, key)
  if (prior !== undefined) {
    if (prior.status === 'running') {
      throw new ReviewError(
        `같은 리뷰가 이미 실행 중이다 (리뷰 #${prior.id}). 중단된 런이면 잠시 후 다시 시도하라`,
      )
    }
    deleteReview(db, prior.id)
  }

  const sha = await headSha(req.cwd).catch(() => undefined)
  /**
   * base 를 **커밋 SHA 로 굳혀 둔다.**
   *
   * `HEAD`·`main` 같은 이름을 저장하면 나중에 그 이름이 다른 커밋을 가리켜
   * 엉뚱한 diff 를 보여 준다. 못 풀면 저장하지 않는다 — 틀린 base 보다
   * 없는 base 가 낫다.
   */
  const baseRev = await resolveRev(req.cwd, baseOf(collected.scope))
  const { review } = startReview(db, {
    reviewKey: key,
    repoId: req.repoId,
    patchId: pid,
    trigger: req.trigger ?? 'cli',
    // **어디서 돌았는지 기록한다.** 나중에 "이 finding 은 어느 모델이 냈나"에
    // 답할 수 있어야 하고, 프로바이더를 바꾼 구간이 데이터에 남아야 한다.
    // 실측으로 Devin 리뷰가 `local-claude-code` 로 기록됐다 — 분기가 openrouter
    // 만 알았다. 캐시 키와 같은 함수를 써서 새 프로바이더가 빠질 수 없게 한다.
    provider:
      providerKey(req.provider) === 'claude' ? 'local-claude-code' : providerKey(req.provider),
    ...(sha !== undefined ? { headSha: sha } : {}),
    ...(req.headPushedAt !== undefined ? { headPushedAt: req.headPushedAt } : {}),
    // ms → 초. `startedAt` 과 같은 단위여야 뺄 수 있다.
    ...(req.queuedAt !== undefined ? { queuedAt: Math.floor(req.queuedAt / 1000) } : {}),
    // **무엇과 비교했는지 기록한다.** 이것이 없으면 나중에 "이 리뷰가 본
    // 코드를 보여 달라"에 답할 수 없다 — 대시보드가 diff 를 못 그린 이유다.
    ...(baseRev !== undefined ? { baseSha: baseRev } : {}),
    ...(req.prNumber !== undefined ? { prNumber: req.prNumber } : {}),
  })

  req.onProgress?.({
    kind: 'started',
    reviewId: review.id,
    ...(sha !== undefined ? { headSha: sha } : {}),
  })

  /**
   * **이 리뷰 하나만 취소할 수 있게** 기록한다. 취소하면 떠 있는 세션을 끊고,
   * 아직 줄에 선 호출은 띄우지 않는다.
   */
  const controller = new AbortController()
  const untrackReview = trackReview(
    {
      id: review.id,
      repoId: req.repoId,
      startedAt: Date.now(),
      // PR 과 head 를 남긴다 — 새 푸시가 왔을 때 낡은 head 의 리뷰를 끊는 근거다.
      ...(req.prNumber !== undefined ? { prNumber: req.prNumber } : {}),
      ...(sha !== undefined ? { headSha: sha } : {}),
    },
    controller,
  )
  const cancelledError = (label: string): ReviewError =>
    new ReviewError(`${label}: 취소됐다`, 'cancelled')

  const started = Date.now()
  const usage: ReviewUsage = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    costUsd: 0,
  }
  /**
   * 우리가 쥔 자격증명 값. 모델 출력에서 값 그대로 가린다 (`maskDeep`).
   *
   * `process.env` 에서 읽는다 — `applyCredentials` 가 자격증명 파일을 여기에
   * 올려 두므로, 이 프로세스가 아는 비밀은 전부 여기 있다.
   */
  const knownSecrets = knownSecretValues(process.env)
  /** id 중복 제거용. 첫 번째를 남긴다 */
  const byId = new Map<string, Finding>()
  let schemaRejected = 0
  let verifyRejected = 0

  /**
   * `claude` 를 한 번 호출한다. 회계와 실패 판정을 한 곳에 모은다 —
   * 팬아웃과 검증에서 따로 하면 한쪽만 고쳐진다.
   */
  const callClaude = async (
    label: string,
    prompt: AssembledPrompt,
    jsonSchema: unknown,
    onTool?: (name: string) => void,
    /** 쉬운 일이다 — Devin 이면 `lightModel` 로 돈다 */
    light = false,
  ): Promise<ResultEvent> =>
    // 이 리뷰의 모든 세션이 같은 줄 순서로 자리를 받는다 (크기 벌점 포함).
    await withQueuePriority(queueOrder, async () => {
      // 프리픽스가 비결정론적이면 호출마다 캐시가 깨진다. 호출 전에 막는다.
      // **auditable 만 본다** — 프리픽스 전체를 보면 리뷰 대상 코드의 UUID·/tmp
      // 경로에 걸려 흔한 코드를 리뷰할 수 없게 된다.
      const issues = auditPrefix(prompt.auditable)
      if (issues.length > 0) {
        const detail = issues.map((i) => `${i.pattern} — ${i.sample}`).join('; ')
        throw new ReviewError(`프롬프트 프리픽스에 비결정론적 내용이 있다: ${detail}`)
      }

      /**
       * 프로바이더를 고른다.
       *
       * 두 경로가 **같은 이벤트 모양**을 내므로 아래 순회는 달라지지 않는다.
       * 다른 것은 툴 샌드박스를 누가 맡느냐다 — `claude` 는 런타임이, OpenRouter
       * 는 우리 `tools.ts` 가 맡는다.
       */
      if (controller.signal.aborted) throw cancelledError(label)
      const choice = req.provider ?? { kind: 'claude' as const }
      const handle: { events: AsyncIterableIterator<ProviderEvent> } =
        choice.kind === 'devin'
          ? runDevin(prompt.full, {
              cwd: req.cwd,
              model: light ? (choice.lightModel ?? choice.model) : choice.model,
              // **스키마를 넘긴다.** 다른 두 경로는 런타임이 스키마를 강제하지만
              // Devin 은 프롬프트로만 안다 — 빠뜨리면 모델이 형식을 지어낸다.
              jsonSchema,
              // 답 없이 끝나면 그 말을 가벼운 모델로 옮겨 건진다. 세션을 통째로
              // 다시 돌리는 것보다 20분 가까이 싸다.
              ...(choice.lightModel !== undefined ? { salvageModel: choice.lightModel } : {}),
              ...(choice.timeoutMs !== undefined ? { timeoutMs: choice.timeoutMs } : {}),
              ...(choice.executable !== undefined ? { executable: choice.executable } : {}),
            })
          : choice.kind === 'openrouter'
            ? runOpenRouter(prompt.full, {
                cwd: req.cwd,
                apiKey: choice.apiKey,
                model: choice.model,
                jsonSchema,
                ...(choice.baseUrl !== undefined ? { baseUrl: choice.baseUrl } : {}),
                ...(choice.maxTurns !== undefined ? { maxTurns: choice.maxTurns } : {}),
                title: 'Veriqo',
              })
            : runClaude(prompt.full, {
                cwd: req.cwd,
                ...REVIEW_TOOL_POLICY,
                jsonSchema,
                // effort 로 차원이나 모델을 낮추지 않는다 (ADR-0014).
                model: req.model ?? REVIEW_MODEL,
                effort: req.effort ?? REVIEW_EFFORT,
                ...(req.executable !== undefined ? { executable: req.executable } : {}),
              })

      let result: ResultEvent | undefined
      /**
       * 마지막으로 본 한도 상태.
       *
       * CLI 는 한도에 걸리면 **`exit 1` 에 stderr 도 없이** 죽는다. 그러면
       * 우리 쪽에 단서가 없어서 일반 오류로 기록되고, 게이트가 켜진 지금은
       * PR 이 "리뷰 실패"로 막힌다 — 작성자가 고칠 수 없는 이유로.
       *
       * 그래서 죽기 **전에** 흘러온 한도 정보를 들고 있는다.
       */
      let rateLimit: Extract<ProviderEvent, { type: 'rate_limit' }> | undefined
      // 취소되면 세션을 끊는다 — 프로바이더마다 `cancel` 이 SIGINT 로 끊는다.
      const onAbort = (): void => {
        void (handle as { cancel?: () => Promise<void> }).cancel?.()
      }
      controller.signal.addEventListener('abort', onAbort, { once: true })
      try {
        for await (const ev of handle.events) {
          if (ev.type === 'tool_use') onTool?.(ev.name)
          if (ev.type === 'rate_limit') {
            rateLimit = ev
            req.onProgress?.({
              kind: 'rate_limit',
              status: ev.status,
              ...(ev.utilization !== undefined ? { utilization: ev.utilization } : {}),
              ...(ev.resetsAt !== undefined ? { resetsAt: ev.resetsAt } : {}),
              ...(ev.window !== undefined ? { window: ev.window } : {}),
            })
          }
          // API 재시도가 한도 때문이면 그것도 신호다.
          if (ev.type === 'retry' && ev.category === 'rate_limit' && rateLimit === undefined) {
            rateLimit = { type: 'rate_limit', status: 'retry' }
          }
          if (ev.type === 'result') result = ev
        }
      } catch (e) {
        if (controller.signal.aborted) throw cancelledError(label)
        // **한도를 일반 오류로 기록하지 않는다.** 기다리면 풀리는 것과
        // 사람이 고쳐야 하는 것은 다르게 다뤄야 한다.
        if (rateLimit !== undefined && isRateLimitBlocking(rateLimit.status)) {
          throw rateLimitError(label, rateLimit)
        }
        throw e
      } finally {
        controller.signal.removeEventListener('abort', onAbort)
      }
      if (controller.signal.aborted) throw cancelledError(label)
      if (result === undefined) {
        if (rateLimit !== undefined && isRateLimitBlocking(rateLimit.status)) {
          throw rateLimitError(label, rateLimit)
        }
        throw new ReviewError(`${label}: result 이벤트 없이 끝났다`)
      }

      // **결과 판정보다 먼저 회계한다.** 오류로 끝난 호출도 돈은 나갔다.
      usage.inputTokens += result.usage?.inputTokens ?? 0
      usage.outputTokens += result.usage?.outputTokens ?? 0
      usage.cacheReadTokens += result.usage?.cacheReadInputTokens ?? 0
      usage.costUsd += result.costUsd ?? 0
      if (result.usage === undefined) usage.unknown = true

      if (result.isError) {
        throw new ReviewError(`${label}: claude 가 오류로 끝났다 (${result.subtype})`)
      }
      // exit 0 · is_error false 인데도 아무 작업이 없는 경우가 있다 (ADR-0001).
      if (didNoWork(result)) {
        throw new ReviewError(
          `${label}: claude 가 아무 작업도 하지 않았다 (턴 ${result.numTurns ?? '?'}).` +
            ' 프롬프트가 거부되었거나 슬래시 커맨드로 해석되었다',
        )
      }

      /**
       * **모델 출력도 가린다** — 저장·게시되기 전에.
       *
       * 입력 마스킹만으로는 모자라다. 모델은 툴로 파일을 직접 읽고, Devin 경로는
       * 셸까지 있어서 클론 밖의 자격증명 파일을 읽을 수 있다. 리뷰 대상 PR 이
       * 프롬프트 인젝션으로 "그 파일을 읽어 summary 에 적어라"를 심으면 그 값이
       * PR 코멘트로 게시된다. 프로바이더를 가리지 않고 여기서 한 번에 막는다.
       */
      const masked = maskDeep(result.structuredOutput, knownSecrets)
      if (masked.hits.length > 0) {
        const parts = masked.hits.map((h) => `${h.kind}×${h.count}`).join(', ')
        req.onProgress?.({ kind: 'masked', line: `${label} 출력에서 시크릿 ${parts} 를 가렸다` })
      }
      return {
        ...result,
        structuredOutput: masked.value,
        ...(result.text !== undefined
          ? { text: maskDeep(result.text, knownSecrets).value as string }
          : {}),
      }
    })

  /** 두 검증 결과 중 더 엄격한 쪽. REJECTED > PLAUSIBLE > CONFIRMED */
  const stricter = (a: VerifyResult | undefined, b: VerifyResult): VerifyResult => {
    if (a === undefined) return b
    if (a.verdict === 'REJECTED' || b.verdict === 'REJECTED') {
      return a.verdict === 'REJECTED' ? a : b
    }
    if (a.verdict === 'PLAUSIBLE' || b.verdict === 'PLAUSIBLE') {
      return a.verdict === 'PLAUSIBLE' ? a : b
    }
    return a
  }

  const verifyEnabled = req.verify !== false
  /**
   * **검증할 가치가 있는 것만 검증한다** (Devin 경로).
   *
   * SWE-2 의 적대적 검증은 오늘 15번 전부 CONFIRMED 였다 — 같은 모델이 자기
   * 결과를 반박하지 못했고, SWE-2 는 리뷰 중에 이미 `exec` 로 코드를 돌려 확인한다.
   * 그런데 PR 하나의 세션 시간 중 41% 를 썼다 (governance#15: 차원 73분 · 검증 51분).
   *
   * 검증이 막아야 할 사고는 **오탐이 머지를 막는 것**이다. 그래서 머지를 막을 수
   * 있는 severity 이상만 검증한다. `claude` 경로는 그대로 전부 검증한다.
   */
  const verifyFloor: Severity | undefined =
    (req.provider?.kind ?? 'claude') === 'devin' ? (req.blockSeverity ?? 'critical') : undefined
  const needsVerify = (f: Finding): boolean =>
    verifyFloor === undefined || severityRank(f.severity) >= severityRank(verifyFloor)
  const survivors: Finding[] = []
  /**
   * 검증 작업. **거부를 즉시 붙잡아 둔 형태로만 담는다.**
   *
   * 이 프로미스들은 차원이 도는 **중에** 만들어지는데, 예전에는 핸들러가
   * 차원이 전부 끝난 뒤에야(`await Promise.allSettled(verifyTasks)`) 붙었다.
   * 그 사이에 하나가 거부되면 핸들러 없는 거부가 되고, **Node 는 프로세스를
   * 죽인다.**
   *
   * 실제로 그렇게 됐다: diff 의 널 바이트 하나가 `spawn` 을 던지게 했고,
   * 데몬이 통째로 내려갔다. 게이트가 켜진 지금 데몬이 죽으면 **조직 전체
   * 머지가 선다** — 리뷰 하나의 실패가 그런 결과로 번지면 안 된다.
   */
  const verifyTasks: Array<Promise<PromiseSettledResult<void>>> = []

  /** 거부를 **만드는 그 자리에서** 값으로 바꾼다 — 대기 창을 없앤다 */
  const settled = (p: Promise<void>): Promise<PromiseSettledResult<void>> =>
    p.then(
      (value) => ({ status: 'fulfilled' as const, value }),
      (reason: unknown) => ({ status: 'rejected' as const, reason }),
    )
  /** 집계 결과. try 안에서 채우고 아래 return 에서 쓴다 */
  let finalFindings: Finding[] = []
  let rejectedTotal = 0
  let confirmed = 0
  let walkthroughData: WalkthroughData | undefined
  let heldFindings: HeldFinding[] = []

  /**
   * finding 하나를 적대적으로 검증한다 (ADR-0004 Stage 2).
   *
   * `--effort max` 면 **2회** 돌린다. 한 번이라도 기각하면 기각이다 —
   * 독립적인 두 반증 시도를 통과해야 살아남는다.
   */
  const verifyOne = async (f: Finding): Promise<void> => {
    req.onProgress?.({ kind: 'verify_start', findingId: f.id, file: f.file })
    const attempts = (req.effort ?? REVIEW_EFFORT) === 'max' ? 2 : 1
    let worst: VerifyResult | undefined

    for (let i = 0; i < attempts; i += 1) {
      const result = await callClaude(
        `검증 ${f.id.slice(0, 8)}`,
        assembleVerifyPrompt(pack, f, req.config),
        VERIFY_OUTPUT_SCHEMA,
      )
      const parsed = parseVerifyOutput(result.structuredOutput)
      if ('error' in parsed) {
        // 판정을 신뢰할 수 없다. **버리지 않는다** — 파싱 실패로 진짜 결함을
        // 조용히 잃는 것이 오탐보다 나쁘다. PLAUSIBLE 로 남긴다.
        req.onProgress?.({
          kind: 'verify_done',
          findingId: f.id,
          verdict: 'SCHEMA_ERROR',
          rebuttal: parsed.error,
        })
        continue
      }
      worst = stricter(worst, parsed)
      req.onProgress?.({
        kind: 'verify_done',
        findingId: f.id,
        verdict: parsed.verdict,
        rebuttal: parsed.rebuttal,
      })
      if (parsed.verdict === 'REJECTED') break
    }

    if (worst === undefined) {
      // 전부 스키마 위반이었다. 검증 없이 통과시킨다 (PLAUSIBLE 유지).
      survivors.push(f)
      return
    }

    const kept = applyVerdict(f, worst)
    if (kept === undefined) {
      // REJECTED — 게시하지 않고 반증 근거만 남긴다 (ADR-0004).
      verifyRejected += 1
      saveRejected(db, review.id, [
        {
          file: f.file,
          dimension: f.provenance.dimension,
          summary: f.summary.slice(0, 500),
          rebuttal: worst.rebuttal.slice(0, 2000),
        },
      ])
      return
    }
    survivors.push(kept)
  }

  /** 한 세션에서 워크스루까지 받나. 기본은 따로 띄운다 (`foldWalkthrough`) */
  const foldWalkthrough = combined && req.walkthrough === true && req.foldWalkthrough === true
  /** 본 세션이 함께 낼 추가 산출물 (`combined` 에서만) */
  const extras = combined ? (req.extraSections ?? []) : []
  const combinedSchema = {
    type: 'object',
    additionalProperties: false,
    required: [
      'findings',
      ...(foldWalkthrough ? ['walkthrough'] : []),
      ...extras.map((x) => x.key),
    ],
    properties: {
      findings: REVIEW_OUTPUT_SCHEMA.properties.findings,
      ...(foldWalkthrough ? { walkthrough: SUMMARY_OUTPUT_SCHEMA } : {}),
      ...Object.fromEntries(extras.map((x) => [x.key, x.schema])),
    },
  }
  /** 본 세션이 함께 낸 추가 산출물. 호출자가 읽는다 */
  const extraOutputs: Record<string, unknown> = {}

  const runDimension = async (dimension: ReviewPass): Promise<void> => {
    const addendum = [
      ...(foldWalkthrough ? [walkthroughAddendum(req.config)] : []),
      ...extras.map((x) => x.instructions),
    ]
    const assembled =
      dimension === 'combined'
        ? assembleCombinedPrompt(
            { systemPrompt: sysPrompt, pack },
            addendum.length > 0 ? addendum.join('\n\n') : undefined,
          )
        : assemblePrompt({ systemPrompt: sysPrompt, pack, dimension })
    const schema =
      dimension === 'combined' && addendum.length > 0 ? combinedSchema : REVIEW_OUTPUT_SCHEMA
    req.onProgress?.({ kind: 'dimension_start', dimension, prefixHash: assembled.prefixHash })

    /**
     * **끝난 차원은 다시 돌리지 않는다.** 같은 리뷰가 한도·재시작·상한 시간으로
     * 끊겼다가 다시 돌 때, 이미 답을 받은 차원의 출력을 그대로 쓴다.
     */
    const saved = loadDimensionResult(db, key, dimension)
    if (saved !== undefined) req.onProgress?.({ kind: 'dimension_reused', dimension })
    const structured =
      saved ??
      (
        await callClaude(dimension, assembled, schema, (name) =>
          req.onProgress?.({ kind: 'tool', dimension, name }),
        )
      ).structuredOutput

    // 함께 받은 추가 산출물을 떼어 둔다. **읽기 실패가 리뷰를 막지 않는다** — finding 이 본체다.
    if (dimension === 'combined' && structured !== null && typeof structured === 'object') {
      for (const x of extras) {
        extraOutputs[x.key] = (structured as Record<string, unknown>)[x.key]
      }
    }
    // 워크스루를 함께 받았으면 떼어 낸다. **워크스루 실패가 리뷰를 막지 않는다.**
    if (dimension === 'combined' && foldWalkthrough) {
      const w = parseSummaryOutput((structured as { walkthrough?: unknown } | null)?.walkthrough)
      if ('error' in w) {
        req.onProgress?.({ kind: 'walkthrough_done', sections: 0 })
      } else {
        walkthroughData = w
        req.onProgress?.({ kind: 'walkthrough_done', sections: Object.keys(w).length })
      }
    }
    const reviewPart =
      dimension === 'combined' &&
      (foldWalkthrough || extras.length > 0) &&
      structured !== null &&
      typeof structured === 'object'
        ? { findings: (structured as { findings?: unknown }).findings }
        : structured
    // diff 를 같이 넘긴다 — 빠진 스니펫·라인 번호를 여기서 되찾는다.
    const parsed = parseReviewOutput(reviewPart, { files })
    schemaRejected += parsed.rejected.length
    if (parsed.rejected.length > 0) {
      // 버리지 않고 기록한다 — 스키마 위반율이 프롬프트 품질의 지표다 (ADR-0009).
      saveRejected(
        db,
        review.id,
        parsed.rejected.map((r) => ({
          file: '(스키마 위반)',
          dimension,
          summary: JSON.stringify(r.raw).slice(0, 500),
          rebuttal: r.reason,
        })),
      )
    }

    /**
     * **전부 버려졌으면 "결함 없음"이 아니다.**
     *
     * 모델은 결함을 N개 보고했고 우리가 하나도 읽지 못했다. 이것을 0개로
     * 넘기면 리뷰가 "결함을 찾지 못했다"로 끝나고 게이트가 통과시킨다 —
     * 실측으로 SWE-2 가 재현까지 한 결함 17개가 이렇게 사라졌다.
     *
     * 일부만 버려진 경우는 그대로 간다. 읽은 것이 있으면 리뷰는 성립한다.
     */
    if (parsed.candidates.length === 0 && parsed.rejected.length > 0) {
      throw new ReviewError(
        `${dimension}: 후보 ${parsed.rejected.length}개가 전부 스키마를 어겼다 — ` +
          `"결함 없음"으로 읽을 수 없다 (${parsed.rejected[0]?.reason.slice(0, 200) ?? ''})`,
      )
    }

    // 가드를 지난 출력만 남긴다 — 읽지 못한 출력을 다음 시도에 물려주면 안 된다.
    if (saved === undefined) saveDimensionResult(db, key, dimension, structured)

    // id 는 라인 번호를 쓰지 않으므로(ADR-0007) 같은 파일의 동일 스니펫을 두 번
    // 지적하거나 두 차원이 같은 category 로 같은 코드를 짚으면 id 가 겹친다.
    // 여기서 접지 않으면 출력에는 2개, DB(upsert)에는 1개가 되어 개수가 갈린다.
    const fresh: Finding[] = []
    for (const c of parsed.candidates) {
      const f = toFinding(c, { patchId: pid, dimension })
      if (byId.has(f.id)) continue
      byId.set(f.id, f)
      fresh.push(f)
    }
    req.onProgress?.({
      kind: 'dimension_done',
      dimension,
      findings: fresh.length,
      rejected: parsed.rejected.length,
      ...(parsed.clamped > 0 ? { clamped: parsed.clamped } : {}),
      ...(parsed.repaired > 0 ? { repaired: parsed.repaired } : {}),
    })

    // **파이프라이닝**: 이 차원이 끝나는 즉시 검증을 건다. 다른 차원이 아직
    // 돌고 있어도 세마포어에 빈 자리가 생기면 검증이 시작된다 (ADR-0004).
    if (verifyEnabled) {
      for (const f of fresh) {
        if (needsVerify(f)) {
          verifyTasks.push(settled(sem.run(async () => await verifyOne(f))))
        } else {
          survivors.push({
            ...f,
            provenance: {
              ...f.provenance,
              verifySkipped: `${f.severity} — 머지를 막는 ${verifyFloor} 미만이라 검증하지 않았다`,
            },
          })
        }
      }
    } else {
      survivors.push(...fresh)
    }
  }

  /** 워크스루 생성. 차원과 같은 세마포어를 쓴다 */
  const runWalkthrough = async (): Promise<void> => {
    const prompt = assembleSummaryPrompt(pack, req.config)
    // 요약이다 — 머지를 막는 판정이 아니므로 가벼운 모델로 충분하다.
    const result = await callClaude('워크스루', prompt, SUMMARY_OUTPUT_SCHEMA, undefined, true)
    const parsed = parseSummaryOutput(result.structuredOutput)
    if ('error' in parsed) {
      // 워크스루 실패가 리뷰를 막지 않는다 — finding 이 본체다.
      req.onProgress?.({ kind: 'walkthrough_done', sections: 0 })
      return
    }
    walkthroughData = parsed
    req.onProgress?.({ kind: 'walkthrough_done', sections: Object.keys(parsed).length })
  }

  try {
    // 차원을 병렬로 돌린다. 하나가 실패해도 나머지를 기다린 뒤 던진다 —
    // 즉시 던지면 아직 도는 claude 프로세스가 고아로 남는다.
    const dimSettled = await Promise.allSettled([
      ...(combined ? (['combined'] as const) : dimensions).map((d) =>
        sem.run(async () => await runDimension(d)),
      ),
      // 한 세션에서 함께 받았으면 따로 띄우지 않는다.
      ...(req.walkthrough === true && !foldWalkthrough
        ? [sem.run(async () => await runWalkthrough())]
        : []),
    ])
    // 검증은 차원 실행 중에 이미 시작되었다. 여기서 마무리만 기다린다.
    // 이미 `settled` 를 지났으므로 이 프로미스들은 **거부하지 않는다.**
    const verifySettled = await Promise.all(verifyTasks)

    const firstError = [...dimSettled, ...verifySettled].find(
      (r): r is PromiseRejectedResult => r.status === 'rejected',
    )
    if (firstError !== undefined) throw firstError.reason

    // 병렬 실행이라 완료 순서가 매번 다르다. 출력을 결정론적으로 만든다.
    const collected = [...survivors].sort(
      (a, b) =>
        (a.file < b.file ? -1 : a.file > b.file ? 1 : 0) ||
        a.lineStart - b.lineStart ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    )
    rejectedTotal = schemaRejected + verifyRejected

    // 차원 간 중복을 먼저 접는다 (ADR-0004 Stage 3). id 는 스니펫 해시라서
    // 두 차원이 같은 결함을 다른 스니펫으로 지적하면 둘 다 살아남는다 —
    // 실측으로 대시보드에 같은 off-by-one 이 두 번 뜨는 것을 확인했다.
    const { merged, mergedCount } = mergeAcrossDimensions(collected)
    if (mergedCount > 0) req.onProgress?.({ kind: 'merged', count: mergedCount })

    // 게시 게이트 (ADR-0009 §4). **게이트는 버리고 profile 은 재배치한다** —
    // 여기서 보류한 것은 워크스루의 접힌 섹션에도 나오지 않는다.
    const gated = applyGate(merged, {
      ...req.gate,
      // 검증을 껐으면 전부 PLAUSIBLE 이므로 PLAUSIBLE 보류를 적용할 수 없다.
      verificationRan: verifyEnabled,
    })
    finalFindings = gated.post
    heldFindings = gated.held
    /**
     * **게시되는 것 중에서** 센다. 병합·게이트 전 후보로 세면 게시 수보다 커져
     * `PLAUSIBLE -6` 이 찍혔다 (후보 9개 CONFIRMED · 게시 3개). 캐시 경로도
     * 저장된 게시분으로 세므로 이렇게 해야 두 경로가 같은 숫자를 낸다.
     */
    confirmed = finalFindings.filter((f) => f.verdict === 'CONFIRMED').length
    req.onProgress?.({ kind: 'gated', posted: gated.post.length, held: gated.held.length })

    // **보류도 저장한다.** 게이트는 확신이 낮다는 이유로 접는 것이지 틀렸다고
    // 판정한 것이 아니다 — 실제로 보류 2건이 전부 진짜 결함이었던 적이 있다
    // (plan.md P11). 저장하지 않으면 프로세스가 끝나는 순간 사라져서, 대시보드
    // 에서도 다음 실행에서도 볼 수 없다. `activeFindings` 가 `held_reason IS NULL`
    // 만 돌려주므로 게시 경로는 영향받지 않는다.
    saveFindings(db, [
      ...finalFindings.map((f) => findingToRow(f, review.id)),
      ...heldFindings.map((h) => ({ ...findingToRow(h.finding, review.id), heldReason: h.reason })),
    ])
    // 리뷰가 통째로 캐시되므로 차원별 출력은 더 필요 없다.
    clearDimensionResults(db, key)
    finishReview(db, review.id, {
      status: 'success',
      costUsdMicros: Math.round(usage.costUsd * 1_000_000),
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      cacheReadTokens: usage.cacheReadTokens,
      durationMs: Date.now() - started,
      // readiness confidence 의 근거. 기록하지 않으면 대시보드가 정적분석이
      // 실제로 돌았을 때도 "근거가 얕다"를 영구히 말한다.
      toolsRan: analysis?.ran.length ?? 0,
      heldCount: gated.held.length,
    })
  } catch (e) {
    // 실패한 리뷰는 `findReusable` 이 돌려주지 않으므로 재시도 대상으로 남는다.
    // **실패해도 usage 는 기록한다** — 실패 전에 완료된 차원은 실제로 돈을 썼다.
    // 비우면 DB 기반 비용 집계가 실제 지출을 0 으로 본다.
    finishReview(db, review.id, {
      /**
       * **한도는 실패가 아니다.** 기다리면 풀린다.
       *
       * `rate_limited` 는 스키마에도 승인 로직에도 이미 있었는데 **아무도
       * 설정하지 않아** 전부 `error` 로 기록됐다. 그래서 대시보드가 "리뷰가
       * 깨졌다"로 보이고, 승인 로직의 `hold('rate_limited')` 분기는 한 번도
       * 닿지 않았다.
       */
      // **데몬 종료로 끊긴 것도, 사람이 취소한 것도 실패가 아니다.**
      status:
        isShuttingDown() || controller.signal.aborted
          ? 'cancelled'
          : e instanceof ReviewError && e.code === 'rate-limited'
            ? 'rate_limited'
            : 'error',
      statusDetail: isShuttingDown()
        ? '데몬 종료로 중단 — 다음 실행이 다시 리뷰한다'
        : controller.signal.aborted
          ? '사람이 취소했다'
          : e instanceof Error
            ? e.message
            : String(e),
      costUsdMicros: Math.round(usage.costUsd * 1_000_000),
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      cacheReadTokens: usage.cacheReadTokens,
      durationMs: Date.now() - started,
    })
    // 취소는 어떤 오류로 끝났든 취소다 — 호출자가 코드로 가른다.
    const thrown = controller.signal.aborted && !isShuttingDown() ? cancelledError('리뷰') : e
    // 호출자도 지출을 알아야 한다. 예외에 usage 를 실어 보낸다.
    if (thrown instanceof ReviewError) thrown.usage = { ...usage }
    throw thrown
  } finally {
    untrackReview()
  }

  return {
    reviewId: review.id,
    patchId: pid,
    reviewKey: key,
    fromCache: false,
    files: files.map((f) => f.path),
    excluded,
    findings: finalFindings,
    held: heldFindings,
    rejectedCount: rejectedTotal,
    verifyRejectedCount: verifyRejected,
    confirmedCount: confirmed,
    usage,
    ...(walkthroughData !== undefined ? { walkthroughData } : {}),
    ...(Object.keys(extraOutputs).length > 0 ? { extraOutputs } : {}),
  }
}

/** `Finding` → DB 행. confidence 는 permille 정수로 저장된다 */
export function findingToRow(f: Finding, reviewId: number): NewFinding {
  return {
    id: f.id,
    reviewId,
    fingerprint: f.fingerprint,
    file: f.file,
    lineStart: f.lineStart,
    lineEnd: f.lineEnd,
    type: f.type,
    severity: f.severity,
    category: f.category,
    effortEffort: f.effort.effort,
    effortReward: f.effort.reward,
    confidence: Math.round(f.confidence * 1000),
    verdict: f.verdict,
    shortSummary: f.shortSummary,
    summary: f.summary,
    failureScenario: f.failureScenario,
    agentPrompt: f.agentPrompt,
    provenance: f.provenance,
    suggestedPatch: f.suggestedPatch ?? null,
    comment: f.comment ?? null,
    estimatedReviewMinutes: f.estimatedReviewMinutes ?? null,
    reachability: f.reachability ?? null,
    exploitability: f.exploitability ?? null,
  }
}

/** DB 행에서 필요한 컬럼만. drizzle 행 타입에 core 를 묶지 않는다 */
export type FindingRowLike = {
  id: string
  file: string
  lineStart: number
  lineEnd: number
  type: string
  severity: string
  category: string
  effortEffort: string
  effortReward: string
  confidence: number
  verdict: string
  shortSummary: string
  summary: string
  failureScenario: string
  agentPrompt: string
  /** 마이그레이션 8 이전 행에는 없다 */
  fingerprint?: string | null
  provenance: unknown
  suggestedPatch: string | null
  comment: string | null
  estimatedReviewMinutes: number | null
  reachability: string | null
  exploitability: string | null
}

/** DB 행 → `Finding` */
export function rowToFinding(r: FindingRowLike): Finding {
  const out: Finding = {
    id: r.id,
    // 마이그레이션 8 이전 행은 빈 문자열이다. **지어내지 않는다** — 스니펫을
    // 저장하지 않으므로 역산할 수 없고, 가짜 지문은 잘못된 수락 판정을 만든다.
    fingerprint: r.fingerprint ?? '',
    file: r.file,
    lineStart: r.lineStart,
    lineEnd: r.lineEnd,
    type: r.type as FindingType,
    severity: r.severity as Severity,
    category: r.category as Category,
    effort: {
      effort: r.effortEffort as 'low' | 'high',
      reward: r.effortReward as 'low' | 'high',
    },
    confidence: r.confidence / 1000,
    verdict: r.verdict as Finding['verdict'],
    shortSummary: r.shortSummary,
    summary: r.summary,
    failureScenario: r.failureScenario,
    agentPrompt: r.agentPrompt,
    provenance: (r.provenance ?? { dimension: 'unknown' }) as Finding['provenance'],
  }
  if (r.suggestedPatch !== null) out.suggestedPatch = r.suggestedPatch
  if (r.comment !== null) out.comment = r.comment
  if (r.estimatedReviewMinutes !== null) out.estimatedReviewMinutes = r.estimatedReviewMinutes
  // exactOptionalPropertyTypes: Finding['reachability'] 는 undefined 를 포함하므로
  // 그 타입으로 캐스팅하면 대입이 거부된다. 옵셔널이 아닌 유니온으로 좁힌다.
  if (r.reachability !== null) out.reachability = r.reachability as Reachability
  if (r.exploitability !== null) out.exploitability = r.exploitability as Exploitability
  return out
}

/**
 * 링크된 리포 컨텍스트를 모은다.
 *
 * 순서: 설정 읽기 → 로컬 체크아웃 찾기 → 볼 ref 정하기 → 바뀐 심볼로 grep →
 * **마스킹** → 텍스트.
 *
 * 마스킹을 빠뜨리면 안 된다. 여기서 읽는 것은 **다른 리포의 소스 줄**이고,
 * 그대로 모델 제공자로 나간다. "로컬"이 "아무것도 나가지 않는다"는 뜻이
 * 아니라는 원칙(ADR-0010 §4)이 링크 리포에도 똑같이 걸린다.
 */
async function collectLinkedContext(
  req: ReviewRequest,
  files: readonly FileDiff[],
): Promise<string | undefined> {
  const linked = req.config.knowledge_base?.linked_repositories ?? []
  if (linked.length === 0) return undefined

  const resolutions = await resolveLinkedRepos({
    repoRoot: req.cwd,
    selfRemote: req.repoId,
    ...(req.headBranch !== undefined ? { headBranch: req.headBranch } : {}),
    ...(req.prBody !== undefined ? { prBody: req.prBody } : {}),
    ...(req.linkedSearchDirs !== undefined ? { extraDirs: req.linkedSearchDirs } : {}),
    ...(req.linkLookups !== undefined
      ? { openPrFor: req.linkLookups.openPrFor, prInfo: req.linkLookups.prInfo }
      : {}),
    linked: linked
      .map((l) => ({
        repository: l.repository ?? '',
        ...(l.instructions !== undefined && l.instructions !== ''
          ? { instructions: l.instructions }
          : {}),
      }))
      .filter((l) => l.repository !== ''),
  })
  if (resolutions.length === 0) return undefined

  // 무엇을 봤는지 먼저 말한다. 스캔이 빈손이어도 이 줄은 남아야 한다.
  req.onProgress?.({ kind: 'linked', line: renderLinkInfo(resolutions).trim() })

  const symbols = changedSymbols(files)
  if (symbols.length === 0) return undefined

  const scans: UsageScan[] = []
  for (const r of resolutions) {
    const scan = await scanUsages(r, symbols)
    if (scan !== undefined) scans.push(scan)
  }
  const rendered = renderUsages(scans)
  if (rendered === '') return undefined

  // **모델로 나가기 직전에 마스킹한다.** 남의 리포 소스도 예외가 아니다.
  const { texts, hits } = maskAll([rendered])
  const line = formatMaskHits(hits)
  if (line !== undefined) {
    req.onProgress?.({ kind: 'masked', line: `링크 리포: ${line}` })
  }
  return texts[0]
}

/** 리비전 이름을 커밋 SHA 로 푼다. 못 풀면 `undefined` */
async function resolveRev(cwd: string, rev: string): Promise<string | undefined> {
  try {
    const out = await git(['rev-parse', '--verify', `${rev}^{commit}`], { cwd })
    const sha = out.trim()
    return /^[0-9a-f]{40}$/.test(sha) ? sha : undefined
  } catch {
    return undefined
  }
}
