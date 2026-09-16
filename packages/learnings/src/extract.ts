import { Ajv } from 'ajv'

/**
 * 채팅 코멘트에서 learning 을 뽑는다 (ADR-0008 생성 경로 ①).
 *
 * **모든 코멘트가 learning 은 아니다.** "이거 왜 이렇게 했어?" 는 질문이고,
 * "우리는 에러를 삼키지 않는다" 는 규약이다. 질문까지 learning 으로 만들면
 * 지식 베이스가 쓰레기로 찬다 — 그래서 모델에게 **지속적 선호인지**를 먼저
 * 묻고, 아니면 빈 배열을 받는다.
 */

export type ExtractedLearning = {
  /** 명령형 한 문장. 리뷰 프롬프트에 그대로 들어간다 */
  text: string
  /**
   * 이 규약이 걸리는 파일 패턴. 사용자가 특정 파일을 얘기했을 때만 채운다.
   * **추측해서 채우지 않는다** — 좁게 잡으면 다른 파일에서 조용히 안 먹는다.
   */
  filePattern?: string
  /** 왜 learning 이라고 판단했나. 사용자에게 보여 준다 */
  rationale: string
}

export type ChatAnswer = {
  /** 사용자에게 돌려줄 답변 */
  reply: string
  /** 뽑아낸 규약. 없으면 빈 배열 */
  learnings: ExtractedLearning[]
}

export const CHAT_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['reply', 'learnings'],
  properties: {
    reply: {
      type: 'string',
      description: '사용자 코멘트에 대한 답변. 마크다운.',
    },
    learnings: {
      type: 'array',
      description:
        '이 코멘트가 **앞으로의 리뷰에 계속 적용될 규약**을 말할 때만 채운다. 질문·잡담·일회성 지시는 빈 배열이다.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['text', 'rationale'],
        properties: {
          text: {
            type: 'string',
            minLength: 8,
            maxLength: 500,
            description: '명령형 한 문장. "~해라" / "~하지 마라". 맥락 없이 읽혀야 한다.',
          },
          filePattern: {
            type: 'string',
            description:
              '사용자가 특정 파일·디렉터리를 명시했을 때만. 추측하지 마라 — 없으면 이 필드를 빼라.',
          },
          rationale: { type: 'string', minLength: 1, maxLength: 300 },
        },
      },
    },
  },
} as const

const ajv = new Ajv({ allErrors: true, strict: false })
const validate = ajv.compile<ChatAnswer>(CHAT_OUTPUT_SCHEMA)

export type ParsedChat = {
  answer: ChatAnswer
  /** 스키마를 어긴 learning. **버리되 셈은 남긴다** */
  rejected: Array<{ reason: string; raw: unknown }>
}

/**
 * 모델 출력을 파싱한다.
 *
 * `reply` 가 없으면 살릴 것이 없다 — 답변이 본체다. learning 은 하나씩
 * 검사해 **살릴 수 있는 것만 건진다**; 하나가 스키마를 어겼다고 답변까지
 * 버리면 사용자는 아무 응답도 못 받는다.
 */
export function parseChatOutput(raw: unknown): ParsedChat {
  if (validate(raw)) return { answer: raw, rejected: [] }

  const top = raw as { reply?: unknown; learnings?: unknown } | null
  if (typeof top !== 'object' || top === null || typeof top.reply !== 'string') {
    return {
      answer: { reply: '', learnings: [] },
      rejected: [{ reason: ajv.errorsText(validate.errors, { separator: '; ' }), raw }],
    }
  }

  const learnings: ExtractedLearning[] = []
  const rejected: ParsedChat['rejected'] = []
  for (const item of Array.isArray(top.learnings) ? top.learnings : []) {
    if (validate({ reply: top.reply, learnings: [item] })) {
      learnings.push(item as ExtractedLearning)
    } else {
      rejected.push({ reason: ajv.errorsText(validate.errors, { separator: '; ' }), raw: item })
    }
  }
  return { answer: { reply: top.reply, learnings }, rejected }
}

export type ChatPromptInput = {
  /** 사용자가 쓴 코멘트 원문 */
  comment: string
  /** 어느 PR 인가 */
  prTitle: string
  prNumber: number
  /** 이 스레드가 달린 지적. 스레드 답글이면 있다 */
  aboutFinding?: { file: string; lineStart: number; summary: string }
  /** 이미 있는 learning. 중복 제안을 막는다 */
  existing?: readonly string[]
  /** 답변 언어 */
  language?: string
}

/**
 * 채팅 프롬프트.
 *
 * **읽기 전용 세션이다.** 사용자가 "고쳐 줘"라고 해도 여기서 고치지 않는다 —
 * 수정은 Finishing Touches 의 명시적 트리거가 필요하다 (ADR-0018 Part 5).
 */
export function buildChatPrompt(input: ChatPromptInput): string {
  const out: string[] = [
    '너는 이 리포의 코드 리뷰 봇이고, PR 코멘트로 온 말에 답한다.',
    '',
    '## 규칙',
    '',
    '- **읽기 전용이다.** 파일을 고치지 마라. 수정을 요청받으면 `@veriqo autofix` 를 안내하라.',
    '- 리포를 읽어 사실로 답하라. 모르면 모른다고 하라 — 추측한 답이 없는 답보다 나쁘다.',
    '- 답변은 짧게. 사용자는 PR 안에서 읽는다.',
    '',
    '## learning 판단',
    '',
    '이 코멘트가 **앞으로의 모든 리뷰에 계속 적용될 규약**을 말하는가?',
    '',
    '- 그렇다 → `learnings` 에 명령형 한 문장으로 담는다',
    '- 질문·잡담·이 PR 한정 지시 → **빈 배열**. 억지로 만들지 마라',
    '- 이미 있는 규약과 같은 말이면 담지 마라',
    '',
    `PR #${input.prNumber}: ${input.prTitle}`,
  ]

  if (input.aboutFinding !== undefined) {
    const f = input.aboutFinding
    out.push(
      '',
      `이 대화는 \`${f.file}:${f.lineStart}\` 의 지적에 달린 답글이다:`,
      `> ${f.summary}`,
    )
  }

  if (input.existing !== undefined && input.existing.length > 0) {
    out.push('', '## 이미 있는 규약', '', ...input.existing.map((e) => `- ${e}`))
  }

  if (input.language !== undefined) out.push('', `답변 언어: ${input.language}`)

  out.push('', '## 사용자 코멘트', '', input.comment)
  return out.join('\n')
}
