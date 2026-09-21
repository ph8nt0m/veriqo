import { type FileDiff, renderFileDiff } from '@veriqo/core'
import {
  type CheckMode,
  type CheckResult,
  type CheckStatus,
  type CustomCheck,
  MAX_CUSTOM_INSTRUCTIONS,
  MAX_CUSTOM_NAME,
  modeOf,
} from './types.js'

/**
 * 에이전트가 판정하는 체크 (ADR-0017).
 *
 * `title`·`description`·`issue_assessment` 와 커스텀 체크가 여기 속한다.
 * docstrings 와 달리 **정답을 코드로 계산할 수 없다** — 제목이 변경을 반영하는지는
 * 사람 판단의 문제다.
 *
 * 그래서 프롬프트와 스키마가 이 파일의 전부이고, **제약을 그대로 복제하는 것**이
 * 핵심이다. 로컬 실행이면 테스트 실행과 `node_modules` 접근이 기술적으로
 * 가능하지만 막는다 — CodeRabbit 과 판정이 달라지면 패리티가 아니다.
 */

/**
 * 에이전트에게 **주지 않는 것** (ADR-0017).
 *
 * 이 목록이 프롬프트에 그대로 들어간다. 모델이 할 수 없는 일을 시도하다
 * 실패하고 `inconclusive` 를 내는 것보다, 못 한다고 미리 아는 편이 낫다.
 */
export const AGENT_CONSTRAINTS: readonly string[] = [
  '테스트 스위트를 실행할 수 없다',
  '`node_modules`·`dist`·빌드 산출물에 접근할 수 없다',
  '리포의 임의 코드를 실행할 수 없다',
  '특정 라인에 인라인 코멘트를 달 수 없다 — 결과는 요약 테이블에만 들어간다',
  'PR 승인 상태나 리뷰어 배정을 조회할 수 없다',
  '리뷰 자체를 수정할 수 없다 (그것은 `path_instructions` 의 일이다)',
]

/** 판정 결과 스키마. 표의 네 열과 1:1 로 대응한다 */
export const CHECK_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['status', 'explanation'],
  properties: {
    status: {
      type: 'string',
      // **`violated` 가 아니라 3값이다.** 판정하지 못한 경우를 모델이 직접
      // 말할 수 있어야 한다 — 억지로 고르게 하면 근거 없는 pass 가 나온다.
      enum: ['passed', 'violated', 'inconclusive'],
      description: '판정. 정보가 부족하면 inconclusive 를 쓰라 — 추측해서 고르지 마라',
    },
    explanation: {
      type: 'string',
      description: '왜 이 판정인지. 구체적인 근거를 대라',
    },
    resolution: {
      type: 'string',
      description: '위반이면 어떻게 고치는지. 통과면 비워 두라',
    },
  },
} as const

export type AgentVerdict = {
  status: 'passed' | 'violated' | 'inconclusive'
  explanation: string
  resolution?: string
}

/**
 * 모델 판정을 체크 상태로 바꾼다.
 *
 * **`inconclusive` 를 모드로 승격하지 않는다.** 모드는 위반의 강도를 정하는
 * 것이지, 판정하지 못한 것을 위반으로 만드는 장치가 아니다.
 */
export function statusFromVerdict(verdict: AgentVerdict, mode: CheckMode): CheckStatus {
  if (verdict.status === 'inconclusive') return 'inconclusive'
  if (verdict.status === 'passed') return 'passed'
  return mode === 'error' ? 'error' : 'warning'
}

export type PrContext = {
  title: string
  description: string
  /** 플랫폼 PR 템플릿. 없으면 `description` 체크가 inconclusive 다 */
  template?: string
  linkedIssues: Array<{ ref: string; title: string; body: string }>
  files: readonly FileDiff[]
}

export type BuiltinPrompt = { objective: string; instructions: string }

/**
 * 내장 체크 3종의 판정 기준.
 *
 * 각 기준이 **무엇을 보지 말아야 하는지**까지 쓴다. 안 쓰면 모델이 리뷰를
 * 다시 하고, 그 결과가 체크 테이블에 섞여 나온다.
 */
