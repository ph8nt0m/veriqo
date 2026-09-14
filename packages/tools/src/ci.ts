/**
 * CI 중복 감지 (research/04 §tools①).
 *
 * CodeRabbit 툴 문서 62쪽 거의 전부에 같은 문장이 있다:
 * *"X is already running in GitHub Actions, GitLab CI, CircleCI, or Azure Pipelines"* → 스킵.
 *
 * 목적은 **중복 코멘트를 만들지 않는 것**이다. CI 가 이미 ESLint 를 돌려 PR 에
 * 실패를 남기는데 리뷰어가 같은 걸 또 지적하면 순수한 소음이다 (ADR-0009).
 *
 * 판정은 **보수적**으로 한다: 확실히 그 툴을 돌리는 것만 스킵한다.
 * 애매하면 돌린다 — 중복 코멘트보다 누락이 더 나쁘다.
 */

export type CiFile = {
  /** 리포 루트 기준 경로. 어디서 찾았는지 사용자에게 보여준다 */
  path: string
  content: string
}

/** CI 설정 파일을 찾을 위치 (글로브가 아니라 접두사·정확 경로) */
export const CI_CONFIG_PATHS = [
  '.github/workflows/', // 디렉터리 — 안의 *.yml / *.yaml 전부
  '.gitlab-ci.yml',
  '.gitlab-ci.yaml',
  '.circleci/config.yml',
  '.circleci/config.yaml',
  'azure-pipelines.yml',
  'azure-pipelines.yaml',
  '.azure-pipelines.yml',
] as const

/** 이 파일이 CI 설정인가 */
export function isCiConfigPath(path: string): boolean {
  const p = path.replace(/^\.\//, '')
  if (p.startsWith('.github/workflows/')) return /\.ya?ml$/.test(p)
  return (CI_CONFIG_PATHS as readonly string[]).includes(p)
}

/**
 * CI 설정 본문에서 어떤 툴이 실행되는지 찾는다.
 *
 * YAML 을 파싱하지 않고 **명령 문자열을 본다.** 이유:
 * - `run:` 안의 쉘 스크립트, composite action, `npm run lint` 같은 간접 호출까지
 *   잡으려면 어차피 텍스트를 봐야 한다.
 * - CI 문법은 4개 플랫폼이 다르고 재사용 워크플로·매트릭스까지 있어 구조적
 *   파싱으로 완전성을 얻을 수 없다.
 *
 * 그래서 **거짓 양성(스킵)을 줄이는 방향**으로 패턴을 좁게 잡는다.
 */
export type CiToolMatch = {
  toolId: string
  /** 어느 CI 파일에서 발견했나 */
  path: string
  /** 매칭된 텍스트 조각. 판단 근거를 사용자에게 보여준다 */
  evidence: string
}

/**
 * 툴별 CI 감지 패턴.
 *
 * `npm run lint` 처럼 간접 호출은 **잡지 않는다** — 그 스크립트가 무엇을 하는지
 * CI 파일만 보고 알 수 없고, 추측해서 스킵하면 리뷰가 조용히 비어진다.
 */
const CI_PATTERNS: ReadonlyArray<{ toolId: string; patterns: RegExp[] }> = [
  {
    toolId: 'eslint',
    patterns: [/\beslint\b(?!-)/, /\beslint_d\b/, /reviewdog\/action-eslint/],
  },
  { toolId: 'biome', patterns: [/\bbiome\s+(?:ci|check|lint)\b/, /biomejs\/setup-biome/] },
  { toolId: 'oxlint', patterns: [/\boxlint\b/] },
  { toolId: 'ruff', patterns: [/\bruff\s+(?:check|format)\b/, /astral-sh\/ruff-action/] },
  { toolId: 'pylint', patterns: [/\bpylint\b/] },
  { toolId: 'flake8', patterns: [/\bflake8\b/] },
  { toolId: 'rubocop', patterns: [/\brubocop\b/] },
  {
    toolId: 'golangci-lint',
    patterns: [/\bgolangci-lint\s+run\b/, /golangci\/golangci-lint-action/],
  },
  { toolId: 'shellcheck', patterns: [/\bshellcheck\b/, /ludeeus\/action-shellcheck/] },
  { toolId: 'markdownlint', patterns: [/\bmarkdownlint(?:-cli2?)?\b/, /DavidAnson\/markdownlint/] },
  { toolId: 'yamllint', patterns: [/\byamllint\b/] },
  { toolId: 'hadolint', patterns: [/\bhadolint\b/] },
  { toolId: 'sqlfluff', patterns: [/\bsqlfluff\s+(?:lint|fix)\b/] },
  { toolId: 'trivy', patterns: [/\btrivy\b/, /aquasecurity\/trivy-action/] },
  { toolId: 'opengrep', patterns: [/\bopengrep\b/, /\bsemgrep\b/, /returntocorp\/semgrep/] },
]

/**
 * CI 설정들에서 이미 돌고 있는 툴을 찾는다.
 *
 * 주석 줄은 무시한다 — 주석 처리해 **끈** 스텝을 근거로 스킵하면,
 * 사용자가 CI 에서 껐기 때문에 리뷰어에게 기대하는 그 검사를 잃는다.
 */
export function detectCiTools(files: readonly CiFile[]): CiToolMatch[] {
  const out: CiToolMatch[] = []
  const seen = new Set<string>()

  for (const f of files) {
    const active = stripYamlComments(f.content)
    for (const { toolId, patterns } of CI_PATTERNS) {
      if (seen.has(toolId)) continue
      for (const re of patterns) {
        const m = re.exec(active)
        if (m === null) continue
        seen.add(toolId)
        out.push({ toolId, path: f.path, evidence: evidenceLine(active, m.index) })
        break
      }
    }
  }
  return out
}

/** YAML 주석(`#` 이후)을 지운다. 문자열 안의 `#` 은 드물어 그대로 둔다 */
export function stripYamlComments(yaml: string): string {
  return yaml
    .split('\n')
    .map((line) => {
      // 줄 전체가 주석
      if (/^\s*#/.test(line)) return ''
      // 인라인 주석 — 앞에 공백이 있는 `#` 부터 제거
      return line.replace(/\s+#.*$/, '')
    })
    .join('\n')
}

/** 매칭 위치가 속한 줄을 다듬어 돌려준다 */
function evidenceLine(text: string, index: number): string {
  const start = text.lastIndexOf('\n', index) + 1
  const endRaw = text.indexOf('\n', index)
  const end = endRaw === -1 ? text.length : endRaw
  return text.slice(start, end).trim().slice(0, 160)
}
