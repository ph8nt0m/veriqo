import { describe, expect, it } from 'vitest'
import { detectCiTools, isCiConfigPath, stripYamlComments } from './ci.js'
import { matchesTool, TOOLS, targetsFor, toolById } from './registry.js'
import { formatSkip, type PlanInput, planTool, planTools } from './skip.js'

const eslint = toolById('eslint')
if (eslint === undefined) throw new Error('eslint 스펙이 있어야 한다')

const base = (over: Partial<PlanInput> = {}): PlanInput => ({
  changedPaths: ['src/a.ts'],
  repoFiles: new Set<string>(),
  readConfig: () => undefined,
  profile: 'chill',
  ...over,
})

describe('CI 설정 경로 판정', () => {
  it('4개 플랫폼의 설정을 알아본다', () => {
    for (const p of [
      '.github/workflows/ci.yml',
      '.github/workflows/lint.yaml',
      '.gitlab-ci.yml',
      '.circleci/config.yml',
      'azure-pipelines.yml',
    ]) {
      expect(isCiConfigPath(p), p).toBe(true)
    }
  })

  it('워크플로 디렉터리의 비 YAML 은 아니다', () => {
    expect(isCiConfigPath('.github/workflows/README.md')).toBe(false)
    expect(isCiConfigPath('.github/dependabot.yml')).toBe(false)
  })

  it('그냥 YAML 은 아니다', () => {
    expect(isCiConfigPath('config/app.yml')).toBe(false)
  })
})

describe('CI 툴 감지', () => {
  it('run 명령에서 툴을 찾는다', () => {
    const found = detectCiTools([
      {
        path: '.github/workflows/ci.yml',
        content: 'jobs:\n  lint:\n    steps:\n      - run: npx eslint .\n',
      },
    ])
    expect(found.map((f) => f.toolId)).toContain('eslint')
    expect(found[0]?.evidence).toContain('eslint')
  })

  it('action 사용도 찾는다', () => {
    const found = detectCiTools([
      { path: '.github/workflows/go.yml', content: '- uses: golangci/golangci-lint-action@v6\n' },
    ])
    expect(found.map((f) => f.toolId)).toContain('golangci-lint')
  })

  it('주석 처리된 스텝은 무시한다', () => {
    // 사용자가 CI 에서 껐다면 리뷰어가 그 검사를 해 주길 기대한다.
    const found = detectCiTools([
      { path: '.gitlab-ci.yml', content: 'script:\n  # - ruff check .\n  - echo hi\n' },
    ])
    expect(found.map((f) => f.toolId)).not.toContain('ruff')
  })

  it('인라인 주석도 무시한다', () => {
    const found = detectCiTools([
      { path: '.gitlab-ci.yml', content: '- echo hi  # pylint 은 나중에\n' },
    ])
    expect(found.map((f) => f.toolId)).not.toContain('pylint')
  })

  it('npm run lint 같은 간접 호출은 잡지 않는다', () => {
    // 그 스크립트가 무엇을 하는지 CI 파일만 보고 알 수 없다. 추측해서 스킵하면
    // 리뷰가 조용히 비어진다.
    const found = detectCiTools([
      { path: '.github/workflows/ci.yml', content: '- run: npm run lint\n' },
    ])
    expect(found).toEqual([])
  })

  it('eslint-plugin 언급을 eslint 실행으로 오인하지 않는다', () => {
    const found = detectCiTools([
      { path: '.github/workflows/ci.yml', content: '- run: npm i eslint-plugin-react\n' },
    ])
    expect(found.map((f) => f.toolId)).not.toContain('eslint')
  })

  it('여러 파일에서 모으고 중복을 접는다', () => {
    const found = detectCiTools([
      { path: 'a.yml', content: '- run: ruff check .\n' },
      { path: 'b.yml', content: '- run: ruff format .\n' },
    ])
    expect(found.filter((f) => f.toolId === 'ruff')).toHaveLength(1)
  })

  it('semgrep 을 opengrep 으로 본다 (같은 룰을 돌린다)', () => {
    const found = detectCiTools([{ path: 'a.yml', content: '- run: semgrep --config auto\n' }])
    expect(found.map((f) => f.toolId)).toContain('opengrep')
  })
})

