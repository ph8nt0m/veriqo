import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { parse as parseYaml } from 'yaml'
import {
  DEFAULTS_LAYER,
  type Json,
  type Layer,
  mergeLayers,
  type Provenance,
  resolveInheritanceChain,
} from './merge.js'
import {
  type CodeRabbitConfig,
  type ConfigIssue,
  schemaDefaults,
  validateConfig,
} from './schema.js'

/**
 * 설정 파일 탐색 순서 (ADR-0006).
 * `.veriqo.yaml` 이 있으면 그것이 우선한다 — 같은 스키마이며 CodeRabbit 사용자가
 * 두 도구를 동시에 쓸 때 설정을 분리할 수 있게 한다.
 */
export const CONFIG_FILENAMES = [
  '.veriqo.yaml',
  '.veriqo.yml',
  '.coderabbit.yaml',
  '.coderabbit.yml',
] as const

/** `@veriqo configuration` 이 표시하는 출처 라벨 (ADR-0006) */
export const LAYER_NAMES = {
  workspaceOverride: 'Workspace 글로벌 오버라이드',
  orgOverride: 'Organization 글로벌 오버라이드',
  repo: 'Repository YAML',
  central: 'Central YAML',
  userGlobal: '사용자 전역',
  defaults: DEFAULTS_LAYER,
} as const

export type LoadedFile = { path: string; source: string; value: unknown }

export type ResolvedConfig = {
  config: CodeRabbitConfig
  provenance: Provenance
  /** 실제로 읽힌 설정 파일들 (탐색 순서) */
  files: LoadedFile[]
  /** 병합에 참여한 레이어 이름 (우선순위 높은 것부터) */
  layers: string[]
  issues: ConfigIssue[]
}

async function readIfExists(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8')
  } catch {
    return undefined
  }
}

/** 디렉터리에서 첫 번째로 발견되는 설정 파일을 읽는다. */
export async function findConfigFile(dir: string): Promise<LoadedFile | undefined> {
  for (const name of CONFIG_FILENAMES) {
    const path = join(dir, name)
    const source = await readIfExists(path)
    if (source === undefined) continue
    return { path, source, value: parseYaml(source) ?? {} }
  }
  return undefined
}

export type LoadOptions = {
  /** 리포 루트. 설정은 **리뷰 중인 브랜치의 워킹 트리**에서 읽는다 (ADR-0006) */
  repoRoot: string
  /**
   * 리포 설정을 워킹 트리 대신 이 내용으로 쓴다. `null` 은 "리포에 설정 파일이 없다"다.
   * 주면 `repoRoot` 에서 읽지 않는다.
   *
   * 클론 없이 판정할 때 쓴다 — 문서만 바뀐 PR 을 리뷰 자리를 기다리지 않고 통과시키려면
   * 그 커밋의 설정이 머지를 막는 체크를 걸었는지 알아야 한다.
   */
  repoFile?: { name: string; source: string } | null
  /** 사용자 전역 설정 디렉터리. 기본 `~/.config/veriqo` */
  userConfigDir?: string
  /** central 리포 설정 (조직 공통). 로컬에서는 보통 없다 */
  centralConfigPath?: string
  /** 글로벌 오버라이드 — 모든 층을 이긴다. 강제 정책용 */
  overrides?: { organization?: unknown; workspace?: unknown }
}

/**
 * 레이어를 구성하고 검증·병합해 최종 설정을 만든다.
 *
 * 검증은 **병합 전에 각 레이어별로** 한다. 그래야 어느 파일의 몇 번째 줄이
 * 잘못됐는지 짚을 수 있다 — 병합 후에는 출처를 잃는다.
 */
