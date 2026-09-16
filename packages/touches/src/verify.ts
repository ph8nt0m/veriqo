import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { BuildResult } from './pipeline.js'

/**
 * 빌드 검증 (ADR-0018 Part 3 5단계).
 *
 * **로컬의 구조적 우위가 여기 있다.** 클라우드 샌드박스는 툴체인을 설치하고
 * 근사해야 하지만, 우리는 이미 그 환경에서 돈다 (ADR-0018 Part 5).
 *
 * 다만 **명령을 추측하지 않는다.** 없는 스크립트를 부르면 실패가 우리 탓인지
 * 수정 탓인지 구분할 수 없다 — 찾지 못하면 "안 돌렸다"고 보고한다.
 */

const run = promisify(execFile)

/** 검증에 쓸 스크립트 이름. 앞의 것을 먼저 본다 */
const SCRIPT_PREFERENCE = ['typecheck', 'build', 'check', 'lint', 'test'] as const

export type BuildCommand = { command: string; args: string[]; label: string }

/**
 * 이 리포의 검증 명령을 찾는다.
 *
 * `package.json` 의 스크립트를 먼저 본다. **타입체크를 빌드보다 먼저** 보는
 * 이유: 수정이 깨뜨리는 것은 대개 타입이고, 타입체크가 빌드보다 빠르다.
 *
 * 없으면 `undefined` 다. **`npm test` 를 가정하지 않는다** — 없는 스크립트를
 * 부르면 실패가 우리 탓인지 수정 탓인지 구분할 수 없다.
 */
export async function detectBuildCommand(repoRoot: string): Promise<BuildCommand | undefined> {
  const pkg = await readJson(join(repoRoot, 'package.json'))
  if (pkg !== undefined) {
    const scripts = (pkg.scripts ?? {}) as Record<string, string>
    const agent = await detectAgent(repoRoot)
    for (const name of SCRIPT_PREFERENCE) {
      if (typeof scripts[name] !== 'string') continue
      return { command: agent, args: ['run', name], label: `${agent} run ${name}` }
    }
  }

  // 파이썬·러스트·고는 관례적인 명령이 있다. 파일이 있을 때만 쓴다.
  if (await exists(join(repoRoot, 'Cargo.toml'))) {
    return { command: 'cargo', args: ['check'], label: 'cargo check' }
  }
  if (await exists(join(repoRoot, 'go.mod'))) {
    return { command: 'go', args: ['build', './...'], label: 'go build ./...' }
  }
  return undefined
}

/** 락파일로 패키지 매니저를 고른다. 없으면 npm */
async function detectAgent(repoRoot: string): Promise<string> {
  if (await exists(join(repoRoot, 'pnpm-lock.yaml'))) return 'pnpm'
  if (await exists(join(repoRoot, 'yarn.lock'))) return 'yarn'
  if (await exists(join(repoRoot, 'bun.lockb'))) return 'bun'
  return 'npm'
}

async function readJson(path: string): Promise<Record<string, unknown> | undefined> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>
  } catch {
    return undefined
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await readFile(path)
    return true
  } catch {
    return false
  }
}

export type VerifyOptions = {
  repoRoot: string
  /** 밀리초. 기본 5분 — 검증이 수정보다 오래 걸리면 의미가 없다 */
  timeoutMs?: number
  onLog?: (line: string) => void
}

export const DEFAULT_VERIFY_TIMEOUT_MS = 5 * 60_000

/**
 * 검증을 돌린다.
 *
 * **실패를 예외로 만들지 않는다.** 5단계는 실패해도 변경을 전달해야 하므로
 * 호출자가 결과를 보고 판단한다 (ADR-0018 Part 3).
 *
 * 타임아웃도 실패로 본다 — 다만 "무엇이 실패했나"에 시간 초과라고 쓴다.
 */
export async function verifyBuild(
  opts: VerifyOptions,
  command?: BuildCommand,
): Promise<BuildResult> {
  const cmd = command ?? (await detectBuildCommand(opts.repoRoot))
  if (cmd === undefined) {
    // 찾지 못했다. **성공으로 두지 않는다** — 통과로 읽히면 안 된다.
    return {
      ok: false,
      // **안 돈 것이다.** `ok: false` 만으로는 "빌드가 깨졌다"와 구분되지 않고,
      // 그러면 사용자가 우리 수정을 되돌리려 한다.
      ran: false,
      output: '검증 명령을 찾지 못했다 (package.json 스크립트·Cargo·go.mod 없음)',
    }
  }

  opts.onLog?.(`빌드 검증: ${cmd.label}`)
  try {
    const { stdout, stderr } = await run(cmd.command, cmd.args, {
      cwd: opts.repoRoot,
      timeout: opts.timeoutMs ?? DEFAULT_VERIFY_TIMEOUT_MS,
      maxBuffer: 16 * 1024 * 1024,
      // 검증은 우리 환경 변수를 그대로 쓴다. 샌드박스 근사가 아니다.
    })
    return { ok: true, ran: true, command: cmd.label, output: tail(`${stdout}${stderr}`) }
  } catch (e) {
    const err = e as { stdout?: string; stderr?: string; killed?: boolean; message?: string }
    const timedOut = err.killed === true
    return {
      ok: false,
      ran: true,
      command: cmd.label,
      output: timedOut
        ? `시간 초과 (${(opts.timeoutMs ?? DEFAULT_VERIFY_TIMEOUT_MS) / 1000}초)`
        : tail(`${err.stdout ?? ''}${err.stderr ?? ''}` || (err.message ?? '')),
    }
  }
}

/**
 * 출력의 **뒤쪽**을 남긴다.
 *
 * 빌드 오류는 끝에 나온다. 앞을 남기면 설치 로그만 보이고 정작 실패 이유가
 * 잘린다.
 */
function tail(text: string, limit = 4000): string {
  const t = text.trimEnd()
  if (t.length <= limit) return t
  return `…(앞부분 생략)\n${t.slice(-limit)}`
}
