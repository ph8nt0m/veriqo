import type { CodeRabbitConfig } from '@veriqo/config'
import { Ajv } from 'ajv'
import {
  type AssembledPrompt,
  buildPrefix,
  type ContextPack,
  withSuffix,
} from '../prompt/assemble.js'
import type { WalkthroughData } from '../scm/walkthrough.js'
import { togglesFrom } from '../scm/walkthrough.js'
import { languageInstruction } from './language.js'

/**
 * Walkthrough 내용 생성 (P10).
 *
 * 차원 리뷰어들과 **같은 프리픽스를 공유한다** — 시스템 프롬프트만 다르고
 * diff·룰·진단은 동일하다. 그래서 이 호출의 입력은 거의 전부 캐시에서 읽힌다
 * (ADR-0014 §5). 워크스루를 위해 컨텍스트를 다시 보내지 않는다.
 *
 * **켜진 섹션만 요청한다.** 끈 섹션을 생성하면 토큰과 시간을 버리고, 모델이
 * 쓸데없는 항목을 채우려고 억지 내용을 만든다.
 */

export const SUMMARY_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['highLevelSummary'],
  properties: {
    highLevelSummary: {
      type: 'string',
      minLength: 1,
      description: 'PR 설명에 들어갈 변경 요약. 무엇이 왜 바뀌었는지. 불릿 허용',
    },
    changedFilesSummary: {
      type: 'array',
      description:
        '변경 파일 요약. **관련된 변경은 한 행으로 통합하라** — 소스 1개 + 번역 27개는 2행이다',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['files', 'summary'],
        properties: {
          files: { type: 'array', items: { type: 'string' }, minItems: 1 },
          summary: { type: 'string', minLength: 1 },
        },
      },
    },
    sequenceDiagrams: {
      type: 'array',
      description: 'Mermaid `sequenceDiagram` 소스. 제어 흐름이 바뀐 경우에만. 없으면 빈 배열',
      items: { type: 'string' },
    },
    effort: {
      type: 'object',
      additionalProperties: false,
      required: ['score'],
      description: '리뷰 난이도',
      properties: {
        score: { type: 'integer', minimum: 1, maximum: 5 },
        minutes: { type: 'integer', minimum: 1 },
        rationale: { type: 'string' },
      },
    },
    linkedIssueAssessment: {
      type: 'array',
      description: 'PR 이 닫는다고 한 이슈가 실제로 해결되었는지. 갭이 있으면 적어라',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['ref', 'addressed'],
        properties: {
          ref: { type: 'string' },
          addressed: { type: 'boolean' },
          gap: { type: 'string' },
        },
      },
    },
    suggestedLabels: {
      type: 'array',
      description: '이 변경에 맞는 라벨. 리포에 이미 있는 라벨 이름을 쓰라',
      items: { type: 'string' },
    },
    poem: { type: 'string', description: '변경셋으로 만든 짧은 시' },
  },
} as const

const ajv = new Ajv({ allErrors: true, strict: false })
const validate = ajv.compile<WalkthroughData>(SUMMARY_OUTPUT_SCHEMA)

export function parseSummaryOutput(raw: unknown): WalkthroughData | { error: string } {
  if (validate(raw)) return raw
  return { error: ajv.errorsText(validate.errors, { separator: '; ' }) }
}

/** 워크스루 작성 규칙. 따로 도는 세션과 리뷰 세션에 얹을 때가 같이 쓴다 */
export const WALKTHROUGH_RULES = [
  '규칙:',
  '- 요약은 **무엇이 왜 바뀌었는지**를 쓴다. diff 를 다시 읽어 주는 것이 아니다.',
  '- 관련된 변경은 **한 행으로 통합하라.** 번역 파일 27개가 같은 이유로 바뀌었으면 한 행이다.',
  '- 시퀀스 다이어그램은 **제어 흐름이 실제로 바뀐 경우에만** 만든다. 억지로 만들지 마라.',
  '- 난이도는 리뷰어가 이 변경을 이해하는 데 드는 비용이다. 줄 수가 아니라 얽힘 정도다.',
  '- 확실하지 않은 항목은 **비워 둔다.** 채우려고 추측하지 마라.',
]

const BASE = [
  '너는 이 변경의 **워크스루**를 만든다. 결함을 찾는 것이 아니다 — 그건 다른 패스가 한다.',
  '',
  ...WALKTHROUGH_RULES,
]

/**
 * 리뷰 세션에 **함께** 얹는 워크스루 지시.
 *
 * 워크스루 세션을 따로 띄우면 같은 diff 를 한 번 더 읽는다. 에이전트 프로바이더
 * 에서는 그것만으로 세션 하나다. 리뷰가 한 세션일 때는 그 세션이 같이 쓴다.
 */
export function walkthroughAddendum(config: CodeRabbitConfig): string {
  const lang = languageInstruction(config.language)
  return [
    '## 함께 낼 것: 워크스루',
    '',
    '결함과 **별개로** 이 변경의 워크스루를 `walkthrough` 에 쓴다. 결함 찾기와 섞지 마라 —',
    '워크스루는 결함이 아니라 무엇이 왜 바뀌었는지다.',
    '',
    ...WALKTHROUGH_RULES,
    ...(lang !== undefined ? ['', lang] : []),
    '',
    summarySuffix(config).replace('## 이번 패스: 워크스루 생성', '### 워크스루 항목'),
  ].join('\n')
}

/** 켜진 섹션만 요청한다 — 끈 섹션을 생성하면 토큰과 시간을 버린다 */
export function summarySuffix(config: CodeRabbitConfig): string {
  const t = togglesFrom(config)
  const want: string[] = ['`highLevelSummary`']
  if (t.changedFilesSummary) want.push('`changedFilesSummary`')
  if (t.sequenceDiagrams) want.push('`sequenceDiagrams`')
  if (t.estimateEffort) want.push('`effort`')
  if (t.assessLinkedIssues) want.push('`linkedIssueAssessment`')
  if (t.suggestedLabels) want.push('`suggestedLabels`')
  if (t.poem) want.push('`poem`')

  const lines = ['## 이번 패스: 워크스루 생성', '', `채울 항목: ${want.join(' · ')}`]
  const skip = [
    'changedFilesSummary',
    'sequenceDiagrams',
    'effort',
    'linkedIssueAssessment',
    'suggestedLabels',
    'poem',
  ].filter((k) => !want.includes(`\`${k}\``))
  if (skip.length > 0) {
    lines.push('', `**비워 둘 항목**(설정에서 껐다): ${skip.map((k) => `\`${k}\``).join(' · ')}`)
  }
  const instructions = config.reviews?.high_level_summary_instructions
  if (typeof instructions === 'string' && instructions.trim() !== '') {
    lines.push('', '요약 형식 지시:', instructions.trim())
  }
  return lines.join('\n')
}

/**
 * 워크스루 프롬프트를 조립한다.
 *
 * 리뷰어와 **같은 `buildPrefix`** 를 쓰되 시스템 프롬프트가 다르므로 프리픽스
 * 해시도 다르다. 워크스루 호출끼리는 프리픽스를 공유한다.
 */
export function assembleSummaryPrompt(
  pack: ContextPack,
  config: CodeRabbitConfig,
): AssembledPrompt {
  const lines = [...BASE]
  const lang = languageInstruction(config.language)
  if (lang !== undefined) lines.push(lang)
  return withSuffix(buildPrefix(lines.join('\n'), pack), summarySuffix(config))
}
