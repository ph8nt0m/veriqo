import { Ajv } from 'ajv'
import type { FileDiff } from '../diff/parse.js'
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
  /**
   * Autofix 가 읽는 기계 판독 지시문 (ADR-0018 Part 1). **선택이다.**
   *
   * 없으면 Autofix 가 그 finding 을 건너뛰고 그렇게 보고한다 — 조용히 깨지지 않는다.
   */
  agentPrompt?: string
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
            description:
              '**생략해도 된다.** Autofix(체크박스)를 누른 PR 에서만 쓰이고, 실측으로 누른 적이 0회다. ' +
              '쓸 말이 바로 떠오를 때만 한 줄 적고, 아니면 이 필드를 빼라.',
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
  /** 모양만 고쳐서 살린 필드 수. 관측용 — 프롬프트가 안 먹힌 만큼이 여기 쌓인다 */
  repaired: number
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

/** 스키마가 아는 필드 이름. 여기 없는 것은 버린다 */
const KNOWN_FIELDS: ReadonlySet<string> = new Set(
  Object.keys(REVIEW_OUTPUT_SCHEMA.properties.findings.items.properties),
)

/** 값이 틀렸으면 **빼는** enum 필드. 없어도 finding 이 성립한다 */
const OPTIONAL_ENUMS: ReadonlyArray<[string, readonly string[]]> = [
  ['reachability', REACHABILITY],
  ['exploitability', EXPLOITABILITY],
]

/** 값이 틀렸으면 **가까운 값으로 옮기는** enum 필드. 빠지면 finding 이 성립하지 않는다 */
const REQUIRED_ENUMS: ReadonlyArray<[string, readonly string[]]> = [
  ['type', FINDING_TYPES],
  ['severity', SEVERITIES],
  ['category', CATEGORIES],
]

/** 값이 문자열이 아니면 빼는 선택 필드 */
const OPTIONAL_STRINGS = ['ruleSource', 'linterSource', 'suggestedPatch', 'comment'] as const

/** 라인 번호를 담고 있을 수 있는 다른 이름들. 실측: `lineRange: "781-799"` */
const LINE_ALIASES = ['lineRange', 'lines', 'line', 'lineNumbers', 'line_range'] as const

export type RepairContext = {
  /**
   * 이 리뷰의 diff. 빠진 `snippet` 과 라인 번호를 여기서 되찾는다.
   *
   * diff 에서 읽은 값은 모델이 적은 값보다 **더 정확하다** — 모델은 라인 번호를
   * 자주 어림한다.
   */
  files?: readonly FileDiff[]
}

const norm = (s: string): string[] =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter((w) => w !== '' && w !== 'and')

/**
 * enum 밖의 값을 가장 가까운 값으로 옮긴다. 못 찾으면 undefined.
 *
 * 실측된 어긋남은 **표기 차이**다: `"maintainability"`,
 * `"maintainability/code quality"` → `maintainability and code quality`.
 * 그래서 낱말 집합의 포함 관계로 찾는다 — 낱말이 하나도 겹치지 않으면 옮기지
 * 않는다. 억지로 붙이면 분류가 조용히 틀어진다.
 */
function nearestEnum(value: string, allowed: readonly string[]): string | undefined {
  const want = norm(value)
  if (want.length === 0) return undefined
  let best: { v: string; extra: number } | undefined
  for (const a of allowed) {
    const have = norm(a)
    const covered = want.every((w) => have.includes(w)) || have.every((w) => want.includes(w))
    if (!covered) continue
    const extra = Math.abs(have.length - want.length)
    if (best === undefined || extra < best.extra) best = { v: a, extra }
  }
  return best?.v
}

/** `"low"`·`"trivial"` 같은 한 낱말을 2×2 매트릭스의 축 값으로 옮긴다 */
function effortWord(value: string): 'low' | 'high' | undefined {
  const w = norm(value)[0]
  if (w === undefined) return undefined
  if (['low', 'trivial', 'small', 'minor', 'easy', 'quick', 'cheap'].includes(w)) return 'low'
  if (['high', 'large', 'big', 'major', 'hard', 'expensive', 'medium'].includes(w)) return 'high'
  return undefined
}