export const BUILTIN_PROMPTS: Record<'title' | 'description' | 'issue_assessment', BuiltinPrompt> =
  {
    title: {
      objective: 'PR 제목이 변경을 정확히 반영한다',
      instructions: [
        '제목이 이 diff 가 실제로 하는 일을 말하는지 본다.',
        '',
        '위반으로 볼 것:',
        '- 제목이 변경의 일부만 말한다 (예: 리팩터링과 기능 추가가 함께인데 리팩터링만)',
        '- 제목이 변경에 없는 것을 말한다',
        '- `update`·`fix` 처럼 내용이 없는 제목',
        '',
        '**보지 말 것**: 코드 품질·버그·스타일. 그것은 리뷰의 일이다.',
      ].join('\n'),
    },
    description: {
      objective: 'PR 설명이 플랫폼 템플릿을 따른다',
      instructions: [
        '설명이 이 리포의 PR 템플릿이 요구하는 항목을 채웠는지 본다.',
        '',
        '**템플릿이 주어지지 않았으면 `inconclusive` 다.** 템플릿 없이 "설명이',
        '부실하다"를 판정하면 취향을 강요하게 된다.',
        '',
        '위반으로 볼 것: 템플릿의 필수 섹션이 비어 있거나 플레이스홀더 그대로다.',
        '',
        '**보지 말 것**: 설명의 문체·길이. 항목이 채워졌는지만 본다.',
      ].join('\n'),
    },
    issue_assessment: {
      objective: '링크된 이슈를 다루며 범위 밖 변경이 없다',
      instructions: [
        '링크된 이슈가 요구하는 것을 이 변경이 다루는지, 그리고 이슈와 무관한',
        '변경이 섞이지 않았는지 본다.',
        '',
        '**링크된 이슈가 없으면 `inconclusive` 다.** 이슈 없이 "범위를 벗어났다"를',
        '판정할 기준이 없다.',
        '',
        '위반으로 볼 것:',
        '- 이슈가 요구한 것 중 다루지 않은 것이 있다',
        '- 이슈와 관계없는 기능·리팩터링이 같이 들어왔다',
        '',
        '포맷 변경·린터 수정처럼 **부수적인 것은 범위 밖으로 보지 않는다.**',
        '',
        '**보지 말 것**: 구현이 옳은지·버그가 있는지. 그것은 리뷰의 일이다.',
        '여기서는 **무엇을 다뤘나**만 본다.',
      ].join('\n'),
    },
  }

/**
 * 커스텀 체크 설정을 검증한다.
 *
 * **저장 전에 막는다.** 이름이 겹치면 결과 테이블에서 어느 체크가 실패했는지
 * 알 수 없고, 지시문이 너무 길면 프롬프트 예산을 먹는다.
 */
export type CustomIssue = { name: string; problem: string }

export function validateCustomChecks(checks: readonly CustomCheck[]): CustomIssue[] {
  const issues: CustomIssue[] = []
  const seen = new Set<string>()
  for (const c of checks) {
    const name = c.name.trim()
    if (name === '') {
      issues.push({ name: c.name, problem: '이름이 비어 있다' })
    } else if (name.length > MAX_CUSTOM_NAME) {
      issues.push({ name, problem: `이름이 ${MAX_CUSTOM_NAME}자를 넘는다 (${name.length}자)` })
    }
    // 대소문자만 다른 이름도 겹치는 것으로 본다 — 테이블에서 구분되지 않는다.
    const key = name.toLowerCase()
    if (seen.has(key)) issues.push({ name, problem: '이름이 겹친다' })
    seen.add(key)

    const inst = c.instructions.trim()
    if (inst === '') {
      issues.push({ name, problem: '지시문이 비어 있다' })
    } else if (inst.length > MAX_CUSTOM_INSTRUCTIONS) {
      issues.push({
        name,
        problem: `지시문이 ${MAX_CUSTOM_INSTRUCTIONS}자를 넘는다 (${inst.length}자)`,
      })
    }
  }
  return issues
}

/**
 * diff 에 쓸 문자 예산.
 *
 * 체크는 리뷰보다 작은 질문에 답하므로 전체를 넣을 필요가 없다. 넘치면 파일을
 * 빼고 **뺐다는 사실을 프롬프트에 쓴다.**
 */
