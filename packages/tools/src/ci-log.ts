/**
 * CI 실패 로그에서 파일·라인을 뽑는다 (CI/CD Pipeline Analysis, ADR-0005).
 *
 * **모델을 먼저 쓰지 않는다.** 컴파일러와 린터의 오류 형식은 정해져 있고,
 * 정규식이 모델보다 정확하고 공짜다. 모델은 형식이 안 맞는 나머지에만 쓴다.
 *
 * 목적은 CI 실패를 **관련 라인 옆에** 놓는 것이다. 로그 전체를 코멘트로
 * 붙이면 사용자가 스크롤해서 직접 찾아야 하고, 그럴 거면 CI 탭을 보면 된다.
 */

export type CiError = {
  /** 리포 루트 기준 경로 */
  file: string
  /** 1-indexed */
  line: number
  column?: number
  message: string
  /** `error` · `warning`. 모르면 `error` 로 본다 — 놓치는 것보다 낫다 */
  severity: 'error' | 'warning'
  /** 어느 체크에서 왔나 */
  check?: string
  /** 원본 줄. 사용자가 대조할 수 있어야 한다 */
  raw: string
}

/**
 * 형식별 패턴.
 *
 * 순서가 중요하다 — 구체적인 것을 먼저 본다. `file:line:col` 은 너무 흔해서
 * 먼저 두면 다른 형식의 일부를 잘못 먹는다.
 */
