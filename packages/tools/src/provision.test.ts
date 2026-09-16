import { describe, expect, it } from 'vitest'
import {
  binaryUrl,
  consentText,
  MANIFESTS,
  manifestFor,
  planProvision,
  runCommandFor,
} from './provision.js'

describe('매니페스트', () => {
  it('버전을 전부 고정한다 — latest 면 어제 통과한 코드가 오늘 실패한다', () => {
    for (const m of MANIFESTS) {
      expect(m.version, m.id).not.toBe('latest')
      expect(m.version, m.id).not.toBe('')
    }
  })

  it('무엇을 하는 툴인지 적는다 — 설치 전에 사용자가 봐야 한다', () => {
    for (const m of MANIFESTS) expect(m.what, m.id).toBeTruthy()
  })

  it('러너마다 필요한 필드를 갖는다', () => {
    for (const m of MANIFESTS) {
      if (m.runner === 'npx' || m.runner === 'uvx') expect(m.pkg, m.id).toBeTruthy()
      if (m.runner === 'go') expect(m.module, m.id).toBeTruthy()
      if (m.runner === 'binary') expect(m.urlTemplate, m.id).toBeTruthy()
    }
  })

  it('id 가 중복되지 않는다', () => {
    expect(new Set(MANIFESTS.map((m) => m.id)).size).toBe(MANIFESTS.length)
  })
})

describe('프로비저닝 계획', () => {
  it('이미 있으면 프로젝트 버전을 쓴다고 말한다 — 그쪽이 정확하다', () => {
    const p = planProvision({ installed: ['eslint'], wanted: ['eslint'] })
    expect(p[0]?.installed).toBe(true)
    expect(p[0]?.note).toContain('프로젝트 버전')
  })

  it('없고 매니페스트가 있으면 가져올 수 있다고 한다', () => {
    const p = planProvision({ installed: [], wanted: ['ruff'] })
    expect(p[0]?.provisionable).toBe(true)
    expect(p[0]?.ephemeral).toBe(true)
  })

  it('매니페스트가 없으면 직접 설치하라고 한다 — 조용히 넘기지 않는다', () => {
    const p = planProvision({ installed: [], wanted: ['detekt'] })
    expect(p[0]?.provisionable).toBe(false)
    expect(p[0]?.note).toContain('직접 설치')
  })

  it('설치 없이 되는 것과 받아야 하는 것을 구분한다', () => {
    const p = planProvision({ installed: [], wanted: ['ruff', 'shellcheck'] })
    expect(p[0]?.ephemeral).toBe(true)
    expect(p[1]?.ephemeral).toBe(false)
  })
})

describe('동의 문구', () => {
  it('무엇이 어디에 생기는지 말한다', () => {
    const m = manifestFor('shellcheck')
    if (m === undefined) throw new Error('매니페스트가 없다')
    const t = consentText([m], '~/.local/share/veriqo/tools')
    expect(t).toContain('~/.local/share/veriqo/tools')
    expect(t).toContain('ShellCheck')
    expect(t).toContain('셸 스크립트 린터')
  })

  it('받는 것과 실행만 하는 것을 나눠 말한다', () => {
    const binary = manifestFor('shellcheck')
    const eph = manifestFor('ruff')
    if (binary === undefined || eph === undefined) throw new Error('매니페스트가 없다')
    const t = consentText([binary, eph], '/cache')
    expect(t).toContain('내려받는다')
    expect(t).toContain('실행 시점에')
  })

  it('버전 고정 이유를 말한다', () => {
    const m = manifestFor('ruff')
    if (m === undefined) throw new Error('매니페스트가 없다')
    expect(consentText([m], '/cache')).toContain('latest')
  })
})

describe('바이너리 URL', () => {
  it('플랫폼 이름을 툴마다 맞춘다', () => {
    const m = manifestFor('hadolint')
    if (m === undefined) throw new Error('매니페스트가 없다')
    // hadolint 는 `Darwin`·`x86_64` 를 쓴다.
    expect(binaryUrl(m, { os: 'darwin', arch: 'x64' })).toContain('hadolint-Darwin-x86_64')
  })

  it('shellcheck 는 다른 이름을 쓴다', () => {
    const m = manifestFor('shellcheck')
    if (m === undefined) throw new Error('매니페스트가 없다')
    expect(binaryUrl(m, { os: 'darwin', arch: 'arm64' })).toContain('darwin.aarch64')
  })

  it('버전을 치환한다', () => {
    const m = manifestFor('shellcheck')
    if (m === undefined) throw new Error('매니페스트가 없다')
    expect(binaryUrl(m, { os: 'linux', arch: 'x64' })).toContain(m.version)
  })

  it('템플릿이 없으면 만들지 않는다', () => {
    const m = manifestFor('ruff')
    if (m === undefined) throw new Error('매니페스트가 없다')
    expect(binaryUrl(m, { os: 'linux', arch: 'x64' })).toBeUndefined()
  })
})

describe('실행 명령', () => {
  it('npx 는 버전을 붙인다', () => {
    const m = manifestFor('eslint')
    if (m === undefined) throw new Error('매니페스트가 없다')
    expect(runCommandFor(m, '/cache')).toEqual({ command: 'npx', args: ['eslint@9.18.0'] })
  })

  it('uvx 는 `==` 를 쓴다', () => {
    const m = manifestFor('ruff')
    if (m === undefined) throw new Error('매니페스트가 없다')
    expect(runCommandFor(m, '/cache')?.args[0]).toContain('==')
  })

  it('go 는 run 이다', () => {
    const m = manifestFor('actionlint')
    if (m === undefined) throw new Error('매니페스트가 없다')
    expect(runCommandFor(m, '/cache')?.args[0]).toBe('run')
  })

  it('`--yes` 를 붙이지 않는다 — 동의 게이트를 우회하면 안 된다', () => {
    for (const m of MANIFESTS) {
      const c = runCommandFor(m, '/cache')
      expect(c?.args.join(' '), m.id).not.toContain('--yes')
      expect(c?.args.join(' '), m.id).not.toContain('-y')
    }
  })

  it('바이너리는 캐시 경로에서 실행한다', () => {
    const m = manifestFor('shellcheck')
    if (m === undefined) throw new Error('매니페스트가 없다')
    expect(runCommandFor(m, '/cache')?.command).toBe('/cache/shellcheck')
  })
})