export async function loadConfig(opts: LoadOptions): Promise<ResolvedConfig> {
  const files: LoadedFile[] = []
  const issues: ConfigIssue[] = []
  const layers: Layer[] = []

  const pushOverride = (name: string, value: unknown) => {
    if (value === undefined) return
    const r = validateConfig(value)
    if (!r.ok) issues.push(...r.issues.map((i) => ({ ...i, message: `[${name}] ${i.message}` })))
    layers.push({ name, value, globalOverride: true })
  }
  pushOverride(LAYER_NAMES.workspaceOverride, opts.overrides?.workspace)
  pushOverride(LAYER_NAMES.orgOverride, opts.overrides?.organization)

  const pushFile = (name: string, file: LoadedFile | undefined) => {
    if (file === undefined) return
    files.push(file)
    const r = validateConfig(file.value, file.source)
    if (!r.ok) {
      issues.push(...r.issues.map((i) => ({ ...i, message: `${file.path}: ${i.message}` })))
    }
    layers.push({ name, value: file.value })
  }

  pushFile(
    LAYER_NAMES.repo,
    opts.repoFile === undefined
      ? await findConfigFile(resolve(opts.repoRoot))
      : opts.repoFile === null
        ? undefined
        : {
            path: opts.repoFile.name,
            source: opts.repoFile.source,
            value: parseYaml(opts.repoFile.source) ?? {},
          },
  )

  if (opts.centralConfigPath !== undefined) {
    const source = await readIfExists(opts.centralConfigPath)
    if (source !== undefined) {
      pushFile(LAYER_NAMES.central, {
        path: opts.centralConfigPath,
        source,
        value: parseYaml(source) ?? {},
      })
    }
  }

  const userDir = opts.userConfigDir ?? join(homedir(), '.config', 'veriqo')
  pushFile(LAYER_NAMES.userGlobal, await findConfigFile(userDir))

  // 최하위: 스키마 기본값 (우선순위 7)
  layers.push({ name: LAYER_NAMES.defaults, value: schemaDefaults() as unknown as Json })

  // 글로벌 오버라이드의 inheritance:true 는 각 레벨의 자기 플래그를 무시하고 체인을 강제한다.
  const forceInheritance = layers.some(
    (l) =>
      l.globalOverride === true &&
      typeof l.value === 'object' &&
      l.value !== null &&
      (l.value as { inheritance?: unknown }).inheritance === true,
  )
  const chain = resolveInheritanceChain(layers, forceInheritance ? { forceInheritance } : {})
  const { value, provenance } = mergeLayers(chain)

  // 병합 결과를 한 번 더 검증해 기본값 캐스케이드를 완성한다.
  const final = validateConfig(value)
  const config = final.ok ? final.value : (value as unknown as CodeRabbitConfig)
  if (!final.ok) {
    // 레이어별로 이미 보고한 경로는 중복 보고하지 않는다. 사용자는 파일과 라인이 붙은
    // 쪽을 원한다. 병합으로만 생기는 오류(배열 append로 maxItems 초과 등)만 추가한다.
    const reported = new Set(issues.map((i) => i.path))
    issues.push(
      ...final.issues
        .filter((i) => !reported.has(i.path))
        .map((i) => ({ ...i, message: `병합 결과: ${i.message}` })),
    )
  }

  return { config, provenance, files, layers: chain.map((l) => l.name), issues }
}

/**
 * `@veriqo configuration` 출력. 해석된 설정을 YAML로 내면서
 * 각 값의 출처를 주석으로 붙인다 (ADR-0006).
 */
export function formatWithProvenance(config: CodeRabbitConfig, prov: Provenance): string {
  const lines: string[] = []
  const walk = (v: unknown, path: string, indent: number): void => {
    const pad = '  '.repeat(indent)
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
      for (const [k, child] of Object.entries(v)) {
        const p = path ? `${path}.${k}` : k
        if (child !== null && typeof child === 'object' && !Array.isArray(child)) {
          lines.push(`${pad}${k}:`)
          walk(child, p, indent + 1)
        } else if (Array.isArray(child)) {
          const src = prov.get(p)
          lines.push(`${pad}${k}: ${JSON.stringify(child)}${src ? `  # ${src}` : ''}`)
        } else {
          const src = prov.get(p)
          lines.push(`${pad}${k}: ${JSON.stringify(child)}${src ? `  # ${src}` : ''}`)
        }
      }
      return
    }
    lines.push(`${pad}${JSON.stringify(v)}`)
  }
  walk(config, '', 0)
  return lines.join('\n')
}