/** 정수로 읽을 수 있으면 읽는다. `"781"`·`781.0` 도 라인 번호다 */
function asLine(v: unknown): number | undefined {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.trim()) : Number.NaN
  return Number.isFinite(n) && n >= 1 ? Math.round(n) : undefined
}

/** `"781-799"`·`"781"`·`781` 에서 시작·끝 라인을 읽는다. 하이픈은 en dash 도 받는다 */
function asRange(v: unknown): { start: number; end: number } | undefined {
  if (typeof v === 'number') {
    const n = asLine(v)
    return n === undefined ? undefined : { start: n, end: n }
  }
  if (typeof v !== 'string') return undefined
  const m = /^\s*(\d+)\s*(?:[-–~]\s*(\d+))?\s*$/.exec(v)
  if (m === null) return undefined
  const start = asLine(m[1])
  if (start === undefined) return undefined
  return { start, end: asLine(m[2]) ?? start }
}

/** diff 에서 파일을 찾는다. 모델이 접두 경로를 빼먹는 일이 있어 꼬리도 맞춰 본다 */
function fileOf(files: readonly FileDiff[], path: string): FileDiff | undefined {
  return (
    files.find((f) => f.path === path) ??
    files.find((f) => f.path.endsWith(`/${path}`) || path.endsWith(`/${f.path}`))
  )
}

/** 그 파일의 `start..end` 줄을 diff 에서 읽어 온다 */
function snippetAt(
  files: readonly FileDiff[],
  path: string,
  start: number,
  end: number,
): string | undefined {
  const f = fileOf(files, path)
  if (f === undefined) return undefined
  const out: string[] = []
  for (const h of f.hunks) {
    for (const l of h.lines) {
      const n = l.newLine ?? l.oldLine
      if (n !== undefined && n >= start && n <= end) out.push(l.text)
    }
  }
  const text = out.join('\n').trim()
  return text === '' ? undefined : text
}

/** 그 스니펫이 diff 의 어느 줄인지 찾는다. 모델이 적은 라인 번호보다 믿을 만하다 */
function locate(
  files: readonly FileDiff[],
  path: string,
  snippet: string,
): { start: number; end: number } | undefined {
  const f = fileOf(files, path)
  if (f === undefined) return undefined
  const head = snippet
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l !== '')
  if (head === undefined) return undefined
  const height = snippet.split('\n').filter((l) => l.trim() !== '').length
  for (const h of f.hunks) {
    for (const l of h.lines) {
      const n = l.newLine ?? l.oldLine
      if (n === undefined) continue
      const t = l.text.trim()
      if (t === head || (head.length >= 8 && t.includes(head))) {
        return { start: n, end: n + Math.max(0, height - 1) }
      }
    }
  }
  return undefined
}

/** 스니펫을 담은 파일이 **하나뿐**이면 그 파일이다. 둘 이상이면 고르지 않는다 */
function fileFor(files: readonly FileDiff[], snippet: string): string | undefined {
  const head = snippet
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.trim().length >= 8)
  if (head === undefined) return undefined
  const hit = files.filter((f) => f.hunks.some((h) => h.lines.some((l) => l.text.includes(head))))
  return hit.length === 1 ? hit[0]?.path : undefined
}

/**
 * 모양만 어긋난 후보를 **고쳐서 살린다.**
 *
 * Devin 의 `-p` 모드에는 제약 디코딩이 없다 — 스키마는 프롬프트로 부탁하는 것일
 * 뿐이라 모델이 비슷한 모양으로 흘러내린다. 실측 (2026-09-22, 실패 7건 중 3건이
 * 이것 때문이었다):
 *
 * | 모델이 낸 것 | 스키마 | 건수 |
 * |---|---|---|
 * | `"lineRange": "781-799"` | `lineStart`·`lineEnd` | 5 |
 * | `"effort": "low"` | `{effort, reward}` | 4 |
 * | `snippet` 없음 | 필수 | 4 |
 * | enum 밖의 `category` 표기 | 정해진 값 | 4 |
 * | 스키마에 없는 필드 | 금지 | 10 |
 *
 * **고치는 것과 지어내는 것을 가른다.** 이름·표기·감싸는 모양은 고친다 — 무엇이
 * 결함인지가 달라지지 않는다. `severity`·`confidence`·`failureScenario` 처럼
 * 빠진 **판정**은 채우지 않는다: 지어낸 판정은 머지 게이트를 움직인다. 라인
 * 번호와 스니펫은 diff 에 답이 있으므로 읽어 온다(추측이 아니다).
 */
