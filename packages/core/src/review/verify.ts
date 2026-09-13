import { Ajv } from 'ajv'
import type { Finding, Verdict } from '../finding.js'
import {
  type AssembledPrompt,
  buildPrefix,
  type ContextPack,
  withSuffix,
} from '../prompt/assemble.js'
import { languageInstruction } from './language.js'

/**
 * Stage 2 — 적대적 검증 (ADR-0004).
 *
 * 후보 finding 마다 **반증 과제**를 준다. 검증자는 주장을 옹호하지 않고
 * 틀렸음을 입증하려 한다. 이것이 Stage 1 의 추측성 finding 을 걷어내는 장치다.
 *
 * **검증자는 리뷰어의 추론을 보지 않는다** — 같은 오해를 반복하지 않기 위해서다.
 * finding 과 diff·파일 접근만 준다 (ADR-0004 Stage 2).
 *
 * 캐시 규율: 검증들끼리 프리픽스를 공유한다(같은 diff). 검증할 finding 은
 * **마지막**에 온다 — 그래야 finding 마다 프리픽스가 재사용된다 (ADR-0014 §5).
 */

/** REJECTED 는 게시되지 않는다. Finding 의 `Verdict` 에는 없는 값이다 */
export const VERIFY_VERDICTS = ['CONFIRMED', 'PLAUSIBLE', 'REJECTED'] as const
export type VerifyVerdict = (typeof VERIFY_VERDICTS)[number]

export type VerifyResult = {
  verdict: VerifyVerdict
  /** 반증을 시도한 결과. REJECTED 면 무엇이 이미 막고 있는지 */
  rebuttal: string
  /** 실제로 읽은 코드 경로. `file:line` 을 담는다 */
  evidence?: string
  /**
   * CONFIRMED 의 조건. 진입점부터 결함까지의 실행 경로.
   * 이걸 못 쓰면 CONFIRMED 가 아니다 — PLAUSIBLE 이다.
   */
  reachablePath?: string
}

export const VERIFY_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['verdict', 'rebuttal'],
  properties: {
    verdict: {
      type: 'string',
      enum: [...VERIFY_VERDICTS],
      description:
        'REJECTED=이미 막혀 있거나 리뷰어가 잘못 읽었다 / CONFIRMED=반증 실패 + 실행 경로 확정 / PLAUSIBLE=반증 실패했으나 경로 미확정',
    },
    rebuttal: {
      type: 'string',
      minLength: 1,
      description: '반증을 어떻게 시도했고 무엇을 확인했는지. REJECTED 면 무엇이 막고 있는지',
    },
    evidence: { type: 'string', description: '실제로 읽은 위치. file:line 형식' },
    reachablePath: {
      type: 'string',
      description: 'CONFIRMED 일 때만. 진입점 → 결함까지의 실행 경로',
    },
  },
} as const

const ajv = new Ajv({ allErrors: true, strict: false })
const validate = ajv.compile<VerifyResult>(VERIFY_OUTPUT_SCHEMA)

export function parseVerifyOutput(raw: unknown): VerifyResult | { error: string } {
  if (validate(raw)) return raw
  return { error: ajv.errorsText(validate.errors, { separator: '; ' }) }
}

