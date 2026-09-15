import { ACTION_SPECS, type TouchAction } from './actions.js'
import type { Instruction } from './pipeline.js'

/**
 * 액션별 쓰기 프롬프트 (ADR-0018 Part 2).
 *
 * 액션마다 다른 것은 **무엇을 고치라는 지시**뿐이고, 공통 규칙은 하나다:
 * **시킨 것만 고친다.** 수정 세션은 되돌리기 어려우므로 범위를 넘으면
 * 사용자가 요청하지 않은 변경이 커밋에 남는다.
 */

/**
 * 모든 액션에 붙는 규칙.
 *
 * 각 줄이 실제 실패를 막는다:
 * - 범위 밖 수정 → 사용자가 요청하지 않은 변경이 커밋에 섞인다
 * - 포맷 전체 재실행 → diff 가 부풀어 리뷰가 불가능해진다
 * - 의존성 추가 → 락파일이 바뀌고 빌드가 다른 이유로 깨진다
 * - 테스트 삭제 → 실패를 "고친" 것처럼 보이게 만드는 가장 쉬운 길이다
 */
export const COMMON_RULES: readonly string[] = [
  '**시킨 것만 고친다.** 눈에 띄는 다른 문제를 보더라도 건드리지 마라.',
  '포맷터를 리포 전체에 돌리지 마라. 고친 줄 주변만 원래 스타일에 맞춘다.',
  '의존성을 추가·제거·업그레이드하지 마라.',
  '**테스트를 지우거나 스킵 처리하지 마라.** 실패를 없애는 것과 고치는 것은 다르다.',
  '설정 파일(CI·린터·빌드)은 그 액션이 명시적으로 요구할 때만 건드린다.',
  '고칠 수 없으면 **고치지 말고 그대로 두라.** 추측으로 바꾼 코드가 없는 것보다 나쁘다.',
]

export type PromptContext = {
  /** PR 제목. 무엇을 하는 변경인지 알려 준다 */
  prTitle: string
  /** 브랜치 이름 */
  branch: string
  /** 프로젝트 규약. `.veriqo/rules.md`·CLAUDE.md 등에서 온다 */
  projectRules?: string
  /** 언어. 설명·주석을 이 언어로 쓴다 */
  language?: string
}

export type AutofixInput = { instructions: readonly Instruction[] }
export type FixCiInput = {
  /** 실패한 체크 이름과 로그 */
  failures: Array<{ name: string; log: string }>
}
export type DocstringsInput = {
  /** 건드린 파일 중 문서가 없는 함수 */
  targets: Array<{ file: string; line: number; text: string }>
  /** 설정의 `code_generation.docstrings.path_instructions` */
  pathInstructions?: string
}
export type UnitTestsInput = {
  files: readonly string[]
  pathInstructions?: string
}
export type RecipeInput = { name: string; instructions: string }

export type TouchPromptInput =
  | { action: 'autofix'; ctx: PromptContext; input: AutofixInput }
  | { action: 'fix_ci'; ctx: PromptContext; input: FixCiInput }
  | { action: 'docstrings'; ctx: PromptContext; input: DocstringsInput }
  | { action: 'unit_tests'; ctx: PromptContext; input: UnitTestsInput }
  | { action: 'simplify'; ctx: PromptContext; input: { files: readonly string[] } }
  | { action: 'resolve_merge_conflict'; ctx: PromptContext; input: { files: readonly string[] } }
  | { action: 'recipe'; ctx: PromptContext; input: RecipeInput }

export function buildTouchPrompt(req: TouchPromptInput): string {
  const head = [
    `너는 이 리포에서 **${title(req)}** 를 수행한다.`,
    '',
    '## 규칙',
    '',
    ...COMMON_RULES.map((r) => `- ${r}`),
    '',
    '## 맥락',
    '',
    `PR 제목: ${req.ctx.prTitle}`,
    `브랜치: ${req.ctx.branch}`,
    ...(req.ctx.language !== undefined ? [`설명·주석 언어: ${req.ctx.language}`] : []),
    '',
  ]

  if (req.ctx.projectRules !== undefined && req.ctx.projectRules.trim() !== '') {
    head.push('## 프로젝트 규약', '', req.ctx.projectRules.trim(), '')
  }

  head.push('## 할 일', '', ...body(req))
  return head.join('\n')
}

function title(req: TouchPromptInput): string {
  if (req.action === 'recipe') return `커스텀 레시피 \`${req.input.name}\``
  return ACTION_SPECS[req.action as TouchAction].label
}

