import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { FileDiff } from '../diff/parse.js'
import { isConfigPath, maskSecrets } from '../prompt/mask.js'

/**
 * 바뀐 파일의 **전문**을 프롬프트에 싣기 위해 읽는다.
 *
 * 에이전트 프로바이더(SWE-2)는 diff 만 받으면 나머지를 툴로 하나씩 연다. 툴 한 번이
 * 모델 응답 한 번이고, 실측으로 응답 한 번이 1분 안팎이었다 — 30분 걸린 리뷰는 툴을
 * 22~36번 불렀다. 바뀐 파일을 미리 주면 그만큼 덜 연다.
 *
 * **예산 안에서만 싣는다.** 락파일·생성물은 싣지 않고, 큰 파일은 건너뛴다 — 그
 * 파일은 모델이 필요하면 툴로 연다. 입력과 같은 규칙으로 **마스킹한다.**
 */

/** 파일 하나의 상한 (문자) */
export const FULL_FILE_MAX_CHARS = 40_000
/** 전체 상한 (문자) */
export const FULL_FILES_BUDGET = 150_000

const SKIP =
  /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|Cargo\.lock|go\.sum|poetry\.lock|composer\.lock)$|(^|\/)(dist|build|vendor|node_modules|\.next|coverage)\//

/** 줄 번호를 붙인다 — 모델이 위치를 정확히 짚어야 한다 */
export function numberLines(text: string): string {
  return text
    .replace(/\n$/, '')
    .split('\n')
    .map((l, i) => `${String(i + 1).padStart(5)} | ${l}`)
    .join('\n')
}

export async function readFullFiles(
  cwd: string,
  files: readonly FileDiff[],
  opts: { perFile?: number; budget?: number } = {},
): Promise<Map<string, string>> {
  const perFile = opts.perFile ?? FULL_FILE_MAX_CHARS
  let left = opts.budget ?? FULL_FILES_BUDGET
  const out = new Map<string, string>()
  for (const f of files) {
    if (f.binary || f.kind === 'deleted' || SKIP.test(f.path)) continue
    let text: string
    try {
      text = await readFile(join(cwd, f.path), 'utf8')
    } catch {
      continue
    }
    if (text.length > perFile || text.length > left) continue
    const masked = maskSecrets(text, { allowUnquoted: isConfigPath(f.path) }).text
    out.set(f.path, numberLines(masked))
    left -= text.length
  }
  return out
}
