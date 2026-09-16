import type { PathInstruction } from './filters.js'
import { compileFilters, DEFAULT_PATH_FILTERS, decidePath, instructionsFor } from './filters.js'
import type { CodeRabbitConfig } from './generated/types.js'

/**
 * 설정 라이브 Preview (ADR-0020).
 *
 * **값이 아니라 결과를 보여준다.** `profile: chill` 이 무슨 뜻인지 설명하는
 * 대신 "이 설정이면 minor 미만은 게시되지 않는다"를 보여준다 — 설정 화면의
 * 흔한 실패는 사용자가 키를 바꾸고도 무엇이 달라지는지 모르는 것이다.
 *
 * **순수 함수다.** 리뷰를 돌리지 않고 계산할 수 있는 것만 다룬다. 모델이
 * 무엇을 지적할지는 여기서 알 수 없고, 아는 척하면 안 된다.
 */

export type PreviewInput = {
  config: CodeRabbitConfig
  /** 지금 변경된 파일. 없으면 경로 관련 항목을 비운다 */
  files?: readonly string[]
}

export type PreviewRow = {
  label: string
  value: string
  /** 왜 이 값이 이런 결과를 내는지 */
  effect?: string
  /** 주의가 필요한 설정. 조용해지는 쪽은 눈에 띄어야 한다 */
  warn?: boolean
}

export type ConfigPreview = {
  rows: PreviewRow[]
  /** 경로 필터가 제외할 파일. **이름을 보여준다** — 개수만으로는 실수를 못 잡는다 */
  excluded: Array<{ path: string; rule: string }>
  /** 걸리는 path instruction */
  instructions: Array<{ path: string; files: number }>
  /** 계산할 수 없는 것. **모른다고 말한다** */
  unknown: string[]
}

/** strictness → 게시 임계 (core 의 `thresholdsFor` 와 같은 표) */
const STRICTNESS_EFFECT: Record<number, string> = {
  1: 'info 이상 게시 · PLAUSIBLE 도 게시',
  2: 'minor 이상 게시 · PLAUSIBLE 보류',
  3: 'major 이상 게시 · PLAUSIBLE 보류',
}

export function configPreview(input: PreviewInput): ConfigPreview {
  const c = input.config
  const rows: PreviewRow[] = []
  const unknown: string[] = []

  const profile = c.reviews?.profile ?? 'chill'
  rows.push({
    label: 'profile',
    value: String(profile),
    effect:
      profile === 'assertive'
        ? '낮은 심각도까지 인라인으로 올린다'
        : '낮은 심각도는 워크스루의 접힌 섹션으로 옮긴다 (버리지 않는다)',
  })

  // ADR-0009 의 기본값과 같아야 한다. 여기서 다른 기본을 쓰면 화면이 거짓말을 한다.
  const strictness = 2
  rows.push({
    label: '게시 임계',
    value: `strictness ${strictness}`,
    effect: STRICTNESS_EFFECT[strictness] ?? '알 수 없다',
  })

  const language = c.language
  rows.push({
    label: '언어',
    value: language === undefined ? '지정 안 함' : String(language),
    effect: language === undefined ? '모델 기본값을 쓴다' : '지적과 요약을 이 언어로 쓴다',
  })

  const autoReview = c.reviews?.auto_review?.enabled
  rows.push({
    label: '자동 리뷰',
    value: autoReview === false ? '꺼짐' : '켜짐',
    ...(autoReview === false
      ? { effect: '**PR 이 열려도 리뷰하지 않는다.** 명령으로만 돈다', warn: true }
      : {}),
  })

  const optOut = (c as { knowledge_base?: { opt_out?: boolean } }).knowledge_base?.opt_out
  if (optOut === true) {
    rows.push({
      label: 'knowledge_base.opt_out',
      value: '켜짐',
      effect: '**learnings 를 저장하지 않고 기존 것을 지운다.** 되돌릴 수 없다',
      warn: true,
    })
  }

  const delay = (c as { knowledge_base?: { learnings?: { approval_delay?: number } } })
    .knowledge_base?.learnings?.approval_delay
  rows.push({
    label: 'learnings 승인 지연',
    value: `${delay ?? 0}일`,
    effect: (delay ?? 0) === 0 ? '만들면 바로 적용된다' : `${delay}일 뒤 자동 승인된다`,
  })

  const touches = (c.reviews as { finishing_touches?: Record<string, { enabled?: boolean }> })
    ?.finishing_touches
  if (touches !== undefined) {
    const off = Object.entries(touches)
      .filter(([, v]) => v?.enabled === false)
      .map(([k]) => k)
    if (off.length > 0) {
      rows.push({
        label: '꺼진 Finishing Touches',
        value: off.join(', '),
        effect: '체크박스가 안 나오고 명령도 거부된다',
      })
    }
  }

  // 경로 필터 — **제외될 파일 이름을 보여준다.**
  const declared = (c.reviews?.path_filters ?? []) as string[]
  const rules = compileFilters([...DEFAULT_PATH_FILTERS, ...declared])
  const excluded: ConfigPreview['excluded'] = []
  for (const f of input.files ?? []) {
    const d = decidePath(f, rules)
    if (!d.included && d.rule !== undefined) excluded.push({ path: f, rule: d.rule.pattern })
  }
  rows.push({
    label: '경로 필터',
    value: `${declared.length}개 추가 (기본 ${DEFAULT_PATH_FILTERS.length}개)`,
    ...(input.files === undefined
      ? {}
      : { effect: `이 변경에서 ${excluded.length}개 파일이 제외된다` }),
  })

  // path instructions — 어느 것이 몇 개 파일에 걸리나
  const pathInstructions = (c.reviews?.path_instructions ?? []) as PathInstruction[]
  const instructions = pathInstructions.map((pi) => ({
    path: pi.path,
    files: (input.files ?? []).filter((f) => instructionsFor(f, [pi]).length > 0).length,
  }))

  if (input.files === undefined) {
    // **모르는 것을 아는 척하지 않는다.** 변경 파일이 없으면 경로 관련 결과는
    // 계산할 수 없다.
    unknown.push('변경 파일을 몰라 경로 필터·path instruction 의 실제 적용을 계산하지 못했다')
  }
  unknown.push('모델이 무엇을 지적할지는 리뷰를 돌려야 안다')

  return { rows, excluded, instructions, unknown }
}

/**
 * 설정 키 검색 (`⌘K`).
 *
 * **점 표기 경로로 찾는다.** 사용자가 아는 것은 문서의 키 이름이지 우리
 * 내부 구조가 아니다.
 */
export function searchConfigKeys(config: CodeRabbitConfig, query: string): string[] {
  const q = query.trim().toLowerCase()
  if (q === '') return []
  const out: string[] = []

  const walk = (node: unknown, path: string): void => {
    if (out.length >= 50) return
    if (path !== '' && path.toLowerCase().includes(q)) out.push(path)
    if (node === null || typeof node !== 'object' || Array.isArray(node)) return
    for (const [k, v] of Object.entries(node)) walk(v, path === '' ? k : `${path}.${k}`)
  }
  walk(config, '')
  return out
}