function body(req: TouchPromptInput): string[] {
  switch (req.action) {
    case 'autofix':
      return [
        '아래 지적을 고친다. **각 지시문이 요구하는 것만** 고치고, 지시문이',
        '가리키지 않는 것은 그대로 둔다.',
        '',
        ...req.input.instructions.flatMap((i) => [`### ${i.file}`, '', i.prompt, '']),
        '지시문이 서로 충돌하면 **고치지 말고** 어느 둘이 충돌하는지 설명하라.',
      ]

    case 'fix_ci':
      return [
        '아래 CI 실패를 고친다. 로그가 가리키는 **원인**을 고치고, 증상을',
        '가리지 마라 — 테스트를 지우거나 체크를 끄는 것은 수정이 아니다.',
        '',
        // **인프라 파일을 건드리지 않는다** (ADR-0018 개정). CI 설정이 아니라
        // 코드가 깨진 경우가 대부분이고, 설정을 고치면 실패가 숨는다.
        '워크플로 파일·러너 설정·시크릿은 건드리지 마라. 실패가 정말 설정',
        '때문이면 고치지 말고 그렇게 보고하라.',
        '',
        ...req.input.failures.flatMap((f) => [
          `### ${f.name}`,
          '',
          '```',
          f.log.slice(-4000),
          '```',
          '',
        ]),
      ]

    case 'docstrings':
      return [
        '아래 함수에 문서 주석을 단다. **동작을 바꾸지 마라** — 주석만 더한다.',
        '',
        '주변 코드의 문서 스타일을 따른다. 리포가 JSDoc 을 쓰면 JSDoc, ',
        'docstring 을 쓰면 docstring 이다. **새 스타일을 도입하지 마라.**',
        '',
        ...(req.input.pathInstructions !== undefined
          ? ['추가 지시:', req.input.pathInstructions, '']
          : []),
        ...req.input.targets.map((t) => `- ${t.file}:${t.line} \`${t.text}\``),
      ]

    case 'unit_tests':
      return [
        '아래 파일의 변경에 대한 단위 테스트를 더한다.',
        '',
        '**프로젝트의 기존 테스트 프레임워크를 쓴다.** 새 프레임워크나 러너를',
        '도입하지 마라 — 기존 테스트 파일을 먼저 읽고 그 형태를 따른다.',
        '',
        '테스트가 **실제로 실패할 수 있어야** 한다. 항상 통과하는 테스트는',
        '없는 것보다 나쁘다 — 깨지지 않는다는 거짓 신호를 준다.',
        '',
        ...(req.input.pathInstructions !== undefined
          ? ['추가 지시:', req.input.pathInstructions, '']
          : []),
        ...req.input.files.map((f) => `- ${f}`),
      ]

    case 'simplify':
      return [
        '아래 파일에서 **이번 변경이 건드린 부분**을 단순화한다.',
        '',
        '**동작을 바꾸지 마라.** 단순화는 읽기 쉬워지는 것이지 달라지는 것이',
        '아니다. 동작이 바뀔 것 같으면 그 자리는 그대로 두라.',
        '',
        '이름 바꾸기·파일 이동·구조 재편은 하지 마라 — diff 가 부풀어',
        '무엇이 단순해졌는지 볼 수 없게 된다.',
        '',
        ...req.input.files.map((f) => `- ${f}`),
      ]

    case 'resolve_merge_conflict':
      return [
        '아래 파일의 머지 충돌을 푼다.',
        '',
        '**한쪽을 고르는 것이 기본이 아니다.** 양쪽 의도를 모두 살리도록',
        '코드를 재구성해도 된다 — 충돌 hunk 를 넘어서는 변경이 필요하면 하라.',
        '',
        '끝내기 전에 확인할 것 셋:',
        '1. 충돌 마커(`<<<<<<<`·`=======`·`>>>>>>>`)가 남아 있지 않다',
        '2. 머지 인덱스가 정리됐다 (`git status` 에 `U` 가 없다)',
        '3. 빌드·린트가 돈다',
        '',
        ...req.input.files.map((f) => `- ${f}`),
      ]

    case 'recipe':
      return [
        '아래 지시문을 그대로 수행한다.',
        '',
        req.input.instructions.trim(),
        '',
        '지시문이 위의 공통 규칙과 충돌하면 **공통 규칙이 이긴다.** 그 경우',
        '수행하지 말고 무엇이 충돌하는지 보고하라.',
      ]
  }
}

/** 커밋 메시지. 액션과 무엇을 고쳤는지 담는다 */
export function commitMessage(req: TouchPromptInput, count?: number): string {
  const what = req.action === 'recipe' ? req.input.name : ACTION_SPECS[req.action].label
  const n = count === undefined ? '' : ` (${count}건)`
  return [
    `chore(veriqo): ${what}${n}`,
    '',
    'Veriqo Finishing Touches 가 만든 변경이다.',
    '빌드 검증 결과는 PR 코멘트를 참고하라.',
  ].join('\n')
}