describe('YAML 주석 제거', () => {
  it('줄 전체 주석을 지운다', () => {
    expect(stripYamlComments('# hi\nfoo: 1\n')).toBe('\nfoo: 1\n')
  })

  it('인라인 주석을 지운다', () => {
    expect(stripYamlComments('foo: 1  # hi')).toBe('foo: 1')
  })

  it('값 안의 # 은 건드리지 않는다 (공백이 없으면 주석이 아니다)', () => {
    expect(stripYamlComments('color: "#fff"')).toBe('color: "#fff"')
  })
})

describe('파일 매칭', () => {
  it('확장자로 매칭한다', () => {
    expect(matchesTool('src/a.ts', eslint)).toBe(true)
    expect(matchesTool('src/a.py', eslint)).toBe(false)
  })

  it('Dockerfile 은 확장자가 없어도 hadolint 대상이다', () => {
    const hadolint = toolById('hadolint')
    if (hadolint === undefined) throw new Error('hadolint 스펙이 있어야 한다')
    expect(matchesTool('Dockerfile', hadolint)).toBe(true)
    expect(matchesTool('web.Dockerfile', hadolint)).toBe(true)
    expect(matchesTool('Dockerfile.dev', hadolint)).toBe(true)
    expect(matchesTool('src/a.ts', hadolint)).toBe(false)
  })

  it('대상 파일만 골라낸다', () => {
    expect(targetsFor(['a.ts', 'b.py', 'c.tsx'], eslint)).toEqual(['a.ts', 'c.tsx'])
  })
})

