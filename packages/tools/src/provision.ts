/**
 * 툴 프로비저닝 (ADR-0005 2계층).
 *
 * **아무것도 자동으로 설치하지 않는다.** 리뷰 도중에 바이너리를 내려받는
 * 일은 없다 — 사용자가 `veriqo tools --install --yes` 를 직접 쳐야 한다. 코드
 * 리뷰를 돌렸을 뿐인데 머신에 파일이 생기면 그것은 놀라움이고, 놀라움은
 * 신뢰를 깎는다.
 *
 * 계층은 둘이다:
 * 1. **프로젝트 툴체인 우선** — 설치돼 있으면 그 버전·설정·suppression 으로
 *    실행한다. CodeRabbit 이 구조적으로 못 하는 이점이다
 * 2. **프로비저닝** — 없을 때만, 그리고 **사용자가 명시적으로 요청할 때만**
 */

export const RUNNERS = ['npx', 'uvx', 'go', 'binary'] as const
export type Runner = (typeof RUNNERS)[number]

/**
 * 지원 플랫폼.
 *
 * 윈도우는 없다. 리뷰 러너가 `claude` CLI 와 POSIX 셸을 가정하고 있어서,
 * 자산만 추가해 봐야 나머지가 돌지 않는다. **반만 되는 것을 된다고 적지 않는다.**
 */
export const PLATFORMS = ['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64'] as const
export type Platform = (typeof PLATFORMS)[number]

export type ArchiveKind = 'tar.gz' | 'tar.xz' | 'zip'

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
  /** 릴리스 자산들의 공통 URL 앞부분 */
  releaseBase?: string
  /**
   * 플랫폼별 자산 파일명.
   *
   * **템플릿이 아니라 실제 이름이다.** 처음엔 `{os}`·`{arch}` 치환으로 짰는데
   * 실제 릴리스는 그렇게 규칙적이지 않다 — trivy 는 `macOS-ARM64` 와
   * `Linux-64bit` 을 같이 쓰고, zizmor 는 rust 타깃 트리플을 쓴다. 치환식은
   * 틀렸을 때 404 로만 드러나므로, 파일명을 그대로 적고 사람이 대조할 수 있게 한다.
   */
  assets?: Partial<Record<Platform, string>>
  /** 자산이 압축이면 어떤 형식인가. 없으면 단일 실행파일 */
  archive?: ArchiveKind
  /** 압축 안에서 찾을 실행파일 이름. 기본은 `id` */
  binaryName?: string
  /** 설치 없이 실행만으로 되나. `npx`·`uvx`·`go run` 이 그렇다 */
  ephemeral: boolean
  /** 무엇을 하는 툴인가. 설치 전에 사용자에게 보여 준다 */
  what: string
  /** 어떤 영역을 보는가. 대시보드 목록과 검색에 쓴다 */
  tags?: readonly string[]
}

/** `process.platform`·`process.arch` 를 플랫폼 키로. **모르면 만들지 않는다** */
export function platformKey(os: string, arch: string): Platform | undefined {
  const key = `${os}-${arch}`
  return (PLATFORMS as readonly string[]).includes(key) ? (key as Platform) : undefined
}

const GH = 'https://github.com'

/**
 * 프로비저닝 가능한 툴.
 *
 * **레지스트리(`TOOLS`)와 별개다.** 레지스트리는 "어떻게 실행하고 출력을
 * 어떻게 읽나"이고 여기는 "없을 때 어떻게 가져오나"다. 섞으면 실행 코드가
 * 설치 걱정을 하게 된다.
 *
 * 여기 **없는** 툴이 많다 — RuboCop·Brakeman(gem), PHPStan·PHPMD(composer),
 * detekt·PMD(JVM), SwiftLint(macOS 번들), cppcheck·clang-tidy(시스템 패키지).
 * 전부 그 언어의 패키지 매니저가 프로젝트 안에서 관리하는 것들이라,
 * 우리가 따로 받아 두면 프로젝트가 쓰는 버전과 어긋난다. 그쪽은 1계층
 * (프로젝트 툴체인 우선)이 이미 정답이고, 없으면 `planProvision` 이
 * "직접 설치해야 한다"고 말한다. **억지로 채우지 않는다.**
 */
