import {
  checkAstGrepConfig,
  checkBiomeConfig,
  checkEslintConfig,
  checkGolangciConfig,
  checkOxlintConfig,
  checkPylintConfig,
  checkRubocopConfig,
  type SafetyVerdict,
} from './safety.js'

/**
 * 정적분석 툴 레지스트리 (ADR-0005 · research/04 §tools).
 *
 * **여기 있는 툴은 전부 실행 가능해야 한다.** `execute.ts` 의 `COMMANDS` 와
 * `parse.ts` 의 `PARSERS` 에 짝이 있어야 한다는 뜻이다 — 한때 16종 중 8종이
 * 레지스트리에만 있고 실행 방법이 없어서, 계획 단계는 통과하고 실행에서
 * "실행 방법이 정의되지 않았다" 로 죽었다. `registry.test.ts` 가 이것을 막는다.
 *
 * 프로비저닝 매니페스트(`provision.ts`)와도 별개다. 매니페스트에는 있지만
 * 여기 없는 툴이 있다 — zizmor 가 그렇다. SARIF 를 내지만 `logicalLocations`
 * 만 써서 줄 번호가 없다(실측). 줄에 못 붙이는 진단은 우리 파이프라인에서
 * 쓸 데가 없으므로, 받아 둘 수는 있어도 리뷰에서 돌리지는 않는다.
 *
 * 각 항목이 답해야 하는 질문:
 * - 이 툴은 **어떤 확장자**를 이해하나 (변경 파일에 없으면 아예 호출하지 않는다)
 * - 프로젝트 **설정 파일**이 무엇인가 (있으면 그대로 쓴다)
 * - 이 툴이 성립하려면 **어떤 프로젝트 구조**가 필요한가 (Cargo.toml 등)
 * - 설정이 **실행 가능 코드를 로드**하나 (그러면 스킵 — ADR-0010)
 * - profile(chill/assertive)이 룰을 어떻게 바꾸나
 */

export type Profile = 'chill' | 'assertive'

export type ToolSpec = {
  id: string
  displayName: string
  /**
   * 이 툴이 이해하는 확장자 (점 포함). 변경 파일에 하나도 없으면 호출하지 않는다.
   * "PHP 린터는 Java 프로젝트에서 안 돌고 Rust 린터는 Python 에서 안 돈다".
   */
  extensions: readonly string[]
  /** 이름이 정확히 일치하면 설정으로 본다. 첫 번째로 발견된 것을 쓴다 */
  configFiles: readonly string[]
  /**
   * 이 파일들 중 하나가 있어야 툴이 성립한다. 비면 조건 없음.
   * 예: golangci-lint 는 go.mod, SQLFluff 는 dbt 프로젝트가 아니어도 되지만
   * Cargo 계열은 Cargo.toml 이 필요하다.
   */
  requiredProjectFiles?: readonly string[]
  /** 설정 파일 내용을 받아 안전성을 판정한다. 없으면 항상 안전 */
  checkConfig?: (source: string) => SafetyVerdict
  /**
   * 설정 파일이 **없을 때** profile 기반으로 생성/전달할 인자.
   * 설정이 있으면 그대로 쓰므로 이 값은 쓰지 않는다.
   */
  profileArgs?: Record<Profile, readonly string[]>
  /** chill 에서는 아예 돌리지 않는 툴 (PHPCS 같은 것) */
  skipInChill?: boolean
}

