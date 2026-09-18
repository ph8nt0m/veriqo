import type { Category, Finding, Severity } from '../finding.js'
import { severityRank } from '../finding.js'

/**
 * 게시 게이트 — 노이즈 억제 4계층 (ADR-0009).
 *
 * 앞 계층이 뒤 계층보다 항상 저렴하다. 여기는 **4계층**이다:
 * 1 입력 제한(경로 필터·파일 한도) → 2 생성 제약(`failureScenario` 필수)
 * → 3 적대적 검증(REJECTED 폐기) → **4 게시 게이트** → 5 시간 감쇠(P15)
 *
 * **기본값은 조용한 쪽이다.** 조사에서 "기본 설정이 수다스러워서 튜닝해야 함"이
 * 공통 불만이었다. 탐지율이 아쉬운 사용자는 올릴 수 있지만, 노이즈에 질린
 * 사용자는 이미 떠난다.
 *
 * 게이트는 **버린다**. profile 은 **재배치한다**(ADR-0009 · walkthrough.ts).
 * 둘을 섞지 않는다 — 버린 것은 접힌 섹션에도 나오지 않는다.
 */

/** 1 관대 · 2 기본 · 3 엄격 */
export type Strictness = 1 | 2 | 3

export const DEFAULT_STRICTNESS: Strictness = 2
export const DEFAULT_MIN_CONFIDENCE = 0.7

export type GateConfig = {
  strictness?: Strictness
  /** 0..1. 이보다 확신이 낮으면 보류 */
  minConfidence?: number
  /** 이 severity 미만은 보류 */
  minSeverity?: Severity
  /**
   * `PLAUSIBLE` 을 보류할지. strictness 에서 파생되지만 명시로 덮을 수 있다.
   *
   * **검증이 돌지 않았으면 강제로 false 다.** 검증 없이는 모든 finding 이
   * PLAUSIBLE 이므로, 보류하면 아무것도 게시되지 않는다 — 조용한 게 아니라 고장이다.
   */
  holdPlausible?: boolean
  /** 적대적 검증이 실제로 돌았나 */
  verificationRan?: boolean
  /** 사용자가 무시한 finding id */
  dismissed?: ReadonlySet<string>
  /**
   * 카테고리별 확신 감쇠량 (ADR-0008 §5).
   *
   * 반복 무시되는 카테고리를 조용하게 만든다. **finding 을 없애지 않고**
   * 확신만 낮춘다 — 보류 목록에 남아 `--all` 로 볼 수 있어야 한다.
   */
  decay?: ReadonlyMap<Category, number>
}

/** strictness 가 정하는 기본 임계값 */
export function thresholdsFor(strictness: Strictness): {
  minSeverity: Severity
  holdPlausible: boolean
} {
  switch (strictness) {
    case 1:
      // 관대: 확신만 보고 거의 다 게시한다
      return { minSeverity: 'info', holdPlausible: false }
    case 3:
      // 엄격: major 이상 + 확정된 것만
      return { minSeverity: 'major', holdPlausible: true }
    default:
      // 기본: trivial·info 는 보류, PLAUSIBLE 보류
      return { minSeverity: 'minor', holdPlausible: true }
  }
}

export type HeldFinding = { finding: Finding; reason: string }

export type GateResult = {
  /** 게시할 것 */
  post: Finding[]
  /** 보류한 것과 이유. 버리지만 **왜 버렸는지는 남긴다** */
  held: HeldFinding[]
}

/**
 * 감쇠를 반영한 확신.
 *
 * **바닥을 둔다.** 0 까지 내리면 그 카테고리가 영구히 침묵하고, 무시가 잦았던
 * 영역에서 진짜 critical 이 나와도 못 보게 된다 (ADR-0008 §5).
 */
export const DECAY_CONFIDENCE_FLOOR = 0.6

function decayedFor(f: Finding, decay: GateConfig['decay']): number {
  const amount = decay?.get(f.category)
  if (amount === undefined) return f.confidence
  return Math.max(DECAY_CONFIDENCE_FLOOR, f.confidence - amount)
}

/**
 * 게이트를 적용한다.
 *
 * 판정 순서를 고정한다 — 이유 문자열이 결과에 들어가므로 같은 입력이 같은
 * 이유를 내야 한다. 가장 구체적인 사유를 먼저 본다.
 */
export function applyGate(findings: readonly Finding[], config: GateConfig = {}): GateResult {
  const strictness = config.strictness ?? DEFAULT_STRICTNESS
  const derived = thresholdsFor(strictness)
  const minConfidence = config.minConfidence ?? DEFAULT_MIN_CONFIDENCE
  const minSeverity = config.minSeverity ?? derived.minSeverity
  // 검증이 돌지 않았으면 PLAUSIBLE 보류는 의미가 없다 — 전부 PLAUSIBLE 이다.
  const holdPlausible =
    config.verificationRan === false ? false : (config.holdPlausible ?? derived.holdPlausible)

  const post: Finding[] = []
  const held: HeldFinding[] = []

  for (const f of findings) {
    if (config.dismissed?.has(f.id) === true) {
      held.push({ finding: f, reason: '사용자가 무시한 finding' })
      continue
    }
    if (severityRank(f.severity) < severityRank(minSeverity)) {
      held.push({
        finding: f,
        reason: `severity ${f.severity} 가 임계 ${minSeverity} 미만 (strictness ${strictness})`,
      })
      continue
    }
    // 감쇠를 확신에 먼저 반영한다. **finding 의 값을 고치지 않는다** —
    // 저장·표시되는 확신은 모델이 말한 것이어야 하고, 감쇠는 게시 판단에만 쓴다.
    const effective = decayedFor(f, config.decay)
    if (effective < minConfidence) {
      held.push({
        finding: f,
        reason:
          effective === f.confidence
            ? `확신 ${Math.round(f.confidence * 100)}% 가 임계 ${Math.round(minConfidence * 100)}% 미만`
            : `확신 ${Math.round(f.confidence * 100)}% 를 반복 무시로 ${Math.round(effective * 100)}% 로 낮췄다 — 임계 ${Math.round(minConfidence * 100)}% 미만`,
      })
      continue
    }
    // 정책으로 검증하지 않은 것은 "확정하지 못했다"가 아니다 — 보류 사유가 아니다.
    if (holdPlausible && f.verdict === 'PLAUSIBLE' && f.provenance.verifySkipped === undefined) {
      held.push({
        finding: f,
        reason: '검증이 실행 경로를 확정하지 못했다 (PLAUSIBLE)',
      })
      continue
    }
    post.push(f)
  }
  return { post, held }
}

