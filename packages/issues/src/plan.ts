import { Ajv } from 'ajv'

/**
 * Issue Planner (ADR-0019 Part 2).
 *
 * **플랜은 6섹션이다**: Summary / Research / Design Choices / Phases / Tasks /
 * Agent Prompt. 순서와 구성이 형식이고, 그 형식이 플랜을 쓸모 있게 만든다 —
 * 특히 `Design Choices` 가 **결정과 각각의 근거**를 요구한다는 점이 그렇다.
 * 근거 없는 결정 목록은 나중에 뒤집을 때 무엇을 잃는지 알 수 없다.
 *
 * 그리고 **모든 버전을 보존한다.** 무엇을·언제·왜 결정했는지가 감사 추적이고,
 * 덮어쓰면 "예전엔 왜 저렇게 했지"에 답할 수 없다.
 */

export const PLAN_SECTIONS = [
  'summary',
  'research',
  'designChoices',
  'phases',
  'tasks',
  'agentPrompt',
] as const
export type PlanSection = (typeof PLAN_SECTIONS)[number]

export const SECTION_TITLE: Record<PlanSection, string> = {
  summary: 'Summary',
  research: 'Research',
  designChoices: 'Design Choices',
  phases: 'Phases',
  tasks: 'Tasks',
  agentPrompt: 'Agent Prompt',
}

export const PLAN_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'research', 'designChoices', 'phases', 'tasks', 'agentPrompt'],
  properties: {
    summary: {
      type: 'string',
      minLength: 10,
      maxLength: 1200,
      description: '2~3문장. 무엇을 왜 하는가.',
    },
    research: {
      type: 'array',
      minItems: 1,
      description: '관련 파일·패턴·의존성·아키텍처 결정. 실제로 읽은 것만 적어라.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['topic', 'finding'],
        properties: {
          topic: { type: 'string', minLength: 2, maxLength: 120 },
          finding: { type: 'string', minLength: 4, maxLength: 1500 },
          files: { type: 'array', items: { type: 'string' } },
        },
      },
    },
    designChoices: {
      type: 'array',
      minItems: 1,
      description: '**결정과 각각의 근거.** 근거 없는 결정은 넣지 마라.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['decision', 'rationale'],
        properties: {
          decision: { type: 'string', minLength: 4, maxLength: 300 },
          rationale: { type: 'string', minLength: 4, maxLength: 1200 },
          /** 고려했다가 기각한 것. 있으면 적는다 */
          rejected: { type: 'array', items: { type: 'string' } },
        },
      },
    },
    phases: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'goal', 'agentPrompt'],
        properties: {
          name: { type: 'string', minLength: 2, maxLength: 120 },
          // **글자 수 하한을 낮게 잡는다.** 한국어·중국어·일본어는 같은 뜻을
          // 훨씬 적은 글자로 쓴다 — "비교를 바꾼다"(7자) 는 완전한 목표인데
          // 하한이 10이면 거부된다. 하한은 빈 값을 막는 용도지 분량을
          // 강요하는 장치가 아니다.
          goal: { type: 'string', minLength: 4, maxLength: 600 },
          // **phase 마다 기계 판독 지시문을 요구한다** (ADR-0019).
          agentPrompt: { type: 'string', minLength: 10, maxLength: 4000 },
        },
      },
    },
    tasks: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['phase', 'title'],
        properties: {
          phase: { type: 'string', minLength: 1 },
          title: { type: 'string', minLength: 4, maxLength: 300 },
          files: { type: 'array', items: { type: 'string' } },
        },
      },
    },
    agentPrompt: {
      type: 'string',
      minLength: 20,
      description: '전체를 한 번에 넘길 통합 지시문. 이 문서만 보고 실행할 수 있어야 한다.',
    },
  },
} as const

export type ResearchItem = { topic: string; finding: string; files?: string[] }
export type DesignChoice = { decision: string; rationale: string; rejected?: string[] }
export type Phase = { name: string; goal: string; agentPrompt: string }
export type Task = { phase: string; title: string; files?: string[] }

export type Plan = {
  summary: string
  research: ResearchItem[]
  designChoices: DesignChoice[]
  phases: Phase[]
  tasks: Task[]
  agentPrompt: string
}

const ajv = new Ajv({ allErrors: true, strict: false })
const validate = ajv.compile<Plan>(PLAN_OUTPUT_SCHEMA)

export type ParsedPlan = { plan: Plan } | { error: string }

/**
 * 모델 출력을 파싱한다.
 *
 * **부분 복구를 하지 않는다.** 섹션 하나가 빠진 플랜은 반쪽이고, 그것을
 * 플랜이라고 내놓으면 사용자가 빠진 섹션을 모른 채 실행한다 — 특히
 * `designChoices` 가 없으면 근거 없는 지시만 남는다.
 */
export function parsePlan(raw: unknown): ParsedPlan {
  if (validate(raw)) return { plan: raw }
  return { error: ajv.errorsText(validate.errors, { separator: '; ' }).slice(0, 400) }
}

/**
 * 플랜을 마크다운으로.
 *
 * 이슈 코멘트로 통째로 올린다 (ADR-0019 — GitHub·GitLab 은 이슈에 전체 플랜을
 * 코멘트로 게시하고 답글로 리파인한다).
 */