export const TOOLS: readonly ToolSpec[] = [
  {
    id: 'eslint',
    displayName: 'ESLint',
    extensions: ['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts', '.vue', '.svelte'],
    configFiles: [
      'eslint.config.js',
      'eslint.config.mjs',
      'eslint.config.cjs',
      'eslint.config.ts',
      '.eslintrc.js',
      '.eslintrc.cjs',
      '.eslintrc.json',
      '.eslintrc.yml',
      '.eslintrc.yaml',
      '.eslintrc',
    ],
    checkConfig: checkEslintConfig,
  },
  {
    id: 'biome',
    displayName: 'Biome',
    extensions: [
      '.js',
      '.jsx',
      '.mjs',
      '.cjs',
      '.ts',
      '.tsx',
      '.mts',
      '.cts',
      '.json',
      '.jsonc',
      '.css',
    ],
    configFiles: ['biome.json', 'biome.jsonc'],
    checkConfig: checkBiomeConfig,
    profileArgs: {
      // chill 은 correctness·suspicious·security·performance 에 집중.
      // assertive 는 style·accessibility·complexity 까지 (CSS 는 assertive 만).
      chill: ['--only=correctness', '--only=suspicious', '--only=security', '--only=performance'],
      assertive: [],
    },
  },
  {
    id: 'oxlint',
    displayName: 'Oxlint',
    extensions: [
      '.js',
      '.jsx',
      '.mjs',
      '.cjs',
      '.ts',
      '.tsx',
      '.mts',
      '.cts',
      '.vue',
      '.astro',
      '.svelte',
    ],
    configFiles: ['.oxlintrc.json', 'oxlint.json'],
    checkConfig: checkOxlintConfig,
  },
  {
    id: 'ruff',
    displayName: 'Ruff',
    extensions: ['.py', '.pyi'],
    configFiles: ['ruff.toml', '.ruff.toml', 'pyproject.toml'],
    profileArgs: {
      // research/04 §tools④ 의 룰 집합을 그대로 옮긴다.
      // `E4,E7,E9` 는 조사표의 "선택된 pycodestyle error" 다 — ruff 가 기본으로
      // 켜는 pycodestyle 하위집합이고, 나머지 `E`(줄 길이·공백)는 포매터의 일이다.
      chill: ['--select=F,B,S,BLE,T10,EXE,RUF,PLE,A,E4,E7,E9'],
      assertive: [
        '--select=F,B,S,BLE,T10,EXE,RUF,PLE,A,E4,E7,E9,ANN,ASYNC,FBT,C4,DTZ,DJ,ISC,LOG,G,PIE,PT,FLY,UP,PLR,SIM,PERF,RET,ARG,TRY,PLW',
      ],
    },
  },
  {
    id: 'pylint',
    displayName: 'Pylint',
    extensions: ['.py', '.pyi'],
    configFiles: ['.pylintrc', 'pylintrc', 'pyproject.toml', 'setup.cfg'],
    checkConfig: checkPylintConfig,
    profileArgs: {
      // chill: warning·convention + E0401(import 불가) + C0301(라인 길이) 필터
      chill: ['--disable=W,C', '--disable=E0401', '--disable=C0301'],
      assertive: [],
    },
  },
  {
    id: 'flake8',
    displayName: 'Flake8',
    extensions: ['.py', '.pyi'],
    configFiles: ['.flake8', 'setup.cfg', 'tox.ini'],
    profileArgs: {
      // chill 은 error 만 남긴다
      chill: ['--select=E9,F'],
      assertive: [],
    },
  },
  {
    id: 'rubocop',
    displayName: 'RuboCop',
    extensions: ['.rb', '.rake', '.gemspec', '.ru'],
    configFiles: ['.rubocop.yml', '.rubocop.yaml'],
    checkConfig: checkRubocopConfig,
  },
  {
    id: 'golangci-lint',
    displayName: 'golangci-lint',
    extensions: ['.go'],
    configFiles: ['.golangci.yml', '.golangci.yaml', '.golangci.toml', '.golangci.json'],
    requiredProjectFiles: ['go.mod'],
    checkConfig: checkGolangciConfig,
  },
  {
    id: 'shellcheck',
    displayName: 'ShellCheck',
    extensions: ['.sh', '.bash', '.ksh', '.zsh'],
    configFiles: ['.shellcheckrc'],
    profileArgs: {
      chill: ['--severity=error'],
      assertive: ['--severity=style'],
    },
  },
  {
    id: 'markdownlint',
    displayName: 'markdownlint',
    extensions: ['.md', '.markdown'],
    configFiles: [
      '.markdownlint.json',
      '.markdownlint.yaml',
      '.markdownlint.yml',
      '.markdownlint-cli2.jsonc',
    ],
  },
  {
    id: 'yamllint',
    displayName: 'YAMLlint',
    extensions: ['.yml', '.yaml'],
    configFiles: ['.yamllint', '.yamllint.yml', '.yamllint.yaml'],
    profileArgs: {
      chill: ['-d', 'relaxed'],
      assertive: ['-d', 'default'],
    },
  },
  {
    id: 'hadolint',
    displayName: 'Hadolint',
    // Dockerfile 은 확장자가 없다. 파일명 매칭은 `matchesTool` 이 따로 처리한다.
    extensions: ['.dockerfile'],
    configFiles: ['.hadolint.yaml', '.hadolint.yml'],
  },
  {
    id: 'sqlfluff',
    displayName: 'SQLFluff',
    extensions: ['.sql'],
    configFiles: ['.sqlfluff', 'setup.cfg', 'pyproject.toml'],
    profileArgs: {
      // **dialect 가 없으면 SQLFluff 는 아예 실행되지 않는다.** 설정이 있으면
      // 거기 적혀 있으므로 이 값은 쓰이지 않는다 (`skip.ts` 가 그렇게 건넨다).
      chill: ['--dialect', 'ansi'],
      assertive: ['--dialect', 'ansi'],
    },
  },
  {
    id: 'stylelint',
    displayName: 'Stylelint',
    extensions: ['.css', '.scss', '.sass', '.less'],
    configFiles: [
      '.stylelintrc',
      '.stylelintrc.json',
      '.stylelintrc.yaml',
      '.stylelintrc.yml',
      '.stylelintrc.js',
      '.stylelintrc.cjs',
      'stylelint.config.js',
      'stylelint.config.cjs',
      'stylelint.config.mjs',
    ],
    // **설정 없이는 돌지 않는다.** stylelint 는 기본 룰 셋이 없어서 설정이
    // 없으면 "No configuration provided" 로 끝난다 — ast-grep 과 같은 이유다.
    requiredProjectFiles: [
      '.stylelintrc',
      '.stylelintrc.json',
      '.stylelintrc.yaml',
      '.stylelintrc.yml',
      '.stylelintrc.js',
      '.stylelintrc.cjs',
      'stylelint.config.js',
      'stylelint.config.cjs',
      'stylelint.config.mjs',
    ],
  },
  {
    id: 'actionlint',
    displayName: 'actionlint',
    // 워크플로 파일만 본다. 경로 제한은 `FILENAME_RULES` 가 아니라 아래
    // `matchesTool` 의 디렉터리 규칙이 건다 — `.yml` 전부를 넘기면
    // actionlint 가 "워크플로가 아니다" 로 에러를 낸다.
    extensions: ['.yml', '.yaml'],
    configFiles: ['.github/actionlint.yaml', '.github/actionlint.yml'],
  },
  {
    id: 'tflint',
    displayName: 'TFLint',
    extensions: ['.tf', '.tfvars'],
    configFiles: ['.tflint.hcl'],
  },
  {
    id: 'trivy',
    displayName: 'Trivy',
    // 의존성·설정 파일 스캐너. 락파일과 IaC 를 본다.
    extensions: ['.lock', '.json', '.yaml', '.yml', '.tf', '.tfvars'],
    configFiles: ['trivy.yaml'],
    profileArgs: {
      chill: ['--severity', 'CRITICAL,HIGH'],
      assertive: ['--severity', 'CRITICAL,HIGH,MEDIUM,LOW,UNKNOWN'],
    },
  },
  {
    id: 'ast-grep',
    displayName: 'ast-grep',
    // 18+ 언어를 지원하지만, 우리는 **룰이 정한 언어만** 돈다. 확장자 목록은
    // "이 파일들이 바뀌면 후보에 넣는다"는 뜻이지 전부 검사한다는 뜻이 아니다.
    extensions: [
      '.js',
      '.jsx',
      '.mjs',
      '.cjs',
      '.ts',
      '.tsx',
      '.mts',
      '.cts',
      '.py',
      '.go',
      '.rb',
      '.rs',
      '.java',
      '.kt',
      '.c',
      '.cc',
      '.cpp',
      '.h',
      '.hpp',
      '.cs',
      '.php',
      '.swift',
      '.scala',
      '.lua',
      '.ex',
      '.exs',
    ],
    configFiles: ['sgconfig.yml', 'sgconfig.yaml'],
    // **룰이 없으면 돌리지 않는다.** 기본 룰 셋이 없는 도구다.
    requiredProjectFiles: ['sgconfig.yml', 'sgconfig.yaml'],
    checkConfig: checkAstGrepConfig,
  },
  {
    id: 'opengrep',
    displayName: 'OpenGrep',
    extensions: [
      '.js',
      '.jsx',
      '.ts',
      '.tsx',
      '.py',
      '.go',
      '.rb',
      '.java',
      '.kt',
      '.php',
      '.cs',
      '.rs',
      '.c',
      '.cc',
      '.cpp',
      '.h',
      '.hpp',
      '.scala',
      '.swift',
    ],
    configFiles: ['.opengrep.yml', '.semgrep.yml', '.semgrepignore'],
  },
]