const PATTERNS: ReadonlyArray<{
  re: RegExp
  pick: (m: RegExpExecArray) => Omit<CiError, 'raw' | 'check'> | undefined
}> = [
  {
    // GitHub Actions 주석: `::error file=a.ts,line=3,col=5::메시지`
    re: /^::(error|warning)\s+([^:]*?)::(.*)$/,
    pick: (m) => {
      const props = Object.fromEntries(
        (m[2] ?? '').split(',').map((kv) => {
          const at = kv.indexOf('=')
          return at < 0 ? [kv.trim(), ''] : [kv.slice(0, at).trim(), kv.slice(at + 1).trim()]
        }),
      ) as Record<string, string>
      const file = props.file
      const line = Number(props.line)
      if (file === undefined || !Number.isInteger(line) || line < 1) return undefined
      const col = Number(props.col ?? props.column)
      return {
        file,
        line,
        ...(Number.isInteger(col) && col > 0 ? { column: col } : {}),
        message: (m[3] ?? '').trim(),
        severity: m[1] === 'warning' ? 'warning' : 'error',
      }
    },
  },
  {
    // tsc / MSBuild: `src/a.ts(12,5): error TS2304: 메시지`
    re: /^\s*(?:##\[(?:error|warning)\])?\s*([^\s(][^(]*?)\((\d+),(\d+)\):\s*(error|warning)\s+(.+)$/,
    pick: (m) => ({
      file: m[1] ?? '',
      line: Number(m[2]),
      column: Number(m[3]),
      message: (m[5] ?? '').trim(),
      severity: m[4] === 'warning' ? 'warning' : 'error',
    }),
  },
  {
    // Python traceback: `  File "app.py", line 42, in f`
    re: /^\s*File "([^"]+)", line (\d+)/,
    pick: (m) => ({
      file: m[1] ?? '',
      line: Number(m[2]),
      message: '파이썬 트레이스백 프레임',
      severity: 'error',
    }),
  },
  {
    // 스택 프레임: `at Object.<anonymous> (/repo/src/a.ts:12:9)`
    re: /^\s*at\s+.*\(([^():]+):(\d+):(\d+)\)\s*$/,
    pick: (m) => ({
      file: m[1] ?? '',
      line: Number(m[2]),
      column: Number(m[3]),
      message: '스택 프레임',
      severity: 'error',
    }),
  },
  {
    // eslint/ruff/golangci 등: `src/a.ts:12:5: error 메시지` (severity 있음)
    re: /^\s*(?:##\[(?:error|warning)\])?\s*([^\s:][^:]*?):(\d+):(\d+):\s*(error|warning)[:\s]+(.+)$/i,
    pick: (m) => ({
      file: m[1] ?? '',
      line: Number(m[2]),
      column: Number(m[3]),
      message: (m[5] ?? '').trim(),
      severity: (m[4] ?? '').toLowerCase() === 'warning' ? 'warning' : 'error',
    }),
  },
  {
    // severity 없는 `src/a.ts:12:5: 메시지`
    re: /^\s*(?:##\[(?:error|warning)\])?\s*([^\s:][^:]*?):(\d+):(\d+):\s+(.+)$/,
    pick: (m) => ({
      file: m[1] ?? '',
      line: Number(m[2]),
      column: Number(m[3]),
      message: (m[4] ?? '').trim(),
      // **모르면 error 다.** warning 으로 접으면 게시 임계에 걸려 사라진다.
      severity: 'error',
    }),
  },
  {
    // 컬럼 없는 `src/a.ts:12: 메시지`
    re: /^\s*(?:##\[(?:error|warning)\])?\s*([^\s:][^:]*?):(\d+):\s+(.+)$/,
    pick: (m) => ({
      file: m[1] ?? '',
      line: Number(m[2]),
      message: (m[3] ?? '').trim(),
      severity: 'error',
    }),
  },
]

/** 한 줄이 이보다 길면 로그 덤프다 — 오류 줄이 아니다 */
const MAX_LINE = 1000

export type ParseOptions = {
  /** 어느 체크의 로그인가 */
  check?: string
  /**
   * 변경된 파일. 주면 **여기 없는 파일의 오류는 버린다.**
   *
   * 이 PR 이 건드리지도 않은 파일의 CI 실패를 인라인으로 달면, 사용자가
   * 고칠 수 없는 곳에 코멘트가 생긴다 — 그리고 diff 밖 앵커는 배치 전체를
   * 422 로 떨어뜨린다 (ADR-0013).
   */
  changedFiles?: readonly string[]
  /** 최대 개수. 로그 하나가 화면을 덮으면 안 된다 */
  limit?: number
}

export const DEFAULT_CI_ERROR_LIMIT = 20

/**
 * 로그에서 오류를 뽑는다.
 *
 * **중복을 합친다.** 같은 파일·라인에 여러 번 찍히는 것이 흔한데
 * (재시도·매트릭스 잡), 그대로 두면 같은 코멘트가 여러 개 달린다.
 */
export function parseCiLog(log: string, opts: ParseOptions = {}): CiError[] {
  const seen = new Map<string, CiError>()
  const limit = opts.limit ?? DEFAULT_CI_ERROR_LIMIT
  const changed = opts.changedFiles === undefined ? undefined : new Set(opts.changedFiles)

  for (const raw of log.split('\n')) {
    if (raw.length > MAX_LINE) continue
    const line = stripAnsi(raw)
    for (const { re, pick } of PATTERNS) {
      const m = re.exec(line)
      if (m === null) continue
      const got = pick(m)
      if (got === undefined) break
      const file = normalizePath(got.file, changed)
      if (file === undefined) break
      const key = `${file}:${got.line}`
      if (seen.has(key)) break
      seen.set(key, {
        ...got,
        file,
        raw: line.trim(),
        ...(opts.check !== undefined ? { check: opts.check } : {}),
      })
      break
    }
    if (seen.size >= limit) break
  }
  return [...seen.values()]
}

/** ANSI 색 코드. CI 로그에는 거의 항상 들어 있다 */
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, 'g')

export function stripAnsi(text: string): string {
  return text.replace(ANSI, '')
}

/**
 * 로그의 경로를 리포 상대 경로로.
 *
 * CI 는 절대 경로(`/home/runner/work/repo/repo/src/a.ts`)를 자주 찍는다.
 * 변경 파일 목록이 있으면 **거기에 맞는 접미사**를 찾는다 — 리포 루트를
 * 추측하는 것보다 정확하다.
 */
export function normalizePath(
  raw: string,
  changed: ReadonlySet<string> | undefined,
): string | undefined {
  const cleaned = raw
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '')
  if (cleaned === '' || cleaned.includes(' ')) return undefined

  if (changed === undefined) return cleaned.replace(/^\/+/, '')
  if (changed.has(cleaned)) return cleaned

  // 절대 경로거나 앞에 워크스페이스 경로가 붙었다. 가장 긴 일치를 고른다 —
  // 짧은 접미사로 맞추면 `a.ts` 가 엉뚱한 `src/vendor/a.ts` 에 붙는다.
  let best: string | undefined
  for (const c of changed) {
    if (!cleaned.endsWith(`/${c}`)) continue
    if (best === undefined || c.length > best.length) best = c
  }
  return best
}