export const MANIFESTS: readonly ToolManifest[] = [
  // ── npx: JS·TS 생태계 + 마크업 ───────────────────────────────────────
  {
    id: 'eslint',
    displayName: 'ESLint',
    runner: 'npx',
    pkg: 'eslint',
    version: '10.10.0',
    ephemeral: true,
    what: 'JavaScript·TypeScript 린터',
    tags: ['javascript', 'typescript'],
  },
  {
    id: 'oxlint',
    displayName: 'Oxlint',
    runner: 'npx',
    pkg: 'oxlint',
    version: '1.83.0',
    ephemeral: true,
    what: '빠른 JS·TS 린터 (Rust 구현)',
    tags: ['javascript', 'typescript'],
  },
  {
    id: 'biome',
    displayName: 'Biome',
    runner: 'npx',
    pkg: '@biomejs/biome',
    version: '2.5.13',
    ephemeral: true,
    what: 'JS·TS·JSON 린터 겸 포매터',
    tags: ['javascript', 'typescript', 'json'],
  },
  {
    id: 'stylelint',
    displayName: 'Stylelint',
    runner: 'npx',
    pkg: 'stylelint',
    version: '17.15.0',
    ephemeral: true,
    what: 'CSS·SCSS 린터',
    tags: ['css'],
  },
  {
    id: 'htmlhint',
    displayName: 'HTMLHint',
    runner: 'npx',
    pkg: 'htmlhint',
    version: '1.9.2',
    ephemeral: true,
    what: 'HTML 린터',
    tags: ['html'],
  },
  {
    id: 'markdownlint',
    displayName: 'markdownlint',
    runner: 'npx',
    pkg: 'markdownlint-cli2',
    version: '0.23.2',
    ephemeral: true,
    what: '마크다운 린터',
    tags: ['markdown', 'docs'],
  },
  {
    id: 'prisma-lint',
    displayName: 'Prisma Lint',
    runner: 'npx',
    pkg: 'prisma-lint',
    version: '0.13.1',
    ephemeral: true,
    what: 'Prisma 스키마 린터',
    tags: ['prisma', 'schema'],
  },
  {
    id: 'ember-template-lint',
    displayName: 'ember-template-lint',
    runner: 'npx',
    pkg: 'ember-template-lint',
    version: '7.9.3',
    ephemeral: true,
    what: 'Ember 핸들바 템플릿 린터',
    tags: ['ember', 'handlebars'],
  },
  {
    id: 'ast-grep',
    displayName: 'ast-grep',
    runner: 'npx',
    pkg: '@ast-grep/cli',
    version: '0.45.3',
    ephemeral: true,
    what: 'AST 기반 커스텀 룰 (P13 커스텀 체크가 쓴다)',
    tags: ['custom-rules'],
  },
  {
    id: 'redocly',
    displayName: 'Redocly CLI',
    runner: 'npx',
    pkg: '@redocly/cli',
    version: '2.53.2',
    ephemeral: true,
    what: 'OpenAPI 스펙 린터',
    tags: ['openapi', 'api'],
  },

  // ── uvx: Python 생태계 + 다목적 스캐너 ───────────────────────────────
  {
    id: 'ruff',
    displayName: 'Ruff',
    runner: 'uvx',
    pkg: 'ruff',
    version: '0.16.7',
    ephemeral: true,
    what: 'Python 린터·포매터',
    tags: ['python'],
  },
  {
    id: 'pylint',
    displayName: 'Pylint',
    runner: 'uvx',
    pkg: 'pylint',
    version: '4.0.8',
    ephemeral: true,
    what: 'Python 정적분석',
    tags: ['python'],
  },
  {
    id: 'flake8',
    displayName: 'Flake8',
    runner: 'uvx',
    pkg: 'flake8',
    version: '7.3.0',
    ephemeral: true,
    what: 'Python 스타일 린터',
    tags: ['python'],
  },
  {
    id: 'yamllint',
    displayName: 'yamllint',
    runner: 'uvx',
    pkg: 'yamllint',
    version: '1.38.0',
    ephemeral: true,
    what: 'YAML 린터',
    tags: ['yaml'],
  },
  {
    id: 'sqlfluff',
    displayName: 'SQLFluff',
    runner: 'uvx',
    pkg: 'sqlfluff',
    version: '4.3.0',
    ephemeral: true,
    what: 'SQL 린터',
    tags: ['sql'],
  },
  {
    id: 'semgrep',
    displayName: 'Semgrep',
    runner: 'uvx',
    pkg: 'semgrep',
    version: '1.177.0',
    ephemeral: true,
    what: '다언어 패턴 기반 정적분석·보안 스캔',
    tags: ['security', 'multi-language'],
  },
  {
    id: 'checkov',
    displayName: 'Checkov',
    runner: 'uvx',
    pkg: 'checkov',
    version: '3.3.17',
    ephemeral: true,
    what: 'IaC 보안 스캔 (Terraform·CloudFormation·K8s)',
    tags: ['security', 'iac'],
  },

  // ── go run ───────────────────────────────────────────────────────────
  {
    id: 'actionlint',
    displayName: 'actionlint',
    runner: 'go',
    module: 'github.com/rhysd/actionlint/cmd/actionlint',
    version: 'v1.7.12',
    ephemeral: true,
    what: 'GitHub Actions 워크플로 린터',
    tags: ['ci', 'github-actions'],
  },
  {
    id: 'oasdiff',
    displayName: 'oasdiff',
    runner: 'go',
    module: 'github.com/oasdiff/oasdiff',
    version: 'v1.32.1',
    ephemeral: true,
    what: 'OpenAPI 파괴적 변경 탐지',
    tags: ['openapi', 'api', 'breaking-change'],
  },
  {
    id: 'buf',
    displayName: 'Buf',
    runner: 'go',
    module: 'github.com/bufbuild/buf/cmd/buf',
    version: 'v1.73.0',
    ephemeral: true,
    what: 'Protobuf 린터·파괴적 변경 탐지',
    tags: ['protobuf', 'breaking-change'],
  },
  {
    id: 'revive',
    displayName: 'revive',
    runner: 'go',
    module: 'github.com/mgechev/revive',
    version: 'v1.16.0',
    ephemeral: true,
    what: 'Go 린터',
    tags: ['go'],
  },

  // ── binary: 단일 실행파일 ────────────────────────────────────────────
  {
    id: 'hadolint',
    displayName: 'hadolint',
    runner: 'binary',
    version: 'v2.15.1',
    releaseBase: `${GH}/hadolint/hadolint/releases/download/v2.15.1`,
    assets: {
      'darwin-arm64': 'hadolint-macos-arm64',
      'darwin-x64': 'hadolint-macos-x86_64',
      'linux-arm64': 'hadolint-linux-arm64',
      'linux-x64': 'hadolint-linux-x86_64',
    },
    ephemeral: false,
    what: 'Dockerfile 린터',
    tags: ['docker'],
  },
  {
    id: 'osv-scanner',
    displayName: 'OSV-Scanner',
    runner: 'binary',
    version: 'v2.6.0',
    releaseBase: `${GH}/google/osv-scanner/releases/download/v2.6.0`,
    assets: {
      'darwin-arm64': 'osv-scanner_darwin_arm64',
      'darwin-x64': 'osv-scanner_darwin_amd64',
      'linux-arm64': 'osv-scanner_linux_arm64',
      'linux-x64': 'osv-scanner_linux_amd64',
    },
    ephemeral: false,
    what: '의존성 취약점 스캔 (OSV 데이터베이스)',
    tags: ['security', 'dependencies'],
  },
  {
    id: 'regal',
    displayName: 'Regal',
    runner: 'binary',
    version: 'v0.42.0',
    releaseBase: `${GH}/open-policy-agent/regal/releases/download/v0.42.0`,
    assets: {
      'darwin-arm64': 'regal_Darwin_arm64',
      'darwin-x64': 'regal_Darwin_x86_64',
      'linux-arm64': 'regal_Linux_arm64',
      'linux-x64': 'regal_Linux_x86_64',
    },
    ephemeral: false,
    what: 'Rego (OPA 정책) 린터',
    tags: ['rego', 'policy'],
  },
  {
    id: 'checkmake',
    displayName: 'checkmake',
    runner: 'binary',
    version: 'v0.3.2',
    releaseBase: `${GH}/mrtazz/checkmake/releases/download/v0.3.2`,
    assets: {
      'darwin-arm64': 'checkmake-v0.3.2.darwin.arm64',
      'darwin-x64': 'checkmake-v0.3.2.darwin.amd64',
      'linux-arm64': 'checkmake-v0.3.2.linux.arm64',
      'linux-x64': 'checkmake-v0.3.2.linux.amd64',
    },
    ephemeral: false,
    what: 'Makefile 린터',
    tags: ['make'],
  },

  // ── binary: 압축 배포 ────────────────────────────────────────────────
  {
    id: 'shellcheck',
    displayName: 'ShellCheck',
    runner: 'binary',
    version: 'v0.11.0',
    releaseBase: `${GH}/koalaman/shellcheck/releases/download/v0.11.0`,
    assets: {
      'darwin-arm64': 'shellcheck-v0.11.0.darwin.aarch64.tar.gz',
      'darwin-x64': 'shellcheck-v0.11.0.darwin.x86_64.tar.gz',
      'linux-arm64': 'shellcheck-v0.11.0.linux.aarch64.tar.gz',
      'linux-x64': 'shellcheck-v0.11.0.linux.x86_64.tar.gz',
    },
    // `.tar.xz` 도 있지만 `.tar.gz` 를 쓴다 — xz 는 tar 빌드에 따라 못 풀 수 있다.
    archive: 'tar.gz',
    ephemeral: false,
    what: '셸 스크립트 린터',
    tags: ['shell'],
  },
  {
    id: 'golangci-lint',
    displayName: 'golangci-lint',
    runner: 'binary',
    version: 'v2.13.2',
    releaseBase: `${GH}/golangci/golangci-lint/releases/download/v2.13.2`,
    assets: {
      'darwin-arm64': 'golangci-lint-2.13.2-darwin-arm64.tar.gz',
      'darwin-x64': 'golangci-lint-2.13.2-darwin-amd64.tar.gz',
      'linux-arm64': 'golangci-lint-2.13.2-linux-arm64.tar.gz',
      'linux-x64': 'golangci-lint-2.13.2-linux-amd64.tar.gz',
    },
    archive: 'tar.gz',
    ephemeral: false,
    what: 'Go 린터 모음',
    tags: ['go'],
  },
  {
    id: 'trivy',
    displayName: 'Trivy',
    runner: 'binary',
    version: 'v0.74.0',
    releaseBase: `${GH}/aquasecurity/trivy/releases/download/v0.74.0`,
    assets: {
      'darwin-arm64': 'trivy_0.74.0_macOS-ARM64.tar.gz',
      'darwin-x64': 'trivy_0.74.0_macOS-64bit.tar.gz',
      'linux-arm64': 'trivy_0.74.0_Linux-ARM64.tar.gz',
      'linux-x64': 'trivy_0.74.0_Linux-64bit.tar.gz',
    },
    archive: 'tar.gz',
    ephemeral: false,
    what: '컨테이너·IaC·의존성 취약점 스캔',
    tags: ['security', 'iac', 'docker', 'dependencies'],
  },
  {
    id: 'tflint',
    displayName: 'TFLint',
    runner: 'binary',
    version: 'v0.64.0',
    releaseBase: `${GH}/terraform-linters/tflint/releases/download/v0.64.0`,
    assets: {
      'darwin-arm64': 'tflint_darwin_arm64.zip',
      'darwin-x64': 'tflint_darwin_amd64.zip',
      'linux-arm64': 'tflint_linux_arm64.zip',
      'linux-x64': 'tflint_linux_amd64.zip',
    },
    archive: 'zip',
    ephemeral: false,
    what: 'Terraform 린터',
    tags: ['terraform', 'iac'],
  },
  {
    id: 'trufflehog',
    displayName: 'TruffleHog',
    runner: 'binary',
    version: 'v3.97.4',
    releaseBase: `${GH}/trufflesecurity/trufflehog/releases/download/v3.97.4`,
    assets: {
      'darwin-arm64': 'trufflehog_3.97.4_darwin_arm64.tar.gz',
      'darwin-x64': 'trufflehog_3.97.4_darwin_amd64.tar.gz',
      'linux-arm64': 'trufflehog_3.97.4_linux_arm64.tar.gz',
      'linux-x64': 'trufflehog_3.97.4_linux_amd64.tar.gz',
    },
    archive: 'tar.gz',
    ephemeral: false,
    what: '커밋된 비밀 탐지 (검증까지 한다)',
    tags: ['security', 'secrets'],
  },
  {
    id: 'zizmor',
    displayName: 'zizmor',
    runner: 'binary',
    version: 'v1.30.1',
    releaseBase: `${GH}/woodruffw/zizmor/releases/download/v1.30.1`,
    assets: {
      'darwin-arm64': 'zizmor-aarch64-apple-darwin.tar.gz',
      'darwin-x64': 'zizmor-x86_64-apple-darwin.tar.gz',
      'linux-arm64': 'zizmor-aarch64-unknown-linux-gnu.tar.gz',
      'linux-x64': 'zizmor-x86_64-unknown-linux-gnu.tar.gz',
    },
    archive: 'tar.gz',
    ephemeral: false,
    what: 'GitHub Actions 보안 감사',
    tags: ['security', 'ci', 'github-actions'],
  },
  {
    id: 'vale',
    displayName: 'Vale',
    runner: 'binary',
    version: 'v3.21.0',
    releaseBase: `${GH}/errata-ai/vale/releases/download/v3.21.0`,
    assets: {
      'darwin-arm64': 'vale_3.21.0_macOS_arm64.tar.gz',
      'darwin-x64': 'vale_3.21.0_macOS_64-bit.tar.gz',
      'linux-arm64': 'vale_3.21.0_Linux_arm64.tar.gz',
      'linux-x64': 'vale_3.21.0_Linux_64-bit.tar.gz',
    },
    archive: 'tar.gz',
    ephemeral: false,
    what: '산문 스타일 린터 (문서 톤·용어)',
    tags: ['docs', 'prose'],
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

export type ResolvedAsset = {
  url: string
  /** 압축이면 형식. 없으면 받은 파일이 곧 실행파일이다 */
  archive?: ArchiveKind
  /** 압축 안에서 찾을 이름 */
  binaryName: string
}

/**
 * 이 플랫폼에서 무엇을 어디서 받아야 하나.
 *
 * **모르는 플랫폼이면 만들지 않는다.** 없는 URL 로 받으러 가면 404 를 보고
 * 사용자가 우리 버그로 오해한다 — 실제로 그랬다. 이전 구현은 `{os}`·`{arch}`
 * 치환식이었는데, hadolint 가 v2.13 에서 자산 이름을 `Darwin-x86_64` 에서
 * `macos-x86_64` 로 바꾸면서 조용히 404 가 됐다. 이름을 그대로 적으면
 * 버전을 올릴 때 이름도 같이 봐야 하므로 이런 종류의 실패가 남지 않는다.
 */
export function resolveAsset(m: ToolManifest, plat: OsArch): ResolvedAsset | undefined {
  if (m.releaseBase === undefined || m.assets === undefined) return undefined
  const key = platformKey(plat.os, plat.arch)
  if (key === undefined) return undefined
  const name = m.assets[key]
  if (name === undefined) return undefined
  return {
    url: `${m.releaseBase}/${name}`,
    ...(m.archive !== undefined ? { archive: m.archive } : {}),
    binaryName: m.binaryName ?? m.id,
  }
}

/** 편의 함수. URL 만 필요할 때 */
export function binaryUrl(m: ToolManifest, plat: OsArch): string | undefined {
  return resolveAsset(m, plat)?.url
}

export type RunCommand = { command: string; args: string[] }

/**
 * 프로비저닝된 툴을 실행하는 명령.
 *
 * **`--yes` 를 붙이지 않는다.** `npx` 가 설치를 물으면 물어야 한다 — 우리가
 * 대신 예라고 답하면 동의 게이트를 우회하는 것이다. 사용자가
 * `veriqo tools --install --yes` 로 미리 받아 두면 물어볼 것이 없다.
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