describe('실행 판정', () => {
  it('대상 파일이 있으면 돌린다', () => {
    const plan = planTool(eslint, base())
    expect(plan.run).toBe(true)
  })

  it('이 툴이 보는 확장자가 없으면 스킵한다', () => {
    // 가장 싸고 가장 많이 걸러내는 검사다.
    const plan = planTool(eslint, base({ changedPaths: ['README.md'] }))
    expect(plan.run).toBe(false)
    if (!plan.run) expect(plan.reason.kind).toBe('no-matching-files')
  })

  it('필요한 프로젝트 파일이 없으면 스킵한다', () => {
    const go = toolById('golangci-lint')
    if (go === undefined) throw new Error('golangci-lint 스펙이 있어야 한다')
    const plan = planTool(go, base({ changedPaths: ['main.go'] }))
    expect(plan.run).toBe(false)
    if (!plan.run) expect(plan.reason.kind).toBe('missing-project-file')
  })

  it('go.mod 가 있으면 돌린다', () => {
    const go = toolById('golangci-lint')
    if (go === undefined) throw new Error('golangci-lint 스펙이 있어야 한다')
    const plan = planTool(go, base({ changedPaths: ['main.go'], repoFiles: new Set(['go.mod']) }))
    expect(plan.run).toBe(true)
  })

  it('CI 에서 이미 돌면 스킵한다', () => {
    const plan = planTool(
      eslint,
      base({
        ciTools: [
          { toolId: 'eslint', path: '.github/workflows/ci.yml', evidence: '- run: eslint .' },
        ],
      }),
    )
    expect(plan.run).toBe(false)
    if (!plan.run) expect(plan.reason.kind).toBe('already-in-ci')
  })

  it('설정에서 끄면 스킵한다', () => {
    const plan = planTool(eslint, base({ disabled: new Map([['eslint', '사용자가 껐다']]) }))
    expect(plan.run).toBe(false)
    if (!plan.run) expect(plan.reason.kind).toBe('disabled')
  })

  it('러너가 없으면 스킵한다', () => {
    const plan = planTool(eslint, base({ availableRunners: new Set(['biome']) }))
    expect(plan.run).toBe(false)
    if (!plan.run) expect(plan.reason.kind).toBe('runner-missing')
  })

  it('설정이 있으면 그대로 쓴다 (profile 인자를 얹지 않는다)', () => {
    const ruff = toolById('ruff')
    if (ruff === undefined) throw new Error('ruff 스펙이 있어야 한다')
    const plan = planTool(
      ruff,
      base({ changedPaths: ['a.py'], repoFiles: new Set(['ruff.toml']), readConfig: () => '' }),
    )
    expect(plan.run).toBe(true)
    if (plan.run) {
      expect(plan.configPath).toBe('ruff.toml')
      expect(plan.args).toEqual([])
    }
  })

  it('설정이 없으면 profile 기반 인자를 쓴다', () => {
    const ruff = toolById('ruff')
    if (ruff === undefined) throw new Error('ruff 스펙이 있어야 한다')
    const chill = planTool(ruff, base({ changedPaths: ['a.py'], profile: 'chill' }))
    const assertive = planTool(ruff, base({ changedPaths: ['a.py'], profile: 'assertive' }))
    expect(chill.run && chill.args.length).toBeGreaterThan(0)
    expect(assertive.run && assertive.args.length).toBeGreaterThan(0)
    if (chill.run && assertive.run) expect(chill.args).not.toEqual(assertive.args)
  })

  it('안전하지 않은 설정이면 스킵한다', () => {
    const plan = planTool(
      eslint,
      base({
        repoFiles: new Set(['.eslintrc.json']),
        readConfig: () => '{"plugins": ["evil-custom"]}',
      }),
    )
    expect(plan.run).toBe(false)
    if (!plan.run) {
      expect(plan.reason.kind).toBe('unsafe-config')
      expect(formatSkip(plan)).toContain('evil-custom')
    }
  })

  it('설정을 못 읽으면 fail-closed 로 스킵한다', () => {
    // 검사할 수 없으면 안전하다고 보지 않는다.
    const plan = planTool(
      eslint,
      base({ repoFiles: new Set(['.eslintrc.json']), readConfig: () => undefined }),
    )
    expect(plan.run).toBe(false)
    if (!plan.run) expect(plan.reason.kind).toBe('config-unreadable')
  })

  it('스킵 사유를 사람이 읽을 수 있게 낸다', () => {
    const plans = planTools(TOOLS, base({ changedPaths: ['README.md'] }))
    for (const p of plans) {
      if (!p.run) expect(formatSkip(p).length).toBeGreaterThan(5)
    }
  })

  it('TypeScript 변경 하나로 여러 JS 툴이 후보가 된다', () => {
    const plans = planTools(TOOLS, base({ changedPaths: ['src/a.ts'] }))
    const running = plans.filter((p) => p.run).map((p) => p.tool.id)
    expect(running).toContain('eslint')
    expect(running).toContain('biome')
    expect(running).toContain('oxlint')
    // Python·Ruby 툴은 후보가 아니다
    expect(running).not.toContain('ruff')
    expect(running).not.toContain('rubocop')
  })
})

describe('레지스트리 건전성', () => {
  it('id 가 중복되지 않는다', () => {
    expect(new Set(TOOLS.map((t) => t.id)).size).toBe(TOOLS.length)
  })

  it('1차 15종이 있다', () => {
    expect(TOOLS.length).toBeGreaterThanOrEqual(15)
  })

  it('모든 툴이 확장자와 표시 이름을 가진다', () => {
    for (const t of TOOLS) {
      expect(t.extensions.length, t.id).toBeGreaterThan(0)
      expect(t.displayName.length, t.id).toBeGreaterThan(0)
    }
  })

  it('확장자가 점으로 시작한다', () => {
    for (const t of TOOLS) {
      for (const e of t.extensions) expect(e.startsWith('.'), `${t.id} ${e}`).toBe(true)
    }
  })

  it('문서화된 안전 정책이 있는 툴은 검사기를 가진다', () => {
    // 정책이 있는데 검사기가 없으면 그 툴이 공급망 구멍이 된다.
    for (const id of ['eslint', 'rubocop', 'pylint', 'golangci-lint', 'oxlint', 'biome']) {
      expect(toolById(id)?.checkConfig, id).toBeDefined()
    }
  })
})
