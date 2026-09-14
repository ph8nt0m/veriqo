import type { FileDiff } from '@veriqo/core'
import {
  type CheckResult,
  type CheckStatus,
  type DocstringsConfig,
  modeOf,
  statusFor,
} from './types.js'

/**
 * docstrings 커버리지 체크 (ADR-0017).
 *
 * **현재 diff 가 건드린 함수**만 본다. 리포 전체를 재면 오래된 코드 때문에
 * 영원히 통과할 수 없고, 그러면 사용자가 체크를 끈다.
 *
 * 세 판정을 구분한다:
 * - `pass` — 커버리지가 임계 이상
 * - `fail` — **측정된 커버리지가 임계 미만.** 이것은 indeterminate 가 아니다
 * - `indeterminate` — 분석 가능한 파일이 없어 **재지 못했다**
 *
 * 두 번째와 세 번째를 섞는 것이 가장 흔한 실수다. 못 잰 것을 fail 로 하면
 * 미지원 언어 파일 하나가 PR 을 막고, 잰 결과를 indeterminate 로 하면 커버리지
 * 규칙이 아무 일도 하지 않는다.
 */

export const DEFAULT_THRESHOLD = 80

/** 언어별 함수 선언과 주석 문법 */
type LangRule = {
  id: string
  extensions: readonly string[]
  /** 함수·메서드 선언 줄 */
  declaration: RegExp
  /** 이 줄이 문서 주석인가 */
  isDoc: (line: string) => boolean
  /**
   * 문서가 선언 **뒤에** 오나 (Python 의 docstring).
   * 앞이면 위쪽을 보고, 뒤면 아래쪽을 본다.
   */
  docAfter?: boolean
}

const TS_DOC = (l: string): boolean => {
  const t = l.trim()
  return t.startsWith('/**') || t.startsWith('*') || t.startsWith('*/') || t.startsWith('///')
}

const HASH_DOC = (l: string): boolean => l.trim().startsWith('#')

