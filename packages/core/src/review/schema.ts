import { Ajv } from 'ajv'
import {
  adjustSeverity,
  CATEGORIES,
  type Category,
  type Effort,
  EXPLOITABILITY,
  type Exploitability,
  FINDING_TYPES,
  type Finding,
  type FindingType,
  findingFingerprint,
  findingId,
  REACHABILITY,
  type Reachability,
  SEVERITIES,
  type Severity,
} from '../finding.js'

/**
 * 리뷰어가 내놓는 후보 finding (ADR-0007).
 *
 * `Finding` 과 다르다 — 모델이 정할 수 없는 것은 빼 놓았다:
 * - `id`: patchId 로 우리가 계산한다 (모델이 만들면 안정성이 없다)
 * - `verdict`: 적대적 검증 단계가 채운다 (ADR-0004 Stage 2)
 * - `provenance.dimension`: 어느 차원을 돌렸는지는 우리가 안다
 */
export type CandidateFinding = {
  file: string
  lineStart: number
  lineEnd: number
  /**
   * 문제가 되는 코드 원문. `findingId` 의 입력이다.
   *
   * 라인 번호 대신 이것으로 id 를 만들기 때문에 필수다 — 주변 편집으로 라인이
   * 밀려도 같은 finding 으로 인식된다.
   */
  snippet: string
  type: FindingType
  severity: Severity
  category: Category
  effort: Effort
  confidence: number
  shortSummary: string
  summary: string
  /** 필수. 이걸 못 쓰면 finding 자체가 생성되지 않는다 */
  failureScenario: string
  agentPrompt: string
  suggestedPatch?: string
  comment?: string
  estimatedReviewMinutes?: number
  ruleSource?: string
  linterSource?: string
  reachability?: Reachability
  exploitability?: Exploitability
}

export type ReviewOutput = { findings: CandidateFinding[] }

/**
 * `--json-schema` 로 넘기는 스키마.
 *
 * **인라인 JSON 으로 전달된다** (파일 경로가 아니다 — ADR-0001 P4 실측).
 * enum 은 `finding.ts` 의 배열에서 그대로 가져온다. 하드코딩하면 갈린다.
 */
export const REVIEW_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['findings'],
  properties: {
    findings: {
      type: 'array',
      description: '결함이 없으면 빈 배열. 억지로 채우지 마라.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'file',
          'lineStart',
          'lineEnd',
          'snippet',
          'type',
          'severity',
          'category',
          'effort',
          'confidence',
          'shortSummary',
          'summary',
          'failureScenario',
          'agentPrompt',
        ],
        properties: {
          file: { type: 'string', description: '리포 루트 기준 상대 경로' },
          lineStart: { type: 'integer', minimum: 1 },
          lineEnd: { type: 'integer', minimum: 1 },
          snippet: {
            type: 'string',
            minLength: 1,
            description: '문제가 되는 코드 원문 그대로. 재작성하지 마라.',
          },
          type: { type: 'string', enum: [...FINDING_TYPES] },
          severity: { type: 'string', enum: [...SEVERITIES] },
          category: { type: 'string', enum: [...CATEGORIES] },
          effort: {
            type: 'object',
            additionalProperties: false,
            required: ['effort', 'reward'],
            description: '수정 비용과 이득. severity 사다리가 아니라 2×2 매트릭스다.',
            properties: {
              effort: { type: 'string', enum: ['low', 'high'] },
              reward: { type: 'string', enum: ['low', 'high'] },
            },
          },
          confidence: { type: 'number', minimum: 0, maximum: 1 },
          shortSummary: { type: 'string', minLength: 1, maxLength: 60 },
          summary: { type: 'string', minLength: 1 },
          failureScenario: {
            type: 'string',
            minLength: 1,
            description:
              '구체적 입력·상태 → 잘못된 출력·크래시. 이걸 쓸 수 없으면 이 finding 을 내지 마라.',
          },
          agentPrompt: {
            type: 'string',
            minLength: 1,
            description: '수정을 수행할 에이전트에게 주는 지시문',
          },
          suggestedPatch: { type: 'string', description: '통합 diff. 확실할 때만' },
          comment: { type: 'string' },
          estimatedReviewMinutes: { type: 'number', minimum: 0 },
          ruleSource: { type: 'string', description: '예: CLAUDE.md:44' },
          linterSource: { type: 'string', description: '예: eslint:no-floating-promises' },
          reachability: {
            type: 'string',
            enum: [...REACHABILITY],
            // **`external` 은 severity 를 그대로 두고 나머지는 깎는다** —
            // 그래서 조건을 안 적으면 모델이 전부 external 로 올린다 (ADR-0021).
            description:
              '`external` 은 **명명된 public API·프레임워크 진입점에서 시작해 sink 에서 끝나는, 소스에서 확인된 완전한 호출자 체인**이 있을 때만 쓴다. ' +
              '한 칸이라도 추론이면 `unknown` 이다. 불완전·모호·휴리스틱 증거는 external 을 성립시키지 못한다. ' +
              '`unknown` 은 severity 를 깎지 않으므로, 모르면 `unknown` 을 쓰는 것이 안전하다.',
          },
          exploitability: {
            type: 'string',
            enum: [...EXPLOITABILITY],
            description:
              '도달 가능하다면 실제로 악용 가능한가. `theoretical` 과 `difficult` 는 severity 를 깎으므로 **근거가 있을 때만** 쓴다. 모르면 `unknown`.',
          },
        },
      },
    },
  },
} as const