export const DEFAULT_DIFF_BUDGET = 60_000

export type PromptInput = {
  objective: string
  instructions: string
  pr: PrContext
  /** 빌드·테스트를 허용하나. **기본은 금지** */
  allowBuild?: boolean
  /** diff 문자 예산. 기본 60,000 */
  diffBudget?: number
}

/**
 * 체크 판정 프롬프트를 만든다.
 *
 * 순서가 중요하다: **변하지 않는 것부터** 둔다. 제약과 판정 기준이 앞에 오고
 * PR 내용이 뒤에 와야 캐시 프리픽스가 유지된다 (ADR-0014 §5).
 */
export function buildCheckPrompt(input: PromptInput): string {
  return [
    '너는 PR 이 머지 기준을 만족하는지 판정한다. 코드 리뷰가 아니다 —',
    '결함을 찾는 것이 아니라 **이 한 가지 기준**만 본다.',
    '',
    ...constraintLines(input.allowBuild === true),
    '## 기준',
    '',
    input.objective,
    '',
    input.instructions,
    '',
    ...prContextLines(input),
  ].join('\n')
}

/** 체크가 할 수 없는 것과 판정 원칙. 단일·묶음 프롬프트가 같이 쓴다 */
function constraintLines(allowBuild: boolean): string[] {
  return [
    '## 할 수 없는 것',
    '',
    ...AGENT_CONSTRAINTS.filter((c) => !allowBuild || !c.includes('테스트 스위트')).map(
      (c) => `- ${c}`,
    ),
    '',
    '정보가 부족하면 **추측하지 말고 `inconclusive`** 를 쓰라. 근거 없는 통과는',
    '체크를 무의미하게 만든다.',
    '',
  ]
}

/** PR 제목·설명·이슈·diff. 판정 기준 **뒤에** 둔다 — 변하지 않는 것이 앞이다 */
function prContextLines(input: {
  pr: PrContext
  diffBudget?: number
  omitDiff?: boolean
}): string[] {
  const out: string[] = [
    '## PR',
    '',
    `제목: ${input.pr.title}`,
    '',
    '설명:',
    input.pr.description.trim() === '' ? '(비어 있음)' : input.pr.description,
    '',
  ]

  if (input.pr.template !== undefined && input.pr.template.trim() !== '') {
    out.push('PR 템플릿:', '```', input.pr.template, '```', '')
  }

  if (input.pr.linkedIssues.length > 0) {
    out.push('링크된 이슈:')
    for (const i of input.pr.linkedIssues) {
      out.push(`### ${i.ref} ${i.title}`, i.body.trim() === '' ? '(본문 없음)' : i.body, '')
    }
  }

  // **diff 내용을 넣는다.** 경로만 주면 무엇이 바뀌었는지 알 수 없고, 툴이
  // 읽기 전용이라 모델이 `git diff` 를 돌릴 수도 없다 — 실측에서
  // `issue_assessment` 가 "diff 를 확인할 수 없어 판정하지 못했다"를 돌려줬다.
  if (input.omitDiff === true) {
    // 같은 세션의 리뷰 프롬프트에 이미 diff 가 있다. 두 번 실으면 컨텍스트만 늘어난다.
    out.push('## 변경', '', '이 세션에서 이미 본 변경(diff)을 근거로 판정한다.')
    return out
  }
  out.push('## 변경', '')
  if (input.pr.files.length === 0) {
    out.push('(변경 파일 없음)')
    return out
  }
  let budget = input.diffBudget ?? DEFAULT_DIFF_BUDGET
  let truncated = 0
  for (const f of input.pr.files) {
    const rendered = renderFileDiff(f, undefined)
    if (rendered.length > budget) {
      truncated += 1
      continue
    }
    budget -= rendered.length
    out.push(rendered, '')
  }
  if (truncated > 0) {
    // **자른 사실을 숨기지 않는다.** 모델이 전부 봤다고 가정하면 범위 판정이
    // 틀리고, 그 틀림을 사용자가 알 수 없다.
    out.push(`(diff 예산을 넘겨 파일 ${truncated}개를 싣지 못했다 — 이 판정은 나머지만 본 것이다)`)
  }
  return out
}

