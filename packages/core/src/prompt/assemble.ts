import { createHash } from 'node:crypto'
import type { FileDiff } from '../diff/parse.js'

/**
 * 프롬프트 조립 — 캐시 프리픽스 규율 (ADR-0014 §5).
 *
 * 프롬프트 캐시는 **세션 동일성이 아니라 요청 프리픽스의 내용**으로 키가 잡힌다.
 * 따라서 차원별 지시문을 앞이나 중간에 넣으면 캐시가 전부 깨진다.
 *
 *   [안정 구간 — 모든 차원 리뷰어에게 바이트 동일]
 *     시스템 프롬프트 → 룰(정렬 직렬화) → 참조문서 → 변경파일 → 린터진단 → PR메타
 *   [← 캐시 프리픽스]
 *   [가변 구간 — 항상 마지막]
 *     차원별 지시문
 *
 * 안정 구간에 타임스탬프·랜덤 ID 가 하나라도 들어가면 히트율이 0 이 된다.
 */

export type RuleEntry = {
  /** `.veriqo/rules.md`, `CLAUDE.md:12`, 룰 id 등 */
  source: string
  text: string
  /** 이 룰이 적용되는 글로브. 없으면 전역 */
  scope?: string
  /**
   * 낮을수록 먼저다. 기본 0.
   *
   * **path instructions 가 learnings 보다 우선한다** (ADR-0008). `source` 로만
   * 정렬하면 `learning:…` 이 `path_instructions:…` 보다 앞에 와서 순서가
   * 뒤집힌다 — 알파벳이 우선순위를 정하게 두면 안 된다.
   */
  priority?: number
}

export type ReferenceDoc = { path: string; text: string }

export type LinterDiagnostic = {
  file: string
  line: number
  /** `eslint:no-floating-promises` */
  rule: string
  message: string
  severity: 'error' | 'warning' | 'info'
}

export type PrMeta = {
  title?: string
  description?: string
  /** 링크된 이슈 본문. intent-gap 차원이 쓴다 */
  linkedIssues?: Array<{ ref: string; title: string; body: string }>
  /** 기존 리뷰 코멘트. 중복 제안을 막는다 (ADR-0009) */
  existingComments?: Array<{ path?: string; line?: number; body: string }>
}

export type ContextPack = {
  /** 변경 파일의 diff */
  files: readonly FileDiff[]
  /** 변경 파일의 전문. 예산 내에 들어갈 때만 */
  fileContents?: ReadonlyMap<string, string>
  rules: readonly RuleEntry[]
  referenceDocs: readonly ReferenceDoc[]
  linterDiagnostics: readonly LinterDiagnostic[]
  pr?: PrMeta
  /**
   * 링크된 리포에서 찾은 사용처 후보 (`renderUsages` 출력).
   *
   * 이미 렌더링된 텍스트를 받는다 — 스캔은 git 을 돌려야 하는 I/O 이고
   * 프롬프트 조립은 순수해야 테스트가 쉽다.
   */
  linkedRepos?: string
}

/** 리뷰 차원 (ADR-0004). 기본 6개 전부 활성이다. */
export const DIMENSIONS = [
  'correctness',
  'security',
  'data-integrity',
  'blast-radius',
  'project-rules',
  'intent-gap',
] as const
export type Dimension = (typeof DIMENSIONS)[number]

const SEPARATOR = '\n\n---\n\n'

/**
 * 안정 구간 섹션의 출처.
 *
 * `generated` — Veriqo 가 만든 텍스트. 실행마다 달라질 수 있으므로 감사 대상이다.
 * `verbatim`  — 리포·SCM 에서 그대로 가져온 내용. 같은 입력이면 같은 바이트이므로
 *               감사하면 **오탐만 난다** (리뷰 대상 코드에 UUID 가 있으면 리뷰 불가).
 */
export type SectionOrigin = 'generated' | 'verbatim'
type Section = { key: string; origin: SectionOrigin; text: string }