/**
 * 차원 간 중복 병합 (ADR-0004 Stage 3).
 *
 * `findingId` 는 스니펫 해시를 쓰므로, 두 차원이 **같은 결함을 다른 스니펫으로**
 * 지적하면 id 가 달라 중복이 살아남는다. 실측으로 확인했다: correctness 와
 * security 가 같은 off-by-one 을 각각 보고해 대시보드에 두 번 떴다.
 *
 * 보수적으로 병합한다 — 애매하면 남긴다. 진짜 별개 결함을 합치면 하나를 잃는다:
 * - 같은 파일
 * - 라인 범위가 겹친다
 * - 같은 category
 *
 * 남기는 쪽은 **확신이 높은 것**이고, 병합된 차원을 provenance 에 기록한다 —
 * 어느 차원이 찾았는지를 잃으면 차원별 정밀도를 측정할 수 없다.
 */
export function mergeAcrossDimensions(findings: readonly Finding[]): {
  merged: Finding[]
  mergedCount: number
} {
  const kept: Finding[] = []
  let mergedCount = 0

  for (const f of findings) {
    const dup = kept.findIndex(
      (k) =>
        k.file === f.file &&
        k.category === f.category &&
        // 범위가 겹치는가
        k.lineEnd >= f.lineStart &&
        k.lineStart <= f.lineEnd,
    )
    if (dup === -1) {
      kept.push(f)
      continue
    }
    mergedCount += 1
    const existing = kept[dup]
    if (existing === undefined) continue
    // 확신이 높은 쪽을 남기고, 어느 차원들이 같은 것을 봤는지 기록한다.
    const winner = f.confidence > existing.confidence ? f : existing
    const loser = winner === f ? existing : f
    const dimensions = [
      ...new Set([winner.provenance.dimension, loser.provenance.dimension]),
    ].sort()
    kept[dup] = {
      ...winner,
      provenance: { ...winner.provenance, dimension: dimensions.join('+') },
      // 두 차원이 독립적으로 같은 결함을 봤다면 신호가 더 강하다.
      confidence: Math.max(winner.confidence, loser.confidence),
    }
  }
  return { merged: kept, mergedCount }
}

/** 문서·락파일만 바뀐 변경은 리뷰할 것이 없다 */
const DOC_EXTENSIONS = ['.md', '.markdown', '.mdx', '.txt', '.rst', '.adoc']
const LOCKFILES = [
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
  'Cargo.lock',
  'poetry.lock',
  'Gemfile.lock',
  'composer.lock',
  'go.sum',
  'uv.lock',
]

function isDoc(path: string): boolean {
  const lower = path.toLowerCase()
  return DOC_EXTENSIONS.some((e) => lower.endsWith(e))
}

function isLockfile(path: string): boolean {
  const name = path.split('/').pop() ?? path
  return LOCKFILES.includes(name)
}

/**
 * 리뷰를 아예 건너뛸 이유. 없으면 undefined.
 *
 * **조용히 건너뛰지 않는다** — 이유를 돌려주고 호출자가 사용자에게 알린다.
 * 리뷰가 안 돈 것과 결함이 없는 것은 다르다 (ADR-0020 런 결과 5상태).
 */
export function skipReason(paths: readonly string[]): string | undefined {
  if (paths.length === 0) return '변경된 파일이 없다'
  if (paths.every(isDoc)) return '문서만 변경되었다'
  if (paths.every(isLockfile)) return '락파일만 변경되었다'
  if (paths.every((p) => isDoc(p) || isLockfile(p))) return '문서와 락파일만 변경되었다'
  return undefined
}

/** 봇 작성자. 봇 PR 은 기본적으로 리뷰하지 않는다 */
const BOT_SUFFIXES = ['[bot]', '-bot']
const BOT_LOGINS = ['dependabot', 'renovate', 'github-actions', 'snyk-bot', 'greenkeeper']

export function isBotAuthor(login: string): boolean {
  const l = login.toLowerCase()
  if (BOT_SUFFIXES.some((s) => l.endsWith(s))) return true
  return BOT_LOGINS.some((b) => l === b || l.startsWith(`${b}[`))
}

/** 보류 사유를 사람이 읽는 줄로. 왜 조용한지 설명할 수 있어야 한다 */
export function formatHeld(held: readonly HeldFinding[]): string[] {
  return held.map(
    (h) => `${h.finding.file}:${h.finding.lineStart} ${h.finding.shortSummary} — ${h.reason}`,
  )
}