export const LANG_RULES: readonly LangRule[] = [
  {
    id: 'typescript',
    extensions: ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'],
    // `export function f(`, `async function f(`, `const f = (` , 클래스 메서드
    declaration:
      /^\s*(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:async\s+)?(?:function\s*\*?\s+[A-Za-z_$][\w$]*\s*[(<]|(?:public|private|protected|static|readonly|abstract|override)\s+[\s\w<>,[\]]*?[A-Za-z_$][\w$]*\s*\(|(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*(?::[^=]+)?=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*(?::[^=]+)?=>|[A-Za-z_$][\w$]*\s*=>))/,
    isDoc: TS_DOC,
  },
  {
    id: 'python',
    extensions: ['.py', '.pyi'],
    declaration: /^\s*(?:async\s+)?def\s+[A-Za-z_]\w*\s*\(/,
    // Python 은 **선언 다음 줄**에 문서가 온다.
    isDoc: (l) => /^\s*[rbuf]*("""|''')/.test(l),
    docAfter: true,
  },
  {
    id: 'go',
    extensions: ['.go'],
    declaration: /^func\s+(?:\([^)]*\)\s*)?[A-Za-z_]\w*\s*[([]/,
    isDoc: (l) => l.trim().startsWith('//'),
  },
  {
    id: 'rust',
    extensions: ['.rs'],
    declaration: /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?(?:const\s+)?fn\s+\w+/,
    isDoc: (l) => l.trim().startsWith('///') || l.trim().startsWith('//!'),
  },
  {
    id: 'java-like',
    extensions: ['.java', '.kt', '.kts', '.scala', '.cs', '.swift'],
    declaration:
      /^\s*(?:@\w+\s+)*(?:public|private|protected|internal|open|override|static|final|suspend|fun|func)\s+[\w<>,[\]\s.?]*\s+?\w+\s*\(/,
    isDoc: TS_DOC,
  },
  {
    id: 'ruby',
    extensions: ['.rb'],
    declaration: /^\s*def\s+\w/,
    isDoc: HASH_DOC,
  },
]

export function ruleFor(path: string): LangRule | undefined {
  const lower = path.toLowerCase()
  return LANG_RULES.find((r) => r.extensions.some((e) => lower.endsWith(e)))
}

/**
 * 문서화 여부 **3상태**.
 *
 * `unknown` 은 hunk 가 선언에서 시작·끝나 이웃 줄을 못 본 경우다. 이것을
 * `yes` 로 치면 커버리지가 부풀고, `no` 로 치면 경계에 걸린 함수가 전부
 * 실패한다 — **분모에서 뺀다.** 못 잰 것을 잰 척하지 않는다.
 */
export type Documented = 'yes' | 'no' | 'unknown'

export type TouchedFunction = {
  file: string
  line: number
  /** 선언 줄 원문 */
  text: string
  documented: Documented
}

export type CoverageReport = {
  functions: TouchedFunction[]
  documented: number
  /** **판정할 수 있었던** 함수 수. `unknown` 은 빠져 있다 */
  total: number
  /** 이웃 줄을 못 봐 판정하지 못한 함수 수 */
  unknown: number
  /** 0~100. `total` 이 0 이면 undefined — **0% 가 아니다** */
  percent?: number
  /** 분석한 파일 */
  analyzed: string[]
  /** 건너뛴 파일과 이유. 설명에 그대로 나열한다 */
  skipped: Array<{ file: string; reason: string }>
}

/**
 * diff 가 건드린 함수의 문서화 여부를 센다.
 *
 * hunk 의 **context 줄까지** 본다 — 함수 본문 한 줄만 고쳐도 그 함수는
 * "건드린 함수"이고, 선언은 context 로만 보이기 때문이다.
 */
export function coverage(files: readonly FileDiff[]): CoverageReport {
  const functions: TouchedFunction[] = []
  const analyzed: string[] = []
  const skipped: Array<{ file: string; reason: string }> = []

  for (const f of files) {
    if (f.kind === 'deleted') continue
    if (f.binary) {
      skipped.push({ file: f.path, reason: '바이너리' })
      continue
    }
    const rule = ruleFor(f.path)
    if (rule === undefined) {
      skipped.push({ file: f.path, reason: '미지원 확장자' })
      continue
    }
    analyzed.push(f.path)

    for (const h of f.hunks) {
      // hunk 안의 줄을 순서대로 본다. 문서 판정은 이웃 줄이 필요하다.
      const lines = h.lines
      for (let i = 0; i < lines.length; i += 1) {
        const l = lines[i]
        if (l === undefined || l.kind === 'del') continue
        if (!rule.declaration.test(l.text)) continue
        // 같은 선언을 두 hunk 가 걸쳐 보고할 수 있다. 파일+줄로 접는다.
        const line = l.newLine ?? 0
        if (functions.some((x) => x.file === f.path && x.line === line)) continue
        functions.push({
          file: f.path,
          line,
          text: l.text.trim(),
          documented: hasDoc(lines, i, rule),
        })
      }
    }
  }

  const documented = functions.filter((x) => x.documented === 'yes').length
  const unknown = functions.filter((x) => x.documented === 'unknown').length
  // **판정한 것만 분모에 넣는다.** unknown 을 넣으면 못 본 것을 잰 척하게 된다.
  const total = functions.length - unknown
  const report: CoverageReport = { functions, documented, total, unknown, analyzed, skipped }
  // **0개일 때 0% 가 아니다.** 0% 로 두면 건드린 함수가 없는 PR 이 전부 실패한다.
  if (total > 0) report.percent = Math.round((documented / total) * 100)
  return report
}

/**
 * 선언 줄 주변에 문서가 있나.
 *
 * 이웃 줄이 hunk 밖이면 `unknown` 이다 — 못 본 것을 봤다고 하지 않는다.
 */
function hasDoc(
  lines: readonly { kind: string; text: string }[],
  at: number,
  rule: LangRule,
): Documented {
  if (rule.docAfter === true) {
    // Python: 선언 다음의 **첫 비어 있지 않은 줄**이 문자열이면 docstring 이다.
    for (let i = at + 1; i < lines.length; i += 1) {
      const t = lines[i]
      if (t === undefined || t.kind === 'del') continue
      if (t.text.trim() === '') continue
      return rule.isDoc(t.text) ? 'yes' : 'no'
    }
    // hunk 가 선언에서 끝났다. 아래를 못 봤다.
    return 'unknown'
  }
  // 선언 위쪽: 데코레이터·어노테이션·빈 줄을 건너뛰고 주석을 찾는다.
  for (let i = at - 1; i >= 0; i -= 1) {
    const t = lines[i]
    if (t === undefined || t.kind === 'del') continue
    const text = t.text.trim()
    if (text === '') continue
    if (text.startsWith('@')) continue
    return rule.isDoc(t.text) ? 'yes' : 'no'
  }
  // hunk 가 선언에서 시작했다. 위를 못 봤다.
  return 'unknown'
}

/**
 * 커버리지 → 체크 결과.
 *
 * `analyzed` 가 비면 `inconclusive` 다. **잰 결과가 나쁜 것과 재지 못한 것은
 * 다르다** — 후자를 fail 로 하면 미지원 언어 파일 하나가 PR 을 막는다.
 */
export function docstringsCheck(
  files: readonly FileDiff[],
  config: DocstringsConfig = {},
): CheckResult {
  const threshold = config.threshold ?? DEFAULT_THRESHOLD
  const mode = modeOf(config)
  const report = coverage(files)
  const objective = `변경이 건드린 함수의 docstring 커버리지 ≥ ${threshold}%`

  if (report.analyzed.length === 0) {
    return {
      name: 'docstrings',
      objective,
      status: 'inconclusive' as CheckStatus,
      explanation: [
        '분석할 수 있는 파일이 없어 커버리지를 재지 못했다.',
        ...skipLines(report),
      ].join('\n'),
      resolution: '지원하는 언어의 파일이 포함되면 자동으로 다시 판정한다.',
    }
  }

  if (report.percent === undefined) {
    return {
      name: 'docstrings',
      objective,
      status: 'passed',
      explanation:
        report.unknown > 0
          ? `분석한 파일 ${report.analyzed.length}개에서 판정 가능한 함수가 없다 (주변 줄이 diff 밖인 함수 ${report.unknown}개).`
          : `분석한 파일 ${report.analyzed.length}개에서 건드린 함수가 없다.`,
    }
  }

  const violated = report.percent < threshold
  const missing = report.functions.filter((f) => f.documented === 'no')
  return {
    name: 'docstrings',
    objective,
    status: statusFor(violated, mode),
    explanation: [
      `건드린 함수 ${report.total}개 중 ${report.documented}개에 문서가 있다 (${report.percent}%, 임계 ${threshold}%).`,
      // 못 잰 것을 숨기지 않는다 — 분모에서 뺐다는 사실이 보여야 한다.
      ...(report.unknown > 0
        ? [`주변 줄이 diff 밖이라 판정하지 못한 함수 ${report.unknown}개는 제외했다.`]
        : []),
      ...(missing.length > 0
        ? [
            '',
            '문서가 없는 함수:',
            ...missing.slice(0, 20).map((m) => `- ${m.file}:${m.line} \`${m.text}\``),
          ]
        : []),
      ...(missing.length > 20 ? [`- 그 밖에 ${missing.length - 20}개`] : []),
      ...skipLines(report),
    ].join('\n'),
    ...(violated
      ? { resolution: '위 함수에 문서 주석을 추가하거나 `@veriqo generate docstrings` 를 쓰라.' }
      : {}),
  }
}

/** 건너뛴 파일을 **숨기지 않는다.** 무엇을 못 쟀는지 알아야 결과를 믿을 수 있다 */
function skipLines(report: CoverageReport): string[] {
  if (report.skipped.length === 0) return []
  return [
    '',
    '건너뛴 파일:',
    ...report.skipped.slice(0, 10).map((s) => `- ${s.file} (${s.reason})`),
    ...(report.skipped.length > 10 ? [`- 그 밖에 ${report.skipped.length - 10}개`] : []),
  ]
}
