import { maskSecrets } from '@veriqo/core'
import type { LearningRow } from '@veriqo/store'

/**
 * learning 레코드와 적용 규칙 (ADR-0008).
 *
 * 여기 있는 것은 **판단만**이다 — 저장은 `@veriqo/store`, 생성 경로는
 * `chat.ts`·`import.ts` 가 한다.
 */

/** 어디서 왔나. 대시보드 상세와 CSV 내보내기가 쓴다 */
export const LEARNING_SOURCES = ['chat', 'file', 'csv', 'auto'] as const
export type LearningSource = (typeof LEARNING_SOURCES)[number]

export const LEARNING_SCOPES = ['auto', 'local', 'global'] as const
export type LearningScope = (typeof LEARNING_SCOPES)[number]

export const LEARNING_STATUSES = ['pending', 'approved', 'rejected'] as const
export type LearningStatus = (typeof LEARNING_STATUSES)[number]

/** 실제로 적용될 때의 스코프. `auto` 는 여기까지 오지 않는다 */
export type ResolvedScope = 'local' | 'global'

export type Learning = {
  id: number
  repoId: string
  /** 자격증명이 타입 마커로 치환된 상태다 */
  text: string
  scope: LearningScope
  status: LearningStatus
  source: LearningSource
  createdBy?: string
  /** 이 learning 이 걸리는 파일 패턴. 없으면 리포 전체 */
  filePattern?: string
  /** 어느 PR 에서 만들어졌나. **출처는 머지 후에도 남긴다** */
  sourcePrNumber?: number
  /** 아직 그 PR 에만 적용되나. 머지되면 false 가 된다 */
  prScoped: boolean
  evidenceCount: number
  usageCount: number
  lastUsedAt?: number
  approvedAt?: number
  createdAt: number
  updatedAt: number
}

/**
 * `auto` 스코프를 실제 스코프로 푼다 (ADR-0008).
 *
 * **공개 리포는 local, 비공개는 global.** 뒤집어 보이지만 이유가 있다 —
 * 공개 리포의 규약은 그 프로젝트 것이고 내 다른 작업에 끌고 갈 이유가 없다.
 * 비공개 리포는 대개 내 것이거나 한 조직 것이라 규약이 이어진다.
 */
export function resolveLearningScope(
  scope: LearningScope,
  ctx: { repoPrivate: boolean | undefined },
): { scope: ResolvedScope; why?: string } {
  if (scope !== 'auto') return { scope }
  if (ctx.repoPrivate === undefined) {
    // **모르면 좁은 쪽이다.** 전역으로 새면 관계없는 리포의 리뷰가 바뀌고,
    // 사용자는 왜 그런지 찾을 수 없다.
    return { scope: 'local', why: '리포 공개 여부를 몰라 local 로 둔다' }
  }
  return { scope: ctx.repoPrivate ? 'global' : 'local' }
}

/**
 * 파일 패턴 정규화 (ADR-0008).
 *
 * `./src/a.ts` · `/src/a.ts` · `src\a.ts` 가 전부 같은 것을 가리켜야 한다.
 * **설정 없이 동작해야 한다** — 사용자가 경로를 어떻게 쓰든 맞아야지,
 * 안 맞는 이유를 찾게 만들면 안 된다.
 */
export function normalizeFilePattern(raw: string): string {
  return raw
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '')
    .replace(/^\/+/, '')
}

/**
 * 승인 시각 (ADR-0008 `approval_delay`).
 *
 * `0` 이 기본이고 **즉시 적용**이다. 1~30 은 그만큼 기다렸다가 자동 승인되며,
 * 그 전에 사람이 거부하면 승인되지 않는다.
 */
export const MAX_APPROVAL_DELAY_DAYS = 30
const DAY_SECONDS = 86_400

export function autoApproveAt(createdAt: number, delayDays: number): number {
  const d = Math.min(Math.max(Math.trunc(delayDays), 0), MAX_APPROVAL_DELAY_DAYS)
  return createdAt + d * DAY_SECONDS
}

export type ApplicabilityInput = {
  learning: Learning
  /** 지금 리뷰 중인 PR. 소스 PR 스코핑이 이것을 본다 */
  prNumber?: number
  /** 지금 리뷰 중인 파일들. 패턴이 있으면 하나는 맞아야 한다 */
  files?: readonly string[]
  /** 초 단위. 자동 승인 계산에 쓴다 */
  now: number
  /** 설정의 `learnings.approval_delay` */
  approvalDelayDays: number
}

export type Applicability = { apply: true } | { apply: false; reason: string }

/**
 * 이 learning 을 지금 리뷰에 쓸 것인가.
 *
 * 막는 이유를 **문자열로 돌려준다.** "왜 내 learning 이 안 먹나"가
 * CodeRabbit 사용자의 흔한 질문이고, 그때 답할 것이 있어야 한다.
 */