export function renderPlan(plan: Plan, meta?: { version: number; createdAt?: string }): string {
  const out: string[] = ['# 구현 계획', '']
  if (meta !== undefined) {
    // **버전을 적는다.** 답글로 리파인하면 새 버전이 생기므로, 어느 것을
    // 보고 있는지 알아야 한다.
    out.push(
      `_버전 ${meta.version}${meta.createdAt === undefined ? '' : ` · ${meta.createdAt}`}_`,
      '',
    )
  }

  out.push(`## ${SECTION_TITLE.summary}`, '', plan.summary, '')

  out.push(`## ${SECTION_TITLE.research}`, '')
  for (const r of plan.research) {
    out.push(`### ${r.topic}`, '', r.finding, '')
    if (r.files !== undefined && r.files.length > 0) {
      out.push(`관련 파일: ${r.files.map((f) => `\`${f}\``).join(', ')}`, '')
    }
  }

  out.push(`## ${SECTION_TITLE.designChoices}`, '')
  for (const d of plan.designChoices) {
    out.push(`### ${d.decision}`, '', d.rationale, '')
    if (d.rejected !== undefined && d.rejected.length > 0) {
      // **기각한 것을 적는다.** 나중에 "왜 저걸 안 했지"에 답할 수 있어야 한다.
      out.push('기각한 대안:', '', ...d.rejected.map((r) => `- ${r}`), '')
    }
  }

  out.push(`## ${SECTION_TITLE.phases}`, '')
  for (const [i, p] of plan.phases.entries()) {
    out.push(`### ${i + 1}. ${p.name}`, '', p.goal, '')
    const mine = plan.tasks.filter((t) => t.phase === p.name)
    if (mine.length > 0) {
      out.push(
        ...mine.map(
          (t) =>
            `- [ ] ${t.title}${
              t.files === undefined || t.files.length === 0
                ? ''
                : ` — ${t.files.map((f) => `\`${f}\``).join(', ')}`
            }`,
        ),
        '',
      )
    }
    out.push(
      '<details>',
      `<summary>🤖 ${p.name} 지시문</summary>`,
      '',
      p.agentPrompt,
      '',
      '</details>',
      '',
    )
  }

  // 어느 phase 에도 안 붙은 task 를 **버리지 않는다.**
  const orphans = plan.tasks.filter((t) => !plan.phases.some((p) => p.name === t.phase))
  if (orphans.length > 0) {
    out.push(
      `## ${SECTION_TITLE.tasks} (phase 미지정)`,
      '',
      ...orphans.map((t) => `- [ ] ${t.title} _(phase: ${t.phase})_`),
      '',
    )
  }

  out.push(
    '<details>',
    `<summary>🤖 ${SECTION_TITLE.agentPrompt} (전체)</summary>`,
    '',
    plan.agentPrompt,
    '',
    '</details>',
    '',
    PLAN_MARKER,
  )
  return out.join('\n')
}

export const PLAN_MARKER = '<!-- veriqo:plan:v1 -->'

export function isPlan(body: string): boolean {
  return body.includes(PLAN_MARKER)
}

export type PlanPromptInput = {
  title: string
  body: string
  /** 이슈인가 PRD·디자인 스펙·자유형식인가. 프롬프트가 달라지지 않지만 로그에 남는다 */
  kind?: 'issue' | 'prd' | 'design_spec' | 'freeform'
  /** 리파인 요청. 이전 플랜을 함께 넣는다 */
  previous?: { version: number; markdown: string; request: string }
  language?: string
}

export function buildPlanPrompt(input: PlanPromptInput): string {
  const out: string[] = [
    '이 요청에 대한 **구현 계획**을 만든다. 리포를 읽고 사실에 근거해 쓴다.',
    '',
    '## 규칙',
    '',
    '- **리포를 실제로 읽어라.** `Research` 에는 읽은 것만 적는다 — 있을 법한 파일을 지어내지 마라.',
    '- `Design Choices` 는 **결정과 근거를 쌍으로** 적는다. 근거 없는 결정은 넣지 마라.',
    '- 고려했다 기각한 대안이 있으면 `rejected` 에 적는다. 나중에 "왜 저걸 안 했지"에 답할 수 있어야 한다.',
    '- **phase 마다 기계 판독 지시문**(`agentPrompt`)을 쓴다. 다른 에이전트가 그것만 보고 실행한다.',
    '- 통합 `agentPrompt` 는 **이 문서만 보고 전체를 실행할 수 있도록** 쓴다.',
    '- 모르는 것은 `Research` 에 "확인하지 못했다"로 적는다. 추측을 사실처럼 쓰지 마라.',
    '',
  ]

  if (input.previous !== undefined) {
    out.push(
      '## 이전 계획 (버전 ' + String(input.previous.version) + ')',
      '',
      input.previous.markdown,
      '',
      '## 리파인 요청',
      '',
      input.previous.request,
      '',
      '**이전 계획을 통째로 버리지 마라.** 요청이 가리키는 부분만 고치고,',
      '유효한 결정과 근거는 그대로 둔다.',
      '',
    )
  }

  if (input.language !== undefined) out.push(`작성 언어: ${input.language}`, '')
  out.push('## 요청', '', `# ${input.title}`, '', input.body)
  return out.join('\n')
}
