import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * @veriqo/plugin — Claude Code 플러그인.
 *
 * 슬래시 커맨드 셋을 `plugin/` 아래 마크다운으로 둔다. **코드가 아니라
 * 파일이 정본이다** — Claude Code 가 그 디렉터리를 직접 읽으므로, 여기서
 * 무엇을 만들어 내면 실제로 로드되는 것과 어긋난다.
 *
 * 이 모듈이 하는 일은 **경로를 알려주고 존재를 확인하는 것**뿐이다.
 */

export const COMMANDS = ['review', 'fix', 'learn'] as const
export type PluginCommand = (typeof COMMANDS)[number]

/** 플러그인 디렉터리. `claude plugin` 이 이 경로를 가리키면 된다 */
export function pluginDir(): string {
  // `dist/` 에서 한 칸 위가 패키지 루트다.
  return join(dirname(fileURLToPath(import.meta.url)), '..', 'plugin')
}

export type PluginManifest = { name: string; description: string; version: string }

export function readManifest(dir = pluginDir()): PluginManifest {
  return JSON.parse(
    readFileSync(join(dir, '.claude-plugin', 'plugin.json'), 'utf8'),
  ) as PluginManifest
}

/** 커맨드 파일 경로 */
export function commandPath(cmd: PluginCommand, dir = pluginDir()): string {
  return join(dir, 'commands', `${cmd}.md`)
}

/**
 * 커맨드 마크다운의 frontmatter 를 읽는다.
 *
 * **`allowed-tools` 를 확인할 수 있어야 한다.** 플러그인이 어떤 툴을 여는지는
 * 보안 표면이고, 그것을 테스트로 고정하지 않으면 조용히 넓어진다.
 */
export function parseFrontmatter(source: string): Record<string, string> {
  const m = /^---\n([\s\S]*?)\n---/.exec(source)
  if (m === null) return {}
  const out: Record<string, string> = {}
  for (const line of (m[1] ?? '').split('\n')) {
    const at = line.indexOf(':')
    if (at < 0) continue
    out[line.slice(0, at).trim()] = line
      .slice(at + 1)
      .trim()
      .replace(/^["']|["']$/g, '')
  }
  return out
}

export const PACKAGE_NAME = '@veriqo/plugin' as const