export function isApplicable(input: ApplicabilityInput): Applicability {
  const l = input.learning

  if (l.status === 'rejected') return { apply: false, reason: '거부된 learning 이다' }
  if (l.status === 'pending') {
    const at = autoApproveAt(l.createdAt, input.approvalDelayDays)
    if (input.now < at) {
      const left = Math.ceil((at - input.now) / DAY_SECONDS)
      return { apply: false, reason: `승인 대기 중이다 — 약 ${left}일 남았다` }
    }
    // 대기 기간이 지났으면 자동 승인된 것으로 본다. 거부는 위에서 걸렀다.
  }

  // **소스 PR 스코핑** — 열린 PR 에서 만든 learning 은 머지 전까지 그 PR 에만
  // 적용된다. 다른 PR 에 새면 리뷰 중에 만든 임시 규약이 전역 규칙이 된다.
  if (l.prScoped && l.sourcePrNumber !== undefined) {
    if (input.prNumber === undefined) {
      return { apply: false, reason: `PR #${l.sourcePrNumber} 에서 만들어 아직 그 PR 에만 쓴다` }
    }
    if (input.prNumber !== l.sourcePrNumber) {
      return {
        apply: false,
        reason: `PR #${l.sourcePrNumber} 에서 만들어 아직 그 PR 에만 쓴다 (머지되면 리포 전역)`,
      }
    }
  }

  if (l.filePattern !== undefined && l.filePattern.trim() !== '') {
    const files = input.files
    if (files === undefined) {
      // **모르면 적용하지 않는다.** 파일을 모르는 채로 파일 한정 규칙을 쓰면
      // 관계없는 곳에 적용된다.
      return { apply: false, reason: `\`${l.filePattern}\` 한정인데 대상 파일을 모른다` }
    }
    if (!files.some((f) => matchesFilePattern(l.filePattern ?? '', f))) {
      return { apply: false, reason: `\`${l.filePattern}\` 에 맞는 파일이 이 변경에 없다` }
    }
  }

  return { apply: true }
}

/**
 * 파일 패턴 매칭.
 *
 * 글로브가 아니라 **경로 조각·확장자 매칭**이다. learning 의 파일 패턴은
 * 사용자가 대화 중에 적은 것이라 `src/auth/session.ts` 같은 실제 경로이거나
 * `*.ts` 같은 느슨한 표현이다 — 둘 다 받는다.
 */
export function matchesFilePattern(pattern: string, filePath: string): boolean {
  const p = normalizeFilePattern(pattern)
  const f = normalizeFilePattern(filePath)
  if (p === '') return false
  if (p === f) return true

  // `*.ts` · `**/*.ts` 형태는 확장자만 본다.
  const ext = /^\*{1,2}(?:\/\*)?(\.[A-Za-z0-9.]+)$/.exec(p)
  if (ext?.[1] !== undefined) return f.endsWith(ext[1])

  // 디렉터리 접두어. `src/auth` 가 `src/auth/session.ts` 에 걸린다.
  if (f.startsWith(`${p.replace(/\/+$/, '')}/`)) return true

  // 파일 이름만 적은 경우. `session.ts` 가 `src/auth/session.ts` 에 걸린다.
  if (!p.includes('/') && f.endsWith(`/${p}`)) return true

  return false
}

/**
 * DB 행을 `Learning` 으로.
 *
 * SQLite 는 없는 값을 `null` 로 주고 우리 타입은 `undefined` 를 쓴다.
 * **둘을 섞으면 `exactOptionalPropertyTypes` 아래서 조용히 어긋난다** —
 * `filePattern: null` 은 "패턴 없음"이 아니라 "패턴이 null 이라는 값"이 된다.
 */
export function rowToLearning(r: LearningRow): Learning {
  return {
    id: r.id,
    repoId: r.repoId,
    text: r.text,
    scope: r.scope,
    status: r.status,
    source: r.source,
    prScoped: r.prScoped,
    evidenceCount: r.evidenceCount,
    usageCount: r.usageCount,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    ...(r.createdBy !== null ? { createdBy: r.createdBy } : {}),
    ...(r.filePattern !== null ? { filePattern: r.filePattern } : {}),
    ...(r.sourcePrNumber !== null ? { sourcePrNumber: r.sourcePrNumber } : {}),
    ...(r.lastUsedAt !== null ? { lastUsedAt: r.lastUsedAt } : {}),
    ...(r.approvedAt !== null ? { approvedAt: r.approvedAt } : {}),
  }
}

/** 설정에서 learnings 관련 값을 읽는다 (ADR-0006 · ADR-0008) */
export type KnowledgeConfig = {
  knowledge_base?: {
    opt_out?: boolean
    learnings?: { scope?: LearningScope; approval_delay?: number }
  }
}

/** `learnings.approval_delay`. 없으면 0 — **기본이 즉시다** */
export function approvalDelayOf(config: KnowledgeConfig): number {
  const raw = config.knowledge_base?.learnings?.approval_delay
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : 0
}

/** `learnings.scope`. 없으면 `auto` */
export function configuredScope(config: KnowledgeConfig): LearningScope {
  return config.knowledge_base?.learnings?.scope ?? 'auto'
}

/**
 * `knowledge_base.opt_out` — 전체 KB 를 끈다.
 *
 * **무상태 소스는 계속 동작한다** (ADR-0008) — code guidelines·웹 검색은
 * 저장된 지식이 아니므로 끌 대상이 아니다. 끄는 것은 learnings 뿐이다.
 */
export function isOptedOut(config: KnowledgeConfig): boolean {
  return config.knowledge_base?.opt_out === true
}

/**
 * 저장 전 정리.
 *
 * **쓰기 시점에만 마스킹한다** (ADR-0008) — 기존 데이터를 백필하지 않는다.
 * 백필하면 사용자가 손으로 고쳐 둔 텍스트까지 바뀐다.
 *
 * `allowUnquoted` 를 켜지 않는 것이 중요하다. learning 은 산문이라 따옴표
 * 없는 값이 널려 있고, 켜면 "토큰은 반드시 헤더로 보낸다" 같은 **일반
 * 가이던스가 통째로 가려진다.**
 */
export function sanitizeLearningText(raw: string): { text: string; masked: string[] } {
  const r = maskSecrets(raw.trim())
  return { text: r.text, masked: r.hits.map((h) => h.kind) }
}