// 제약 디코딩이 스키마를 100% 지키지 못하는 경우를 우리가 다시 막는다.
// coerceTypes 를 쓰지 않는다 — "3" 이 3 으로 조용히 통과하면 안 된다.
const ajv = new Ajv({ allErrors: true, strict: false })
const validate = ajv.compile<ReviewOutput>(REVIEW_OUTPUT_SCHEMA)

export type RejectedCandidate = {
  /** 스키마 위반 내용 */
  reason: string
  raw: unknown
}

export type ParsedOutput = {
  candidates: CandidateFinding[]
  /** 스키마를 어긴 것들. 버리지 않고 기록한다 — 정밀도 통계의 입력이다 (ADR-0009) */
  rejected: RejectedCandidate[]
  /** 글자 수 상한에 맞춰 자른 필드 수. 관측용 — 조용히 자르지 않는다 */
  clamped: number
}

/** 스키마가 정한 글자 수 상한 (`필드 → 최대 길이`) */
const MAX_LENGTHS: ReadonlyArray<[string, number]> = Object.entries(
  REVIEW_OUTPUT_SCHEMA.properties.findings.items.properties as Record<string, unknown>,
).flatMap(([field, spec]) => {
  const max = (spec as { type?: unknown; maxLength?: unknown }).maxLength
  return typeof max === 'number' ? [[field, max] as [string, number]] : []
})

/**
 * 글자 수 상한만 넘긴 문자열을 **잘라서 살린다.**
 *
 * 실측 (2026-09-21, acme-infra#132): 모델이 결함 하나를 찾았는데 `shortSummary`
 * 가 60자를 넘겨서 그 후보가 버려졌고, 후보가 그것뿐이라 리뷰 전체가 실패했다 —
 * 14.4분을 쓰고 결과를 통째로 버렸다.
 *
 * **자르는 것은 판정이 아니다.** severity·confidence 처럼 빠진 판정 필드는 여전히
 * 채우지 않는다(지어낸 판정이 게이트를 움직인다). 반면 요약 문장의 길이는 표시
 * 문제이고, 줄인다고 무엇이 결함인지가 달라지지 않는다. 자른 수는 세어 올린다.
 */