/** 파일명이 확장자 없이 특정 툴에 속하는 경우 */
const FILENAME_RULES: ReadonlyArray<{ toolId: string; test: (name: string) => boolean }> = [
  {
    toolId: 'hadolint',
    // `Dockerfile`, `Dockerfile.dev`, `web.Dockerfile`
    test: (name) => /(^|\.)dockerfile$/i.test(name) || /^dockerfile(\.|$)/i.test(name),
  },
  {
    toolId: 'shellcheck',
    test: (name) => /^\.?(bashrc|bash_profile|profile|zshrc)$/.test(name),
  },
]

/**
 * ast-grep 은 **룰이 있을 때만** 돈다.
 *
 * 기본 룰 셋이 없는 도구라, 설정 없이 돌리면 아무것도 안 나오고 시간만 쓴다.
 * `configFiles` 가 아니라 `requiredProjectFiles` 로 거는 이유가 그것이다 —
 * 설정이 **없으면 실행 자체를 건너뛴다.**
 */
export function toolById(id: string): ToolSpec | undefined {
  return TOOLS.find((t) => t.id === id)
}

/**
 * 툴이 **경로**로 대상을 가리는 경우.
 *
 * 확장자만으로는 부족한 툴이 있다. actionlint 에 아무 `.yml` 이나 넘기면
 * "워크플로 파일이 아니다" 로 에러가 나고, 그 에러 때문에 진짜 워크플로
 * 진단까지 같이 사라진다.
 */
const PATH_RULES: Readonly<Record<string, RegExp>> = {
  actionlint: /(^|\/)\.github\/workflows\/[^/]+\.ya?ml$/i,
}

/** 이 경로가 이 툴의 대상인가 */
export function matchesTool(path: string, tool: ToolSpec): boolean {
  const pathRule = PATH_RULES[tool.id]
  if (pathRule !== undefined) return pathRule.test(path)
  const name = path.split('/').pop() ?? path
  const lower = name.toLowerCase()
  const dot = lower.lastIndexOf('.')
  const ext = dot > 0 ? lower.slice(dot) : ''
  if (ext !== '' && tool.extensions.includes(ext)) return true
  return FILENAME_RULES.some((r) => r.toolId === tool.id && r.test(lower))
}

/** 변경 파일 중 이 툴이 볼 것들 */
export function targetsFor(paths: readonly string[], tool: ToolSpec): string[] {
  return paths.filter((p) => matchesTool(p, tool))
}