export const VERIFY_SYSTEM_PROMPT = [
  '너는 코드 리뷰 **검증자**다. 아래 주장이 틀렸음을 입증하는 것이 네 일이다.',
  '',
  '주장을 옹호하지 마라. 다음을 **실제로 코드를 읽어서** 확인하라:',
  '- 그 코드 경로가 정말 실행되는가. 호출자를 Grep 으로 찾아라.',
  '- 방어 코드·타입 제약·호출자 보장으로 이미 막혀 있지 않은가.',
  '- 주장이 전제한 입력이 실제로 도달 가능한가.',
  '- 리뷰어가 코드를 잘못 읽지 않았는가.',
  '',
  '판정:',
  '- `REJECTED` — 이미 막혀 있거나 리뷰어가 잘못 읽었다.',
  '  무엇이 막고 있는지 `file:line` 으로 대라. 근거 없이 REJECTED 하지 마라.',
  '- `CONFIRMED` — 반증하지 못했고, **결함 코드가 실행되는 경로를 댈 수 있다.**',
  '  그 경로를 `reachablePath` 에 써라.',
  '- `PLAUSIBLE` — 반증하지 못했으나 실행 경로를 확정할 수 없다.',
  '',
  '**반증에 실패했다는 이유만으로 CONFIRMED 를 주지 마라.** 경로를 댈 수 있을 때만이다.',
  '',
  '도달 가능성 판단 기준 — 여기서 과하게 엄격하면 전부 PLAUSIBLE 이 되어 판정이 무의미해진다:',
  '- **공개(export) 함수는 그 자체가 진입점이다.** 이 모듈을 쓰는 코드가 호출하면 실행된다.',
  '  `main()` 까지 거슬러 올라갈 필요 없다. 라이브러리·패키지 코드에는 main 이 없다.',
  '- 리포 안에 호출자가 있으면 그 호출자를 경로로 대면 된다.',
  '- 테스트만 호출하는 비공개 함수, 죽은 코드, 도달 불가한 분기는 CONFIRMED 가 아니다.',
  '- 결함이 타입·가드로 이미 불가능하면 REJECTED 다 (PLAUSIBLE 이 아니다).',
  '',
  'PLAUSIBLE 은 "모르겠다"가 아니라 "실행되는지 확인하지 못했다"다. 확인할 수 있으면 확인하라.',
].join('\n')

/** 검증할 finding 을 프롬프트 마지막 구간으로 만든다 */
export function verifySuffix(f: Finding): string {
  const lines = [
    '## 검증할 주장',
    '',
    `위치: \`${f.file}:${f.lineStart}-${f.lineEnd}\``,
    `분류: ${f.category} / ${f.severity} / ${f.type}`,
    '',
    `주장: ${f.summary}`,
    '',
    `주장하는 실패 시나리오: ${f.failureScenario}`,
  ]
  if (f.provenance.ruleSource !== undefined) {
    lines.push('', `근거로 든 룰: ${f.provenance.ruleSource}`)
  }
  lines.push('', '이 주장이 틀렸음을 입증하라. 코드를 직접 읽어라. 추측으로 판정하지 마라.')
  return lines.join('\n')
}

/**
 * 검증 프롬프트를 조립한다.
 *
 * 리뷰어와 **같은 `buildPrefix`** 를 쓰지만 시스템 프롬프트가 다르므로
 * 프리픽스 해시도 다르다 — 리뷰어 캐시와 검증자 캐시는 별개로 유지된다.
 *
 * `config` 의 `language` 를 반영한다. `rebuttal` 은 CLI 에 찍히고
 * `rejected_candidates` 에 영구 저장되는 **사용자 대면 텍스트**다 — Stage 1 만
 * 언어를 맞추면 한 리뷰 안에서 언어가 섞인다.
 */
export function assembleVerifyPrompt(
  pack: ContextPack,
  finding: Finding,
  config?: { language?: string },
): AssembledPrompt {
  const lang = languageInstruction(config?.language)
  const system = lang === undefined ? VERIFY_SYSTEM_PROMPT : `${VERIFY_SYSTEM_PROMPT}\n${lang}`
  return withSuffix(buildPrefix(system, pack), verifySuffix(finding))
}

/**
 * 검증 결과를 finding 에 반영한다.
 *
 * `REJECTED` 는 게시 대상에서 빠지므로 `undefined` 를 돌려준다.
 * `Finding.verdict` 는 CONFIRMED/PLAUSIBLE 2값뿐이다 (ADR-0007).
 */
export function applyVerdict(f: Finding, v: VerifyResult): Finding | undefined {
  if (v.verdict === 'REJECTED') return undefined
  const provenance: Finding['provenance'] = { ...f.provenance, verifiedBy: 'adversarial' }
  return { ...f, verdict: v.verdict as Verdict, provenance }
}