export function clampToSchema(item: unknown): { value: unknown; clamped: number } {
  if (item === null || typeof item !== 'object' || Array.isArray(item)) {
    return { value: item, clamped: 0 }
  }
  const o = { ...(item as Record<string, unknown>) }
  let clamped = 0
  for (const [field, max] of MAX_LENGTHS) {
    const v = o[field]
    if (typeof v !== 'string' || v.length <= max) continue
    // 잘렸다는 것이 보이게 말줄임표를 넣는다.
    o[field] = `${v.slice(0, Math.max(1, max - 1)).trimEnd()}…`
    clamped += 1
  }
  return { value: o, clamped }
}

/**
 * `result.structured_output` 을 검증해 후보와 거부 목록으로 나눈다.
 *
 * finding **하나가** 스키마를 어겨도 나머지는 살린다. 전부 버리면 리뷰 한 번이
 * 통째로 날아가고, 전부 통과시키면 `failureScenario` 게이트가 무의미해진다.
 */
export function parseReviewOutput(raw: unknown): ParsedOutput {
  if (validate(raw)) return { candidates: raw.findings, rejected: [], clamped: 0 }

  // 최상위 구조가 깨졌으면 살릴 게 없다.
  const top = raw as { findings?: unknown } | null
  if (typeof top !== 'object' || top === null || !Array.isArray(top.findings)) {
    return {
      candidates: [],
      rejected: [{ reason: ajv.errorsText(validate.errors, { separator: '; ' }), raw }],
      clamped: 0,
    }
  }

  // finding 단위로 다시 검사해 살릴 수 있는 것을 건진다.
  const candidates: CandidateFinding[] = []
  const rejected: RejectedCandidate[] = []
  let clamped = 0
  for (const item of top.findings) {
    // 길이만 넘긴 것은 잘라서 살린다 — 판정이 아니라 다듬기다.
    const fixed = clampToSchema(item)
    if (validate({ findings: [fixed.value] })) {
      candidates.push(fixed.value as CandidateFinding)
      clamped += fixed.clamped
    } else {
      rejected.push({
        reason: ajv.errorsText(validate.errors, { separator: '; ' }),
        raw: item,
      })
    }
  }
  return { candidates, rejected, clamped }
}

export type FindingContext = {
  patchId: string
  dimension: string
}

/** 후보를 정본 `Finding` 으로 승격한다. id 와 severity 조정을 여기서 한다. */
export function toFinding(c: CandidateFinding, ctx: FindingContext): Finding {
  const provenance: Finding['provenance'] = { dimension: ctx.dimension }
  if (c.ruleSource !== undefined) provenance.ruleSource = c.ruleSource
  if (c.linterSource !== undefined) provenance.linterSource = c.linterSource

  const isSecurity = c.category === 'security and privacy'
  const severity = isSecurity
    ? adjustSeverity(c.severity, {
        ...(c.reachability !== undefined ? { reachability: c.reachability } : {}),
        ...(c.exploitability !== undefined ? { exploitability: c.exploitability } : {}),
      })
    : c.severity

  const out: Finding = {
    id: findingId({
      patchId: ctx.patchId,
      file: c.file,
      snippet: c.snippet,
      category: c.category,
    }),
    fingerprint: findingFingerprint({
      file: c.file,
      snippet: c.snippet,
      category: c.category,
    }),
    file: c.file,
    lineStart: c.lineStart,
    lineEnd: c.lineEnd,
    type: c.type,
    severity,
    category: c.category,
    effort: c.effort,
    confidence: c.confidence,
    // 적대적 검증(ADR-0004 Stage 2)을 통과하기 전에는 PLAUSIBLE 이 정직한 값이다.
    verdict: 'PLAUSIBLE',
    shortSummary: c.shortSummary,
    summary: c.summary,
    failureScenario: c.failureScenario,
    agentPrompt: c.agentPrompt,
    provenance,
  }
  if (c.suggestedPatch !== undefined) out.suggestedPatch = c.suggestedPatch
  if (c.comment !== undefined) out.comment = c.comment
  if (c.estimatedReviewMinutes !== undefined) out.estimatedReviewMinutes = c.estimatedReviewMinutes
  if (c.reachability !== undefined) out.reachability = c.reachability
  if (c.exploitability !== undefined) out.exploitability = c.exploitability
  return out
}
