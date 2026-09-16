/**
 * 미탐지 학습 (ADR-0008 §3).
 *
 * 조사 대상 4사는 전부 **오탐 줄이기만** 학습한다 — 무시된 코멘트를 룰로
 * 바꾸는 방향. 그러면 정밀도가 올라가면서 **탐지율이 조용히 떨어진다.**
 * 아무도 그 하락을 보지 못하는 것이 문제다.
 *
 * 그래서 반대 방향도 센다: **사람이 PR 에 지적했는데 우리가 못 잡은 것.**
 *
 * ⚠️ **정확도를 낮게 가정한다.** "사람 코멘트 ↔ 우리 finding" 매칭은
 * 휴리스틱이고 틀릴 수 있다. ADR-0008 이 정한 대로 **집계 지표로만 쓰고
 * 개별 룰을 자동 생성하는 근거로는 쓰지 않는다.**
 */

export type HumanComment = {
  id: number
  author: string
  body: string
  /** 인라인 코멘트만 가진다. 없으면 파일을 짚지 않은 것이다 */
  path?: string
  line?: number
  /** 답글인가. 답글은 새 지적이 아니라 대화다 */
  inReplyToId?: number
  authorIsBot?: boolean
}

export type OurFinding = {
  id: string
  file: string
  lineStart: number
  lineEnd: number
}

export type MissedInput = {
  comments: readonly HumanComment[]
  findings: readonly OurFinding[]
  /** 우리 봇 계정. 우리 코멘트를 사람 지적으로 세면 안 된다 */
  selfLogin: string
  /** PR 작성자. **자기 PR 에 남긴 메모는 리뷰 지적이 아니다** */
  prAuthor?: string
  /** 몇 줄까지 같은 곳으로 볼 것인가 */
  tolerance?: number
}

export type MissedHit = {
  commentId: number
  author: string
  path: string
  line: number
  /** 코멘트 앞부분. 나중에 사람이 훑어볼 수 있게 남긴다 */
  excerpt: string
}

export type MissedResult = {
  /** 우리가 못 잡은 것으로 보이는 지적 */
  missed: MissedHit[]
  /** 우리도 같은 곳을 짚은 것 */
  covered: number
  /**
   * 판정하지 못한 코멘트 수.
   *
   * 파일·라인이 없는 코멘트는 무엇을 가리키는지 알 수 없다. **미탐지로
   * 세지 않는다** — 그러면 "좋은 PR 이네요" 한 줄이 탐지 실패로 기록된다.
   */
  unanchored: number
}

/** 기본 허용 오차. 사람은 지적하려는 줄의 바로 위아래를 짚는 일이 흔하다 */
export const DEFAULT_TOLERANCE = 3

/**
 * 사람이 짚었는데 우리가 안 짚은 곳을 찾는다.
 *
 * 세는 것을 좁게 잡는다. 아래는 전부 **제외**한다:
 * - 우리 코멘트 · 다른 봇 코멘트
 * - 답글 (새 지적이 아니라 대화다)
 * - PR 작성자 본인의 코멘트 (자기 메모지 리뷰가 아니다)
 * - 파일·라인이 없는 코멘트 (무엇을 가리키는지 모른다)
 *
 * 넓게 잡으면 숫자는 커지지만 그 숫자가 아무 뜻도 없게 된다.
 */
export function detectMissed(input: MissedInput): MissedResult {
  const tolerance = input.tolerance ?? DEFAULT_TOLERANCE
  const missed: MissedHit[] = []
  let covered = 0
  let unanchored = 0

  for (const c of input.comments) {
    if (c.author === input.selfLogin) continue
    if (c.authorIsBot === true) continue
    // **답글은 새 지적이 아니다.** 우리 지적에 달린 답글까지 세면 우리가
    // 잡은 것을 못 잡았다고 기록하게 된다.
    if (c.inReplyToId !== undefined) continue
    if (input.prAuthor !== undefined && c.author === input.prAuthor) continue

    if (c.path === undefined || c.line === undefined) {
      unanchored += 1
      continue
    }

    const hit = input.findings.some(
      (f) =>
        samePath(f.file, c.path ?? '') &&
        (c.line ?? 0) >= f.lineStart - tolerance &&
        (c.line ?? 0) <= f.lineEnd + tolerance,
    )
    if (hit) {
      covered += 1
      continue
    }
    missed.push({
      commentId: c.id,
      author: c.author,
      path: c.path,
      line: c.line,
      excerpt: c.body.trim().replace(/\s+/g, ' ').slice(0, 200),
    })
  }

  return { missed, covered, unanchored }
}

function samePath(a: string, b: string): boolean {
  return a.replace(/^\.\/+/, '') === b.replace(/^\.\/+/, '')
}

export type DetectionRate = {
  /** 사람이 짚은 곳 중 우리도 짚은 비율. 판정 가능한 것만 분모다 */
  percent?: number
  covered: number
  missed: number
  /** 판정하지 못한 수. **분모에서 뺀다** */
  unanchored: number
  /** 표시해도 되나. 표본이 적으면 비율이 잡음이다 */
  reportable: boolean
  note: string
}

/** 비율을 표시할 최소 표본. 이보다 적으면 퍼센트가 잡음이다 */
export const MIN_SAMPLE = 10

/**
 * 탐지율.
 *
 * **표본이 적으면 퍼센트를 내지 않는다.** n=3 에서 "탐지율 67%" 는 정보가
 * 아니라 잡음이고, 그 숫자를 보고 프롬프트를 고치면 노이즈를 쫓는 것이다.
 */
export function detectionRate(r: MissedResult): DetectionRate {
  const judged = r.covered + r.missed.length
  const reportable = judged >= MIN_SAMPLE
  return {
    ...(judged > 0 ? { percent: Math.round((r.covered / judged) * 100) } : {}),
    covered: r.covered,
    missed: r.missed.length,
    unanchored: r.unanchored,
    reportable,
    note: reportable
      ? '사람 코멘트와의 매칭은 휴리스틱이다 — 집계 신호로만 쓴다'
      : `표본이 ${judged}건이라 비율을 신뢰할 수 없다 (최소 ${MIN_SAMPLE}건)`,
  }
}