export function repairCandidate(
  item: unknown,
  ctx: RepairContext = {},
): { value: unknown; repaired: number } {
  if (item === null || typeof item !== 'object' || Array.isArray(item)) {
    return { value: item, repaired: 0 }
  }
  const o = { ...(item as Record<string, unknown>) }
  let repaired = 0

  // 1. 라인 번호 — 다른 이름으로 왔거나 문자열로 왔다.
  let start = asLine(o.lineStart)
  let end = asLine(o.lineEnd)
  if (start === undefined || end === undefined) {
    for (const k of LINE_ALIASES) {
      const r = asRange(o[k])
      if (r === undefined) continue
      start ??= r.start
      end ??= r.end
      break
    }
    start ??= asLine(o.startLine)
    end ??= asLine(o.endLine)
  }

  // 2. 파일·스니펫·라인은 서로를 채운다. diff 가 있으면 diff 가 정답이다.
  const files = ctx.files
  const snippet = typeof o.snippet === 'string' && o.snippet !== '' ? o.snippet : undefined
  if (files !== undefined && files.length > 0) {
    if (typeof o.file !== 'string' && snippet !== undefined) {
      const f = fileFor(files, snippet)
      if (f !== undefined) {
        o.file = f
        repaired += 1
      }
    }
    if (typeof o.file === 'string') {
      if ((start === undefined || end === undefined) && snippet !== undefined) {
        const at = locate(files, o.file, snippet)
        if (at !== undefined) {
          start ??= at.start
          end ??= at.end
          repaired += 1
        }
      }
      if (snippet === undefined && start !== undefined && end !== undefined) {
        const s = snippetAt(files, o.file, start, end)
        if (s !== undefined) {
          o.snippet = s
          repaired += 1
        }
      }
    }
  }
  if (start !== undefined && o.lineStart !== start) {
    o.lineStart = start
    repaired += 1
  }
  if (end !== undefined && o.lineEnd !== end) {
    o.lineEnd = Math.max(start ?? end, end)
    repaired += 1
  }

  // 3. effort — 낱말 하나로 온다. 비용은 그 말에서 읽고, 이득은 severity 에서 옮긴다.
  const fixedEffort = repairEffort(o.effort, o.severity)
  if (fixedEffort !== undefined) {
    o.effort = fixedEffort
    repaired += 1
  }

  // 4. enum 표기 차이.
  for (const [field, allowed] of REQUIRED_ENUMS) {
    const v = o[field]
    if (typeof v !== 'string' || allowed.includes(v)) continue
    const near = nearestEnum(v, allowed)
    if (near === undefined) continue
    o[field] = near
    repaired += 1
  }
  // 선택 enum 은 못 옮기면 **뺀다** — `reachability` 를 빼면 `unknown` 과 같고,
  // severity 를 깎지 않는 쪽이라 안전하다 (ADR-0021).
  for (const [field, allowed] of OPTIONAL_ENUMS) {
    const v = o[field]
    if (v === undefined) continue
    if (typeof v === 'string' && allowed.includes(v)) continue
    const near = typeof v === 'string' ? nearestEnum(v, allowed) : undefined
    if (near !== undefined) o[field] = near
    else delete o[field]
    repaired += 1
  }
  for (const field of OPTIONAL_STRINGS) {
    if (o[field] === undefined || typeof o[field] === 'string') continue
    delete o[field]
    repaired += 1
  }
  if (o.estimatedReviewMinutes !== undefined && typeof o.estimatedReviewMinutes !== 'number') {
    delete o.estimatedReviewMinutes
    repaired += 1
  }

  // 5. 스키마에 없는 필드는 버린다. `additionalProperties: false` 라 하나만 있어도
  //    후보 전체가 버려지는데, 남는 정보가 아니라 이름만 다른 중복인 경우가 많다.
  for (const k of Object.keys(o)) {
    if (KNOWN_FIELDS.has(k)) continue
    delete o[k]
    repaired += 1
  }
  return { value: o, repaired }
}