/**
 * 여러 체크를 **한 세션에서** 판정하는 프롬프트.
 *
 * 체크마다 세션을 띄우면 제목·설명·이슈 판정에 모델 세션이 셋 뜬다. 셋 다 코드를
 * 탐색할 필요가 없는 질문인데, Devin 경로에서는 세션 하나가 에이전트라 각각 몇
 * 분씩 걸리고 계정 전체의 동시 세션 자리를 나눠 쓴다.
 *
 * **판정을 섞지 않게** 기준마다 따로 답하게 한다 — 이름으로 짝을 맞춘다.
 */
export function buildBatchCheckPrompt(input: {
  checks: ReadonlyArray<{ name: string; objective: string; instructions: string }>
  pr: PrContext
  diffBudget?: number
  /** 리뷰 세션에 함께 싣는 경우 — diff 는 그 세션의 프롬프트에 이미 있다 */
  omitDiff?: boolean
}): string {
  const criteria = input.checks.flatMap((c) => [
    `### \`${c.name}\``,
    '',
    c.objective,
    '',
    c.instructions,
    '',
  ])
  return [
    '너는 PR 이 머지 기준들을 만족하는지 판정한다. 코드 리뷰가 아니다 —',
    '결함을 찾는 것이 아니라 아래 **기준 각각**을 따로 판정한다.',
    '한 기준의 판정이 다른 기준에 섞이면 안 된다. 기준마다 `name` 을 그대로 적어 답한다.',
    '',
    ...constraintLines(false),
    '## 기준',
    '',
    ...criteria,
    ...prContextLines(input),
  ].join('\n')
}

/** 묶음 판정 스키마. `name` 은 이번에 묻는 기준 이름만 받는다 */
export function batchCheckSchema(names: readonly string[]) {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['results'],
    properties: {
      results: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['name', ...CHECK_SCHEMA.required],
          properties: {
            name: { type: 'string', enum: [...names] },
            ...CHECK_SCHEMA.properties,
          },
        },
      },
    },
  } as const
}

/**
 * 묶음 출력을 기준별 판정으로 나눈다.
 *
 * **없는 것은 지어내지 않는다.** 모델이 어떤 기준을 빠뜨리면 그 기준은 결과에
 * 없고, 호출자가 `inconclusive` 로 만든다 — 빠진 것을 통과로 보면 검사하지 않은
 * 것을 통과시킨다. 모르는 이름·중복은 버린다 (먼저 온 것).
 */
export function parseBatchVerdicts(
  raw: unknown,
  names: readonly string[],
  parse: (x: unknown) => AgentVerdict | undefined,
): Map<string, AgentVerdict> {
  const out = new Map<string, AgentVerdict>()
  const items =
    raw !== null && typeof raw === 'object' && Array.isArray((raw as { results?: unknown }).results)
      ? ((raw as { results: unknown[] }).results as unknown[])
      : Array.isArray(raw)
        ? raw
        : []
  for (const item of items) {
    if (item === null || typeof item !== 'object') continue
    const name = (item as { name?: unknown }).name
    if (typeof name !== 'string' || !names.includes(name) || out.has(name)) continue
    const v = parse(item)
    if (v !== undefined) out.set(name, v)
  }
  return out
}

/** 모델 판정을 체크 결과로 만든다 */
export function toCheckResult(
  name: string,
  objective: string,
  verdict: AgentVerdict,
  mode: CheckMode,
): CheckResult {
  const status = statusFromVerdict(verdict, mode)
  return {
    name,
    objective,
    status,
    explanation: verdict.explanation,
    ...(verdict.resolution !== undefined && verdict.resolution !== ''
      ? { resolution: verdict.resolution }
      : {}),
  }
}

/**
 * 모드가 `off` 인 체크는 **돌리지 않는다.**
 *
 * 결과를 만들고 숨기는 것과 아예 안 도는 것은 다르다 — 전자는 돈을 쓴다.
 */
export function enabledChecks<T extends { mode?: CheckMode }>(
  entries: ReadonlyArray<[string, T | undefined]>,
): Array<[string, T | undefined]> {
  return entries.filter(([, c]) => modeOf(c) !== 'off')
}