/** 안정 구간 섹션을 만든다. 순서와 내용이 결정론적이어야 한다. */
function stableSections(pack: ContextPack): Section[] {
  const out: Section[] = []

  // ① 룰 — (우선순위, source) 로 정렬한다. source 만 쓰면 파일 시스템 순회
  //    순서에는 안 기대지만 **알파벳이 우선순위를 정하게 된다**.
  if (pack.rules.length > 0) {
    const sorted = [...pack.rules].sort((a, b) => {
      const pa = a.priority ?? 0
      const pb = b.priority ?? 0
      if (pa !== pb) return pa - pb
      return a.source < b.source ? -1 : a.source > b.source ? 1 : 0
    })
    const body = sorted
      .map((r) => {
        const head = r.scope !== undefined ? `${r.source} (범위: ${r.scope})` : r.source
        return `### ${head}\n${r.text.trimEnd()}`
      })
      .join('\n\n')
    // 우선순위가 섞여 있을 때만 그 사실을 적는다. 항상 적으면 규약이 한
    // 종류뿐인 리포의 프리픽스에 쓸모없는 문장이 붙는다.
    const mixed = new Set(sorted.map((r) => r.priority ?? 0)).size > 1
    const preamble = mixed
      ? '이 리포의 규약이다. 위반을 지적하라.\n**충돌하면 위에 있는 것을 따른다.**'
      : '이 리포의 규약이다. 위반을 지적하라.'
    out.push({
      key: 'rules',
      origin: 'verbatim',
      text: `## 프로젝트 규약\n\n${preamble}\n\n${body}`,
    })
  }

  // ② 참조 문서 — 경로로 정렬
  if (pack.referenceDocs.length > 0) {
    const sorted = [...pack.referenceDocs].sort((a, b) =>
      a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
    )
    const body = sorted.map((d) => `### ${d.path}\n${d.text.trimEnd()}`).join('\n\n')
    out.push({
      key: 'docs',
      origin: 'verbatim',
      text: `## 참조 문서\n\n아키텍처·스키마·API 스펙이다. 판단의 근거로 쓰라.\n\n${body}`,
    })
  }

  // ③ 변경 — 파일 경로로 정렬
  const files = [...pack.files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  const diffBody = files.map((f) => renderFileDiff(f, pack.fileContents?.get(f.path))).join('\n\n')
  const withFull = pack.fileContents?.size ?? 0
  // 전문을 실었으면 다시 열지 말라고 알린다 — 툴 한 번이 모델 응답 한 번이다.
  const fullNote =
    withFull > 0
      ? `바뀐 파일 ${withFull}개는 **변경 후 전문이 각 diff 아래에 있다** (줄 번호 포함). 그 파일들을 툴로 다시 열지 마라 — 툴은 이 PR 밖의 파일(호출하는 쪽·설정·테스트)을 볼 때만 쓴다.\n\n`
      : ''
  out.push({ key: 'diff', origin: 'verbatim', text: `## 변경\n\n${fullNote}${diffBody}` })

  // ④ 린터 진단 — 이미 잡힌 것을 다시 지적하지 않게 알려준다 (ADR-0014 §5 값싼 경로 우선)
  if (pack.linterDiagnostics.length > 0) {
    const sorted = [...pack.linterDiagnostics].sort(
      (a, b) =>
        (a.file < b.file ? -1 : a.file > b.file ? 1 : 0) ||
        a.line - b.line ||
        (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0),
    )
    const body = sorted
      .map((d) => `- ${d.file}:${d.line} [${d.severity}] ${d.message} (${d.rule})`)
      .join('\n')
    // 린터 출력은 Veriqo 가 툴을 돌려 만든 것이다 — 절대 경로·임시 디렉터리가
    // 섞이면 실행마다 프리픽스가 달라지므로 감사 대상이다.
    out.push({
      key: 'diagnostics',
      origin: 'generated',
      text: `## 정적분석이 이미 보고한 것\n\n아래는 린터가 이미 잡았다. **다시 지적하지 마라.**\n\n${body}`,
    })
  }

  // ⑤ 링크된 리포의 사용처 후보 — diff 다음, PR 메타 앞.
  //    변경을 본 뒤에 "저쪽에서 이 이름을 쓴다"를 읽어야 뜻이 통한다.
  if (pack.linkedRepos !== undefined && pack.linkedRepos.trim() !== '') {
    // 파일 경로·줄 번호가 들어 있지만 전부 링크 리포 **안의** 상대 경로다.
    // 절대 경로나 임시 디렉터리가 섞이면 캐시가 깨지므로 감사 대상으로 둔다.
    out.push({ key: 'linked', origin: 'generated', text: pack.linkedRepos.trimEnd() })
  }

  // ⑥ PR 메타 — 키 순서를 고정한다
  if (pack.pr !== undefined) {
    const parts: string[] = []
    if (pack.pr.title !== undefined) parts.push(`### 제목\n${pack.pr.title}`)
    if (pack.pr.description !== undefined) parts.push(`### 설명\n${pack.pr.description}`)
    if (pack.pr.linkedIssues !== undefined && pack.pr.linkedIssues.length > 0) {
      const issues = [...pack.pr.linkedIssues]
        .sort((a, b) => (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0))
        .map((i) => `#### ${i.ref} ${i.title}\n${i.body.trimEnd()}`)
        .join('\n\n')
      parts.push(`### 링크된 이슈\n${issues}`)
    }
    if (pack.pr.existingComments !== undefined && pack.pr.existingComments.length > 0) {
      const comments = pack.pr.existingComments
        .map((c) => {
          const loc =
            c.path !== undefined ? `${c.path}${c.line !== undefined ? `:${c.line}` : ''} ` : ''
          return `- ${loc}${c.body.replace(/\s+/g, ' ').trim()}`
        })
        .join('\n')
      parts.push(
        `### 기존 리뷰 코멘트\n이미 지적된 내용이다. **중복 제안을 하지 마라.**\n${comments}`,
      )
    }
    if (parts.length > 0) {
      out.push({ key: 'pr', origin: 'verbatim', text: `## PR 컨텍스트\n\n${parts.join('\n\n')}` })
    }
  }

  return out
}

/**
 * 파일 하나의 diff 를 프롬프트용으로 렌더한다.
 *
 * pre-merge 체크도 이것을 쓴다 (ADR-0017). 체크 프롬프트에 **경로만** 넣었더니
 * 모델이 "diff 를 확인할 수 없어 판정하지 못했다"를 돌려줬다 — 툴이 읽기
 * 전용이라 `git diff` 를 돌릴 수 없으므로 내용은 프롬프트로만 들어간다.
 */
export function renderFileDiff(f: FileDiff, fullContent: string | undefined): string {
  const head = `### ${f.path}${f.oldPath !== undefined && f.oldPath !== f.path ? ` (이전: ${f.oldPath})` : ''} — ${f.kind}`
  if (f.binary) return `${head}\n\n(바이너리 파일)`

  const hunks = f.hunks
    .map((h) => {
      const lines = h.lines
        .map((l) => {
          const marker = l.kind === 'add' ? '+' : l.kind === 'del' ? '-' : ' '
          // 라인 번호를 붙여야 리뷰어가 정확한 위치를 지목할 수 있다.
          // patchId 와 달리 프롬프트에서는 라인 번호가 필요하다.
          const n = l.newLine ?? l.oldLine
          return `${String(n ?? '').padStart(5)} ${marker}${l.text}`
        })
        .join('\n')
      return `\`\`\`diff\n@@ ${h.heading}\n${lines}\n\`\`\``
    })
    .join('\n\n')

  const full =
    fullContent !== undefined
      ? `\n\n<details>\n<summary>파일 전문 (변경 후)</summary>\n\n\`\`\`\n${fullContent.trimEnd()}\n\`\`\`\n\n</details>`
      : ''
  return `${head}\n\n${hunks}${full}`
}

/**
 * 차원별 지시문. **프롬프트의 마지막에만 붙는다.**
 * 여기 내용이 달라도 앞의 프리픽스는 바이트 동일하므로 캐시가 유지된다.
 */
export const DIMENSION_INSTRUCTIONS: Record<Dimension, string> = {
  correctness: [
    '## 이번 패스의 관점: functional correctness',
    '',
    '로직 오류만 본다. off-by-one, null·경계 처리 누락, 잘못된 조건, 알고리즘 실수,',
    '미처리 엣지케이스, 에러 처리 누락, 경쟁 조건.',
    '스타일·네이밍·구조는 이 패스의 대상이 아니다.',
  ].join('\n'),
  security: [
    '## 이번 패스의 관점: security and privacy',
    '',
    '악용을 가능하게 하거나 민감 데이터를 노출하는 것만 본다.',
    '인증·인가 우회, 인젝션, XSS, SSRF, open redirect, 안전하지 않은 역직렬화,',
    'path traversal, 시크릿 노출, 약한 암호, 신뢰 경계 위반.',
  ].join('\n'),
  'data-integrity': [
    '## 이번 패스의 관점: data integrity and integration',
    '',
    '데이터를 오염시키거나 API·스키마 계약을 깨는 것만 본다.',
    '트랜잭션 경계, 스키마 불일치, 되돌릴 수 없는 마이그레이션, 정합성 파괴,',
    '직렬화 경계에서의 타입 불일치.',
  ].join('\n'),
  'blast-radius': [
    '## 이번 패스의 관점: 변경이 깨는 호출자',
    '',
    '이 변경이 **다른 코드를 깨뜨리는지**만 본다.',
    '공개 시그니처·계약 변경, 제거된 export, 동작이 바뀐 공용 함수.',
    '',
    '**호출자를 실제로 찾아보지 않고 판정하지 마라.** grep 으로 확인하라.',
    '확인하지 못했으면 그 finding 을 만들지 마라.',
  ].join('\n'),
  'project-rules': [
    '## 이번 패스의 관점: 프로젝트 규약 위반',
    '',
    '위 "프로젝트 규약" 섹션에 적힌 것의 위반만 본다.',
    '일반적인 베스트프랙티스가 아니라 **이 리포가 명시한 규약**이다.',
    'finding 마다 어느 규약의 어느 줄을 위반했는지 provenance.ruleSource 에 적으라.',
  ].join('\n'),
  'intent-gap': [
    '## 이번 패스의 관점: 의도와 구현의 불일치',
    '',
    'PR 설명·링크된 이슈가 말하는 것과 실제 변경이 다른 부분만 본다.',
    '요구사항 누락, 범위를 벗어난 변경, 설명과 반대로 동작하는 코드.',
    'PR 컨텍스트가 없으면 finding 을 만들지 마라.',
  ].join('\n'),
}

export type AssembleOptions = {
  systemPrompt: string
  pack: ContextPack
  dimension: Dimension
}

export type AssembledPrompt = {
  /** 캐시 프리픽스. 모든 차원에서 바이트 동일해야 한다 */
  prefix: string
  /** 차원별 지시문. 프리픽스 뒤에만 온다 */
  suffix: string
  /** 실제로 모델에 보낼 전체 */
  full: string
  /** 프리픽스 해시. 캐시 히트 가능성을 테스트로 검증하는 데 쓴다 */
  prefixHash: string
  /**
   * 프리픽스 중 **Veriqo 가 생성한** 부분만 이어붙인 것. `auditPrefix` 의 입력이다.
   *
   * 프리픽스 전체를 감사하면 리뷰 대상 코드에 UUID·`/tmp` 경로·타임스탬프가
   * 하나라도 있으면 리뷰가 중단된다 — 흔한 코드일수록 리뷰가 불가능해진다.
   * 그런 내용은 **입력**이고, 같은 입력은 같은 바이트를 만들므로 캐시를 깨지 않는다.
   */
  auditable: string
}

export type BuiltPrefix = {
  prefix: string
  auditable: string
  prefixHash: string
}

/**
 * 안정 구간을 만든다. 리뷰어와 검증자가 **같은 빌더**를 쓴다 —
 * 섹션 조립이 두 곳으로 갈리면 한쪽만 고쳐지고 캐시 규율이 조용히 깨진다.
 *
 * 붙일 가변 구간(차원 지시문 / 검증할 finding)은 호출자가 마지막에 이어붙인다.
 */
export function buildPrefix(systemPrompt: string, pack: ContextPack): BuiltPrefix {
  const sections = stableSections(pack)
  const prefix = [systemPrompt.trimEnd(), ...sections.map((s) => s.text)].join(SEPARATOR)
  const auditable = [
    systemPrompt.trimEnd(),
    ...sections.filter((s) => s.origin === 'generated').map((s) => s.text),
  ].join(SEPARATOR)
  return {
    prefix,
    auditable,
    prefixHash: createHash('sha256').update(prefix, 'utf8').digest('hex').slice(0, 16),
  }
}

/** 가변 구간을 프리픽스 뒤에 붙인다. 순서를 한 곳에서만 정한다 */
export function withSuffix(built: BuiltPrefix, suffix: string): AssembledPrompt {
  return {
    prefix: built.prefix,
    suffix,
    full: `${built.prefix}${SEPARATOR}${suffix}`,
    prefixHash: built.prefixHash,
    auditable: built.auditable,
  }
}

/**
 * 여섯 관점을 **한 세션**에서 보는 지시.
 *
 * 관점마다 세션을 띄우면 세션 여섯이 같은 파일을 각자 처음부터 읽는다. 에이전트
 * 프로바이더(Devin)에서는 세션 하나가 몇 분에서 수십 분이고, 실측으로 후보 9개 중
 * 4개가 관점 간 중복이었다 — 같은 README 결함이 카테고리만 바꿔 두 번 게시됐다.
 *
 * 관점별 지시의 "~만 본다"는 **그 관점 안의 범위**다. 한 세션에서는 전부 적용한다.
 */
export const COMBINED_INSTRUCTIONS = [
  '## 이번 패스: 모든 관점을 한 번에',
  '',
  '아래 여섯 관점을 **전부** 적용해 한 번에 리뷰한다. 관점마다 따로 훑지 말고, 코드를',
  '한 번 읽으며 모든 관점으로 본다. 각 관점의 "~만 본다"는 그 관점 안의 범위를 뜻한다.',
  '',
  '- **결함 하나는 finding 하나다.** 여러 관점에 걸리는 결함은 가장 맞는 category 하나로',
  '  한 번만 쓴다.',
  '- 관점 하나에서 아무것도 못 찾았다고 억지로 채우지 마라.',
  '',
  ...DIMENSIONS.map((d) => DIMENSION_INSTRUCTIONS[d].replace(/^## /, '### ')),
].join('\n')

/** 여섯 관점을 한 세션에서 보는 프롬프트. `extra` 는 같은 세션에서 함께 낼 것 */
export function assembleCombinedPrompt(
  opts: Omit<AssembleOptions, 'dimension'>,
  extra?: string,
): AssembledPrompt {
  return withSuffix(
    buildPrefix(opts.systemPrompt, opts.pack),
    extra === undefined ? COMBINED_INSTRUCTIONS : `${COMBINED_INSTRUCTIONS}\n\n${extra}`,
  )
}

export function assemblePrompt(opts: AssembleOptions): AssembledPrompt {
  return withSuffix(
    buildPrefix(opts.systemPrompt, opts.pack),
    DIMENSION_INSTRUCTIONS[opts.dimension],
  )
}

/**
 * 안정 구간에 비결정론적 내용이 들어갔는지 검사한다.
 *
 * 캐시 히트율 0 의 원인은 거의 항상 이것이다 — 타임스탬프 한 줄, 랜덤 id 하나.
 *
 * **`AssembledPrompt.auditable` 을 넘겨라, `prefix` 를 넘기지 마라.** 프리픽스에는
 * 리뷰 대상 diff 가 들어 있어서, 그 코드에 UUID 리터럴이나 `/tmp` 경로가 있으면
 * 오탐이 난다. 그런 내용은 입력이므로 실행마다 달라지지 않는다.
 */
export type PrefixIssue = { pattern: string; sample: string }

const NONDETERMINISTIC: Array<{ name: string; re: RegExp }> = [
  { name: 'ISO 타임스탬프', re: /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/ },
  { name: 'UUID', re: /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i },
  { name: '에포크 밀리초', re: /\b1[6-9]\d{11}\b/ },
  { name: '프로세스 id', re: /\bpid[=:\s]+\d+/i },
  { name: '임시 디렉터리 경로', re: /\/(?:tmp|var\/folders)\/[\w.-]+/ },
]

export function auditPrefix(prefix: string): PrefixIssue[] {
  const issues: PrefixIssue[] = []
  for (const { name, re } of NONDETERMINISTIC) {
    const m = re.exec(prefix)
    if (m !== null) issues.push({ pattern: name, sample: m[0] })
  }
  return issues
}
