/**
 * 툴 프로비저닝 (ADR-0005 2계층).
 *
 * **아무것도 자동으로 설치하지 않는다.** 리뷰 도중에 바이너리를 내려받는
 * 일은 없다 — 사용자가 `veriqo tools install` 을 직접 쳐야 한다. 코드 리뷰를
 * 돌렸을 뿐인데 머신에 파일이 생기면 그것은 놀라움이고, 놀라움은 신뢰를
 * 깎는다.
 *
 * 계층은 둘이다:
 * 1. **프로젝트 툴체인 우선** — 설치돼 있으면 그 버전·설정·suppression 으로
 *    실행한다. CodeRabbit 이 구조적으로 못 하는 이점이다
 * 2. **프로비저닝** — 없을 때만, 그리고 **사용자가 명시적으로 요청할 때만**
 */

export const RUNNERS = ['npx', 'uvx', 'go', 'binary'] as const
export type Runner = (typeof RUNNERS)[number]

export type ToolManifest = {
  id: string
  displayName: string
  runner: Runner
  /**
   * 버전을 고정한다.
   *
   * **`latest` 를 쓰지 않는다.** 린터가 조용히 올라가면 어제 통과한 코드가
   * 오늘 실패하고, 사용자는 우리가 뭔가 바꿨다고 생각한다.
   */
  version: string
  /** `npx`·`uvx` 패키지 이름. 러너가 `binary` 면 없다 */
  pkg?: string
  /** `go run` 모듈 경로 */
  module?: string
  /** 단일 바이너리의 릴리스 URL 템플릿. `{version}`·{os}`·`{arch}` 를 치환한다 */
  urlTemplate?: string
  /** 설치 없이 실행만으로 되나. `npx`·`uvx`·`go run` 이 그렇다 */
  ephemeral: boolean
  /** 무엇을 하는 툴인가. 설치 전에 사용자에게 보여 준다 */
  what: string
}

/**
 * 프로비저닝 가능한 툴.
 *
 * **레지스트리(`TOOLS`)와 별개다.** 레지스트리는 "어떻게 실행하고 출력을
 * 어떻게 읽나"이고 여기는 "없을 때 어떻게 가져오나"다. 섞으면 실행 코드가
 * 설치 걱정을 하게 된다.
 */
export const MANIFESTS: readonly ToolManifest[] = [
  {
    id: 'eslint',
    displayName: 'ESLint',
    runner: 'npx',
    pkg: 'eslint',
    version: '9.18.0',
    ephemeral: true,
    what: 'JavaScript·TypeScript 린터',
  },
  {
    id: 'oxlint',
    displayName: 'Oxlint',
    runner: 'npx',
    pkg: 'oxlint',
    version: '0.15.7',
    ephemeral: true,
    what: '빠른 JS·TS 린터 (Rust 구현)',
  },
  {
    id: 'ruff',
    displayName: 'Ruff',
    runner: 'uvx',
    pkg: 'ruff',
    version: '0.9.2',
    ephemeral: true,
    what: 'Python 린터·포매터',
  },
  {
    id: 'pylint',
    displayName: 'Pylint',
    runner: 'uvx',
    pkg: 'pylint',
    version: '3.3.3',
    ephemeral: true,
    what: 'Python 정적분석',
  },
  {
    id: 'yamllint',
    displayName: 'yamllint',
    runner: 'uvx',
    pkg: 'yamllint',
    version: '1.35.1',
    ephemeral: true,
    what: 'YAML 린터',
  },
  {
    id: 'sqlfluff',
    displayName: 'SQLFluff',
    runner: 'uvx',
    pkg: 'sqlfluff',
    version: '3.3.0',
    ephemeral: true,
    what: 'SQL 린터',
  },
  {
    id: 'actionlint',
    displayName: 'actionlint',
    runner: 'go',
    module: 'github.com/rhysd/actionlint/cmd/actionlint',
    version: 'v1.7.7',
    ephemeral: true,
    what: 'GitHub Actions 워크플로 린터',
  },
  {
    id: 'shellcheck',
    displayName: 'ShellCheck',
    runner: 'binary',
    version: 'v0.10.0',
    urlTemplate:
      'https://github.com/koalaman/shellcheck/releases/download/{version}/shellcheck-{version}.{os}.{arch}.tar.xz',
    ephemeral: false,
    what: '셸 스크립트 린터',
  },
  {
    id: 'hadolint',
    displayName: 'hadolint',
    runner: 'binary',
    version: 'v2.12.0',
    urlTemplate:
      'https://github.com/hadolint/hadolint/releases/download/{version}/hadolint-{os}-{arch}',
    ephemeral: false,
    what: 'Dockerfile 린터',
  },
  {
    id: 'ast-grep',
    displayName: 'ast-grep',
    runner: 'npx',
    pkg: '@ast-grep/cli',
    version: '0.34.2',
    ephemeral: true,
    what: 'AST 기반 커스텀 룰 (P13 커스텀 체크가 쓴다)',
  },
]

export function manifestFor(id: string): ToolManifest | undefined {
  return MANIFESTS.find((m) => m.id === id)
}

export type Availability = {
  id: string
  /** 프로젝트·PATH 에 이미 있나 */
  installed: boolean
  /** 프로비저닝할 수 있나 */
  provisionable: boolean
  /** 실행 없이 쓸 수 있나 (`npx`·`uvx`·`go run`) */
  ephemeral: boolean
  /** 사용자에게 보여 줄 한 줄 */
  note: string
}