/**
 * `effort` 를 2×2 매트릭스로 되돌린다. 이미 맞으면 undefined.
 *
 * `reward` 를 **severity 에서 옮기는** 것은 지어내는 것이 아니다: 모델이 이미
 * "이것은 major 다"라고 판정했고, 고쳐서 얻는 이득은 그 판정에 실려 있다.
 * critical·major 는 고칠 값이 크고(high), 나머지는 작다(low).
 */
function repairEffort(value: unknown, severity: unknown): Effort | undefined {
  const rewardFrom = (s: unknown): 'low' | 'high' =>
    s === 'critical' || s === 'major' ? 'high' : 'low'

  if (typeof value === 'string') {
    const effort = effortWord(value)
    return effort === undefined ? undefined : { effort, reward: rewardFrom(severity) }
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const o = value as Record<string, unknown>
  const effort = typeof o.effort === 'string' ? effortWord(o.effort) : undefined
  const reward = typeof o.reward === 'string' ? effortWord(o.reward) : undefined
  if (effort === undefined) return undefined
  if (effort === o.effort && reward !== undefined && reward === o.reward) return undefined
  return { effort, reward: reward ?? rewardFrom(severity) }
}

/**
 * `result.structured_output` 을 검증해 후보와 거부 목록으로 나눈다.
 *
 * finding **하나가** 스키마를 어겨도 나머지는 살린다. 전부 버리면 리뷰 한 번이
 * 통째로 날아가고, 전부 통과시키면 `failureScenario` 게이트가 무의미해진다.
 *
 * `ctx.files` 를 주면 빠진 `snippet`·라인 번호를 diff 에서 되찾는다
 * (`repairCandidate`).
 */
export function parseReviewOutput(raw: unknown, ctx: RepairContext = {}): ParsedOutput {
  if (validate(raw)) return { candidates: raw.findings, rejected: [], clamped: 0, repaired: 0 }

  const list = findingsOf(raw)
  // 최상위 구조가 깨졌으면 살릴 게 없다.
  if (list === undefined) {
    return {
      candidates: [],
      rejected: [{ reason: ajv.errorsText(validate.errors, { separator: '; ' }), raw }],
      clamped: 0,
      repaired: 0,
    }
  }

  // finding 단위로 다시 검사해 살릴 수 있는 것을 건진다.
  const candidates: CandidateFinding[] = []
  const rejected: RejectedCandidate[] = []
  let clamped = 0
  let repaired = 0
  for (const item of list) {
    // 모양이 어긋난 것은 고치고, 길이만 넘긴 것은 잘라서 살린다 — 판정이 아니라 다듬기다.
    const shaped = repairCandidate(item, ctx)
    const fixed = clampToSchema(shaped.value)
    if (validate({ findings: [fixed.value] })) {
      candidates.push(fixed.value as CandidateFinding)
      clamped += fixed.clamped
      repaired += shaped.repaired
    } else {
      rejected.push({
        reason: ajv.errorsText(validate.errors, { separator: '; ' }),
        raw: item,
      })
    }
  }
  return { candidates, rejected, clamped, repaired }
}

/**
 * 후보 배열을 꺼낸다. `{findings: [...]}` 가 정본이지만 배열 하나만 내거나
 * finding 하나를 그대로 내는 경우도 받아 준다 — 감싸는 모양이 틀린 것으로 리뷰
 * 전체를 버릴 이유가 없다.
 */
function findingsOf(raw: unknown): unknown[] | undefined {
  if (Array.isArray(raw)) return raw
  if (typeof raw !== 'object' || raw === null) return undefined
  const f = (raw as { findings?: unknown }).findings
  if (Array.isArray(f)) return f
  if (typeof f === 'object' && f !== null) return [f]
  return undefined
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
    // 없으면 빈 문자열이다. 렌더는 빈 값이면 블록을 싣지 않고, Autofix 는 건너뛴다.
    agentPrompt: c.agentPrompt ?? '',
    provenance,
  }
  if (c.suggestedPatch !== undefined) out.suggestedPatch = c.suggestedPatch
  if (c.comment !== undefined) out.comment = c.comment
  if (c.estimatedReviewMinutes !== undefined) out.estimatedReviewMinutes = c.estimatedReviewMinutes
  if (c.reachability !== undefined) out.reachability = c.reachability
  if (c.exploitability !== undefined) out.exploitability = c.exploitability
  return out
}
