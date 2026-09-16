import { describe, expect, it } from 'vitest'
import { COMMANDS } from './execute.js'
import { PARSERS } from './parse.js'
import { MANIFESTS } from './provision.js'
import { matchesTool, TOOLS, toolById } from './registry.js'

/**
 * 레지스트리 · 실행 · 파싱 · 프로비저닝은 **네 개의 표**다. 어긋나면 런타임에서만
 * 드러난다: 계획 단계는 툴을 고르고, 실행 단계가 "실행 방법이 정의되지 않았다"
 * 로 죽는다. 실제로 16종 중 8종이 그 상태였다.
 */
describe('표들이 어긋나지 않는다', () => {
  it('레지스트리의 모든 툴에 실행 명령이 있다', () => {
    const missing = TOOLS.filter((t) => COMMANDS[t.id] === undefined).map((t) => t.id)
    expect(missing).toEqual([])
  })

  it('레지스트리의 모든 툴에 파서가 있다', () => {
    const missing = TOOLS.filter((t) => PARSERS[t.id] === undefined).map((t) => t.id)
    expect(missing).toEqual([])
  })

  it('실행 명령이 있는데 레지스트리에 없는 툴이 없다', () => {
    const ids = new Set(TOOLS.map((t) => t.id))
    expect(Object.keys(COMMANDS).filter((id) => !ids.has(id))).toEqual([])
  })

  it('레지스트리 툴은 설치 경로가 있다 — 매니페스트이거나 사용자가 직접 깐 것', () => {
    // 매니페스트가 없어도 되지만(rubocop 은 gem 이다), 그때는 `planProvision`
    // 이 "직접 설치해야 한다"고 말해 줄 수 있어야 한다. 여기서는 목록을
    // 기록만 해 둔다 — 늘어나면 눈에 띈다.
    const manifestIds = new Set(MANIFESTS.map((m) => m.id))
    const noManifest = TOOLS.filter((t) => !manifestIds.has(t.id)).map((t) => t.id)
    expect(noManifest).toEqual(['rubocop', 'opengrep'])
  })

  it('툴 id 가 중복되지 않는다', () => {
    expect(new Set(TOOLS.map((t) => t.id)).size).toBe(TOOLS.length)
  })
})

describe('대상 파일 매칭', () => {
  it('actionlint 는 워크플로 디렉터리만 본다', () => {
    const t = toolById('actionlint')
    if (t === undefined) throw new Error('없다')
    expect(matchesTool('.github/workflows/ci.yml', t)).toBe(true)
    expect(matchesTool('.github/workflows/deploy.yaml', t)).toBe(true)
    // 여기가 핵심이다. 아무 yml 이나 넘기면 actionlint 가 에러로 끝나고,
    // 그 에러 때문에 진짜 워크플로 진단까지 같이 사라진다.
    expect(matchesTool('docker-compose.yml', t)).toBe(false)
    expect(matchesTool('.github/dependabot.yml', t)).toBe(false)
    expect(matchesTool('config/workflows/a.yml', t)).toBe(false)
  })

  it('yamllint 는 아무 yml 이나 본다 — actionlint 와 다르다', () => {
    const t = toolById('yamllint')
    if (t === undefined) throw new Error('없다')
    expect(matchesTool('docker-compose.yml', t)).toBe(true)
  })

  it('stylelint 는 CSS 계열을 본다', () => {
    const t = toolById('stylelint')
    if (t === undefined) throw new Error('없다')
    expect(matchesTool('src/a.scss', t)).toBe(true)
    expect(matchesTool('src/a.ts', t)).toBe(false)
  })

  it('stylelint 는 설정이 없으면 돌지 않는다 — 기본 룰 셋이 없는 툴이다', () => {
    expect(toolById('stylelint')?.requiredProjectFiles?.length).toBeGreaterThan(0)
  })

  it('tflint 는 terraform 파일을 본다', () => {
    const t = toolById('tflint')
    if (t === undefined) throw new Error('없다')
    expect(matchesTool('infra/main.tf', t)).toBe(true)
    expect(matchesTool('infra/vars.tfvars', t)).toBe(true)
  })
})

describe('리포 전체를 훑는 스캐너', () => {
  it('Trivy 는 경로 인자를 하나만 받는다 — 파일 목록을 넘기지 않는다', () => {
    expect(COMMANDS.trivy?.wholeRepo).toBe(true)
  })

  it('wholeRepo 툴에는 `--` 구분자를 쓰지 않는다 — 파일을 넘기지 않으므로', () => {
    for (const [id, c] of Object.entries(COMMANDS)) {
      if (c.wholeRepo !== true) continue
      expect(c.separator, id).not.toBe(true)
    }
  })
})