export type PlanInput = {
  /** PATH·프로젝트에서 찾은 툴 id */
  installed: readonly string[]
  /** 이 변경에 필요한 툴 id */
  wanted: readonly string[]
}

/**
 * 무엇을 가져와야 하는지 정리한다.
 *
 * **설치하지 않는다.** 목록만 만든다 — 실행은 사용자가 명령을 쳤을 때만.
 */
export function planProvision(input: PlanInput): Availability[] {
  const have = new Set(input.installed)
  return input.wanted.map((id) => {
    const m = manifestFor(id)
    if (have.has(id)) {
      return {
        id,
        installed: true,
        provisionable: m !== undefined,
        ephemeral: m?.ephemeral ?? false,
        // **이미 있으면 프로비저닝을 권하지 않는다.** 프로젝트 버전이
        // 우리 고정 버전보다 정확하다 — 그 리포의 설정과 suppression 을 쓴다.
        note: '이미 설치돼 있다 — 프로젝트 버전을 그대로 쓴다',
      }
    }
    if (m === undefined) {
      return {
        id,
        installed: false,
        provisionable: false,
        ephemeral: false,
        note: '프로비저닝 매니페스트가 없다 — 직접 설치해야 쓸 수 있다',
      }
    }
    return {
      id,
      installed: false,
      provisionable: true,
      ephemeral: m.ephemeral,
      note: m.ephemeral
        ? `${m.runner} 로 실행만 한다 (설치 없음, ${m.version} 고정)`
        : `바이너리를 내려받아야 한다 (${m.version} 고정)`,
    }
  })
}

/**
 * 프로비저닝 동의 문구.
 *
 * **무엇이 어디에 생기는지 정확히 말한다.** "툴을 설치할까요?" 로는 사용자가
 * 무엇에 동의하는지 알 수 없다.
 */
export function consentText(items: readonly ToolManifest[], cacheDir: string): string {
  const ephemeral = items.filter((m) => m.ephemeral)
  const downloads = items.filter((m) => !m.ephemeral)
  const lines: string[] = []

  if (downloads.length > 0) {
    lines.push(
      `**${cacheDir} 에 바이너리 ${downloads.length}개를 내려받는다:**`,
      '',
      ...downloads.map((m) => `- ${m.displayName} ${m.version} — ${m.what}`),
      '',
    )
  }
  if (ephemeral.length > 0) {
    lines.push(
      `**실행 시점에 ${ephemeral.length}개를 받아 쓴다** (npx·uvx·go 캐시에 남는다):`,
      '',
      ...ephemeral.map((m) => `- ${m.displayName} ${m.version} (${m.runner}) — ${m.what}`),
      '',
    )
  }
  lines.push(
    '버전은 전부 고정돼 있다 — `latest` 를 쓰지 않는다. 린터가 조용히 올라가면',
    '어제 통과한 코드가 오늘 실패하고, 사용자는 우리가 뭔가 바꿨다고 생각한다.',
  )
  return lines.join('\n')
}

export type OsArch = { os: string; arch: string }

/**
 * 바이너리 URL.
 *
 * **모르는 플랫폼이면 만들지 않는다.** 없는 URL 로 받으러 가면 404 를 보고
 * 사용자가 우리 버그로 오해한다.
 */
export function binaryUrl(m: ToolManifest, plat: OsArch): string | undefined {
  if (m.urlTemplate === undefined) return undefined
  const os = OS_NAME[m.id]?.[plat.os] ?? plat.os
  const arch = ARCH_NAME[m.id]?.[plat.arch] ?? plat.arch
  if (os === '' || arch === '') return undefined
  return m.urlTemplate
    .replace(/\{version\}/g, m.version)
    .replace(/\{os\}/g, os)
    .replace(/\{arch\}/g, arch)
}

/** 릴리스마다 OS·아키텍처 이름이 다르다. 툴별로 적는다 */
const OS_NAME: Record<string, Record<string, string>> = {
  shellcheck: { darwin: 'darwin', linux: 'linux' },
  hadolint: { darwin: 'Darwin', linux: 'Linux' },
}

const ARCH_NAME: Record<string, Record<string, string>> = {
  shellcheck: { arm64: 'aarch64', x64: 'x86_64' },
  hadolint: { arm64: 'arm64', x64: 'x86_64' },
}

export type RunCommand = { command: string; args: string[] }

/**
 * 프로비저닝된 툴을 실행하는 명령.
 *
 * **`--yes` 를 붙이지 않는다.** `npx` 가 설치를 물으면 물어야 한다 — 우리가
 * 대신 예라고 답하면 동의 게이트를 우회하는 것이다. 사용자가
 * `veriqo tools install` 로 미리 받아 두면 물어볼 것이 없다.
 */
export function runCommandFor(m: ToolManifest, cacheDir: string): RunCommand | undefined {
  switch (m.runner) {
    case 'npx':
      return m.pkg === undefined ? undefined : { command: 'npx', args: [`${m.pkg}@${m.version}`] }
    case 'uvx':
      return m.pkg === undefined ? undefined : { command: 'uvx', args: [`${m.pkg}==${m.version}`] }
    case 'go':
      return m.module === undefined
        ? undefined
        : { command: 'go', args: ['run', `${m.module}@${m.version}`] }
    case 'binary':
      return { command: `${cacheDir}/${m.id}`, args: [] }
  }
}
