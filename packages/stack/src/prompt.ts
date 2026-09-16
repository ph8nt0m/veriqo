import type { FileDiff } from '@veriqo/core'
import { DIAGRAM_KINDS, RANGE_COMPLEXITY } from './model.js'

/**
 * 레이어 생성 프롬프트 (ADR-0020 정정 A).
 *
 * 규칙이 문서화되어 있고, 그대로 쓴다:
 * - 파일·폴더로 쪼개지 않는다. **변경을 읽고 그룹화한다**
 * - 계약 + 구현 + 테스트는 **한 레이어**다 (셋으로 쪼개지 않는다)
 * - 번호는 **"누군가 이 변경을 설명할 순서"** — 커밋 순서도 diff 순서도 아니다
 * - 레이어 간 의존은 번호로 추론하지 않고 **별도로 적는다**
 * - 파일·디렉터리 경계는 **증거이지 규칙이 아니다**
 */

export const STACK_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['layers'],
  properties: {
    layers: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['number', 'title', 'rationale', 'files', 'dependsOn'],
        properties: {
          number: { type: 'integer', minimum: 1 },
          title: { type: 'string', minLength: 3, maxLength: 80 },
          rationale: {
            type: 'string',
            minLength: 10,
            maxLength: 400,
            description: '왜 이것들이 한 레이어인가. 파일 목록을 나열하지 마라.',
          },
          files: {
            type: 'array',
            minItems: 1,
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['path', 'ranges'],
              properties: {
                path: { type: 'string', minLength: 1 },
                ranges: {
                  type: 'array',
                  minItems: 1,
                  items: {
                    type: 'object',
                    additionalProperties: false,
                    required: ['start', 'end', 'summary', 'complexity'],
                    properties: {
                      start: { type: 'integer', minimum: 1 },
                      end: { type: 'integer', minimum: 1 },
                      summary: { type: 'string', minLength: 5, maxLength: 300 },
                      complexity: { type: 'string', enum: [...RANGE_COMPLEXITY] },
                    },
                  },
                },
              },
            },
          },
          dependsOn: {
            type: 'array',
            items: { type: 'integer', minimum: 1 },
            description: '이 레이어가 의존하는 다른 레이어 번호. 없으면 빈 배열.',
          },
          diagram: {
            type: 'object',
            additionalProperties: false,
            required: ['kind', 'mermaid'],
            description:
              '그릴 만한 구조가 있을 때만. 테스트·설정·문서·미용 편집이면 이 필드를 빼라.',
            properties: {
              kind: { type: 'string', enum: [...DIAGRAM_KINDS] },
              mermaid: { type: 'string', minLength: 10 },
            },
          },
        },
      },
    },
  },
} as const

export type StackPromptInput = {
  files: readonly FileDiff[]
  prTitle?: string
  prDescription?: string
  language?: string
}

/**
 * 프롬프트에 넣을 diff 예산 (ADR-0020 의 200,000자 상한).
 *
 * 처음에 120,000 으로 뒀다가 실측에서 67개 파일 중 **44개가 잘렸다.** 그리고
 * 잘린 파일이 레이어에 없다는 이유로 "모델이 빠뜨렸다"고 기록했다 — 실제로는
 * 우리가 안 보여준 것이다. 예산은 넉넉히 두고, 그래도 넘치면 **누구 탓인지
 * 정확히 적는다.**
 */
export const STACK_DIFF_BUDGET = 200_000

export function buildStackPrompt(
  input: StackPromptInput,
  renderDiff: (files: readonly FileDiff[], budget: number) => { text: string; truncated: boolean },
): string {
  const rendered = renderDiff(input.files, STACK_DIFF_BUDGET)

  const out: string[] = [
    '이 변경을 **레이어**로 나눈다. 레이어는 개발자가 알아볼 수 있는 하나의 step 이다.',
    '',
    '## 규칙',
    '',
    '- **파일·폴더로 쪼개지 마라.** 변경을 읽고 무엇을 하는지로 묶는다.',
    '- **계약 + 구현 + 테스트는 한 레이어다.** 셋으로 쪼개지 마라.',
    '- 번호는 **누군가 이 변경을 설명할 순서**다. 커밋 순서도 diff 순서도 아니다.',
    '- 레이어 간 의존은 번호로 추론되지 않는다 — `dependsOn` 에 **명시적으로** 적어라.',
    '- 파일·디렉터리 경계는 **증거이지 규칙이 아니다.** 레이어가 디렉터리를 넘어도 되고,',
    '  한 디렉터리가 여러 레이어로 쪼개져도 된다.',
    '',
    '## range',
    '',
    '각 파일을 **range**(라인 스팬)로 나누고 range 마다 한 문장 요약을 단다.',
    '요약과 결함이 파일이 아니라 range 에 붙기 때문에, range 가 너무 넓으면 쓸모없어진다.',
    '',
    '- 라인 번호는 **변경 후(new) 파일 기준**이다.',
    '- 삭제만 있는 구간은 range 로 만들지 마라 — 가리킬 라인이 없다.',
    '- `complexity` 는 **읽기 어려움**이지 심각도가 아니다. 단순한 코드에도 결함은 있다.',
    '',
    '## 다이어그램',
    '',
    '변경 성격에 맞는 종류를 **하나만** 고른다:',
    '',
    '| 변경 성격 | 종류 |',
    '|---|---|',
    '| 스키마·타입 | `class` |',
    '| API·요청/응답 흐름 | `sequence` |',
    '| 검증·데이터 이동 | `flowchart` |',
    '| 라이프사이클 전이 | `state` |',
    '| 영속화 | `er` |',
    '',
    '**그릴 만한 구조가 없으면 `diagram` 을 빼라.** 테스트·설정·문서·미용 편집에',
    '억지로 다이어그램을 만들면 읽는 사람의 시간을 뺏는다.',
    '',
  ]

  if (input.prTitle !== undefined) out.push(`## PR`, '', input.prTitle, '')
  if (input.prDescription !== undefined && input.prDescription.trim() !== '') {
    out.push(input.prDescription.trim(), '')
  }
  if (input.language !== undefined) out.push(`제목·요약 언어: ${input.language}`, '')

  if (rendered.truncated) {
    // **자른 사실을 모델에게 말한다.** 안 말하면 안 보이는 파일을 "변경 없음"
    // 으로 취급해 레이어에서 빠뜨린다.
    out.push(
      '> ⚠️ diff 가 예산을 넘어 잘렸다. 보이지 않는 파일이 있다 —',
      '> 보이는 것만으로 레이어를 만들고, 없는 파일을 지어내지 마라.',
      '',
    )
  }

  out.push('## 변경', '', rendered.text)
  return out.join('\n')
}
