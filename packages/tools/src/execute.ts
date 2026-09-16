import { execFile } from 'node:child_process'
import { access, constants, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { Diagnostic } from './diagnostics.js'
import { PARSERS, type ParseContext } from './parse.js'
import { applyProfile } from './profile.js'
import type { ToolPlan } from './skip.js'

const exec = promisify(execFile)

/**
 * 툴 실행 (ADR-0005 · 0010).
 *
 * 두 가지를 지킨다:
 * - **다운로드하지 않는다.** 이미 있는 것만 쓴다 (프로젝트 `node_modules/.bin`,
 *   그다음 PATH). 버전 고정 프로비저닝은 별개 단계이고 사용자 동의가 필요하다.
 * - **셸을 거치지 않는다.** `execFile` 에 인자 배열을 준다 — 파일명이 셸
 *   메타문자를 담고 있어도 해석되지 않는다. 옵션으로 오인되는 것은 `--` 로 막는다.
 */

/** 이 파일이 실행 가능한가 */
async function isExecutable(path: string): Promise<boolean> {
  try {
    await access(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

/**
 * 툴 실행 파일을 찾는다. **없으면 undefined — 설치하지 않는다.**
 *
 * 프로젝트 `node_modules/.bin` 을 먼저 본다: 리포가 고정한 버전이 시스템 것보다
 * 정확하다. 버전이 다르면 룰 해석이 달라져 엉뚱한 진단이 나온다.
 */
export async function resolveRunner(
  toolId: string,
  repoRoot: string,
  pathEnv = process.env.PATH ?? '',
  /**
   * 프로비저닝 캐시 (ADR-0005 2계층).
   *
   * **마지막에 본다.** 프로젝트가 고정한 버전 > 시스템 설치 > 우리가 받은 것.
   * 순서를 뒤집으면 리포의 설정·suppression 과 안 맞는 버전이 돌아 엉뚱한
   * 진단이 나온다 — 우리 버전을 우선하는 것이 더 "정확해" 보이지만 틀렸다.
   */
  cacheDir?: string,
): Promise<string | undefined> {
  const local = join(repoRoot, 'node_modules', '.bin', toolId)
  if (await isExecutable(local)) return local
  for (const dir of pathEnv.split(':')) {
    if (dir === '') continue
    const candidate = join(dir, toolId)
    if (await isExecutable(candidate)) return candidate
  }
  if (cacheDir !== undefined) {
    const cached = join(cacheDir, toolId)
    if (await isExecutable(cached)) return cached
  }
  return undefined
}

/** 설치된 툴 id 집합. `planTool` 의 `availableRunners` 에 넣는다 */
export async function availableRunners(
  toolIds: readonly string[],
  repoRoot: string,
  cacheDir?: string,
): Promise<Set<string>> {
  const found = new Set<string>()
  await Promise.all(
    toolIds.map(async (id) => {
      const at = await resolveRunner(id, repoRoot, process.env.PATH ?? '', cacheDir)
      if (at !== undefined) found.add(id)
    }),
  )
  return found
}

export type CommandSpec = {
  /** 툴 실행 파일 앞에 붙는 서브커맨드·플래그 */
  lead: readonly string[]
  /**
   * 파일 목록 앞에 `--` 를 넣는가.
   *
   * 파일명이 `-` 로 시작하면 옵션으로 해석된다. 리포가 통제하는 이름이므로
   * 방어해야 한다 (research/04 §tools③ OpenGrep 항목과 같은 이유).
   */
  separator?: boolean
  /**
   * 파일 목록 대신 `.` 하나를 넘긴다.
   *
   * Trivy 처럼 **경로 인자를 하나만 받는** 스캐너가 있다. 변경 파일 목록을
   * 그대로 넘기면 두 번째 파일부터 인자 오류가 난다. 리포 전체를 훑은 뒤
   * `filterToChangedLines` 로 좁힌다 — 느리지만 틀리지는 않는다.
   */
  wholeRepo?: boolean
}

/**
 * 툴별 명령 구성. JSON 출력 플래그가 핵심이다 — 사람이 읽는 출력은 파싱이
 * 취약하고 툴 버전마다 바뀐다.
 *
 * 여기 없는 툴은 아직 실행 대상이 아니다.
 */
export const COMMANDS: Readonly<Record<string, CommandSpec>> = {
  biome: { lead: ['lint', '--reporter=json'], separator: true },
  ruff: { lead: ['check', '--output-format', 'json'], separator: true },
  shellcheck: { lead: ['-f', 'json'], separator: true },
  hadolint: { lead: ['-f', 'json'], separator: false },
  yamllint: { lead: ['-f', 'parsable'], separator: true },
  oxlint: { lead: ['--format=json'], separator: true },
  eslint: { lead: ['--format', 'json'], separator: true },
  'golangci-lint': { lead: ['run', '--out-format', 'json'], separator: false },
  pylint: { lead: ['--output-format=json'], separator: true },
  // **이 포맷 문자열은 `parseFlake8` 의 정규식과 한 쌍이다.** flake8 은 JSON
  // 출력이 없어서 구분자를 우리가 정한다. 한쪽만 바꾸면 조용히 0개가 된다.
  flake8: { lead: ['--format=%(path)s:%(row)d:%(col)d:%(code)s:%(text)s'], separator: true },
  sqlfluff: { lead: ['lint', '--format', 'json'], separator: true },
  stylelint: { lead: ['--formatter', 'json'], separator: true },
  markdownlint: { lead: [], separator: true },
  // actionlint 는 `--` 를 모른다.
  actionlint: { lead: ['-format', '{{json .}}'], separator: false },
  rubocop: { lead: ['--format', 'json'], separator: true },
  'ast-grep': { lead: ['scan', '--json=compact'], separator: true },
  trivy: { lead: ['fs', '--format', 'sarif', '--quiet'], wholeRepo: true },
  opengrep: { lead: ['scan', '--sarif', '--quiet'], wholeRepo: true },
  tflint: { lead: ['--format', 'sarif'], wholeRepo: true },
}

export type RunResult =
  | {
      ok: true
      toolId: string
      diagnostics: Diagnostic[]
      durationMs: number
      /** 종료 코드. 린터는 문제를 찾으면 0 이 아니다 — 실패가 아니다 */
      exitCode: number
      /**
       * 툴이 문제를 보고했는데(비0 종료) 우리가 하나도 읽어내지 못했다.
       *
       * **"깨끗함"이 아니다.** 출력 포맷이 바뀌었거나 명령이 틀렸을 때 나는
       * 신호다. 진단 0개와 구별하지 않으면 툴이 조용히 무력해진다.
       */
      unparsed?: true
      /**
       * 프로파일 규칙이 걸러낸 진단 수.
       *
       * **0개와 구별해 보여 준다.** 툴이 조용한 이유가 "깨끗해서"인지
       * "chill 이라서"인지 모르면 사용자는 툴이 안 도는 줄 안다.
       */
      profileDropped?: number
    }
  | {
      ok: false
      toolId: string
      durationMs: number
      /** 왜 실행에 실패했나. 진단 0개와 구별해야 한다 */
      error: string
    }

export type ExecuteOptions = {
  repoRoot: string
  /** 툴을 돌릴 디렉터리. 기본은 repoRoot */
  cwd?: string
  timeoutMs?: number
  /** 테스트에서 실행 파일을 바꾼다 */
  runnerOverride?: string
  maxBuffer?: number
}

/** 심볼릭 링크를 푼 표기를 모은다. 원본과 같으면 넣지 않는다 */
async function symlinkAliases(paths: readonly string[]): Promise<string[]> {
  const out = new Set<string>()
  for (const p of paths) {
    try {
      const real = await realpath(p)
      if (real !== p) out.add(real)
    } catch {
      // 경로가 없으면 별칭도 없다
    }
  }
  return [...out]
}

/** 기본 타임아웃. 린터 하나가 리뷰 전체를 붙잡으면 안 된다 */
export const DEFAULT_TOOL_TIMEOUT_MS = 120_000

/**
 * 계획된 툴을 실행하고 진단을 돌려준다.
 *
 * **종료 코드 0이 아닌 것을 실패로 보지 않는다.** 거의 모든 린터가 위반을
 * 찾으면 1 을 돌려준다. 실패 판정은 "출력을 파싱할 수 없다" 로 한다.
 */
export async function executeTool(
  plan: Extract<ToolPlan, { run: true }>,
  opts: ExecuteOptions,
): Promise<RunResult> {
  const started = Date.now()
  const toolId = plan.tool.id
  const fail = (error: string): RunResult => ({
    ok: false,
    toolId,
    durationMs: Date.now() - started,
    error,
  })

  const command = COMMANDS[toolId]
  const parser = PARSERS[toolId]
  if (command === undefined || parser === undefined) {
    return fail(`${toolId} 실행 방법이 정의되지 않았다`)
  }

  const cwd = opts.cwd ?? opts.repoRoot
  const runner = opts.runnerOverride ?? (await resolveRunner(toolId, opts.repoRoot))
  if (runner === undefined) {
    return fail(`${toolId} 실행 파일을 찾을 수 없다 (설치하지 않는다)`)
  }

  const args = [
    ...command.lead,
    ...plan.args,
    ...(command.wholeRepo === true
      ? ['.']
      : [...(command.separator === true ? ['--'] : []), ...plan.targets]),
  ]

  let stdout = ''
  let exitCode = 0
  try {
    const r = await exec(runner, args, {
      cwd,
      timeout: opts.timeoutMs ?? DEFAULT_TOOL_TIMEOUT_MS,
      maxBuffer: opts.maxBuffer ?? 64 * 1024 * 1024,
      // 셸을 쓰지 않는다. 파일명이 메타문자를 담아도 해석되지 않는다.
      shell: false,
    })
    stdout = r.stdout
  } catch (e) {
    const err = e as { stdout?: string; code?: number | string; killed?: boolean; message?: string }
    if (err.killed === true) {
      return fail(`${toolId} 가 타임아웃으로 중단되었다`)
    }
    if (err.code === 'ENOENT') {
      // ENOENT 는 실행 파일이 없을 때만 나는 게 아니다 — `cwd` 가 없어도 난다.
      // 둘을 뭉개면 "툴이 없다"고 오진해서 설치를 권하게 된다.
      return fail(
        `${toolId} 를 실행할 수 없다: 실행 파일(${runner}) 또는 작업 디렉터리(${cwd})가 없다`,
      )
    }
    // 위반을 찾으면 0 이 아닌 코드로 끝난다 — 정상이다.
    stdout = err.stdout ?? ''
    exitCode = typeof err.code === 'number' ? err.code : 1
    if (stdout.trim() === '') {
      return fail(`${toolId} 가 출력 없이 종료했다 (exit ${String(err.code ?? '?')})`)
    }
  }

  // 심볼릭 링크를 미리 풀어 둔다. 툴이 realpath 를 내면 원본 표기와 맞지 않아
  // 진단이 전부 "리포 밖"으로 판정된다 (macOS `/var` → `/private/var`).
  const aliases = await symlinkAliases([opts.repoRoot, cwd])
  const ctx: ParseContext = {
    repoRoot: opts.repoRoot,
    cwd,
    ...(aliases.length > 0 ? { repoRootAliases: aliases } : {}),
  }
  const parsed = parser(stdout, ctx)
  // **프로파일 필터는 파싱 뒤다.** 툴이 CLI 로 룰 선택을 지원하면 `plan.args`
  // 가 이미 줄여 놨고, 여기는 CLI 로 표현할 수 없는 것만 맡는다.
  const { kept: diagnostics, dropped } = applyProfile(toolId, plan.profile, parsed)
  // 출력이 있는데 하나도 파싱되지 않았다면 형식이 바뀐 것일 수 있다.
  // 진단 0개(깨끗함)와 구별할 수 없으므로 여기서는 성공으로 둔다 —
  // 대신 **의심 표시**를 달아 호출자가 "깨끗함"으로 읽지 않게 한다.
  // 프로파일이 전부 걸러낸 경우는 의심이 아니다 — 우리가 의도한 것이다.
  const suspect = exitCode !== 0 && stdout.trim() !== '' && parsed.length === 0
  return {
    ok: true,
    toolId,
    diagnostics,
    durationMs: Date.now() - started,
    exitCode,
    ...(dropped > 0 ? { profileDropped: dropped } : {}),
    ...(suspect ? { unparsed: true } : {}),
  }
}
