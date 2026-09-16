import { describe, expect, it } from 'vitest'
import {
  binaryUrl,
  consentText,
  MANIFESTS,
  manifestFor,
  PLATFORMS,
  planProvision,
  platformKey,
  resolveAsset,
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
      if (m.runner === 'binary') {
        expect(m.releaseBase, m.id).toBeTruthy()
        expect(m.assets, m.id).toBeTruthy()
      }
    }
  })

  it('바이너리는 **모든 지원 플랫폼**의 자산 이름을 갖는다', () => {
    // 하나라도 비면 그 플랫폼 사용자는 설치 시점에야 안다.
    for (const m of MANIFESTS) {
      if (m.runner !== 'binary') continue
      for (const key of PLATFORMS) expect(m.assets?.[key], `${m.id} ${key}`).toBeTruthy()
    }
  })

  it('자산 이름에 치환 자리표시자가 남아 있지 않다', () => {
    // 이전 구현이 템플릿이었다. 옮기다 만 흔적이 남으면 URL 에 `{version}` 이
    // 그대로 들어가 404 가 된다.
    for (const m of MANIFESTS) {
      for (const name of Object.values(m.assets ?? {})) {
        expect(name, `${m.id} ${name}`).not.toContain('{')
      }
    }
  })

  it('릴리스 URL 에 고정 버전이 들어 있다 — 태그가 곧 신뢰 경계다', () => {
    for (const m of MANIFESTS) {
      if (m.releaseBase === undefined) continue
      expect(m.releaseBase, m.id).toContain(m.version)
      expect(m.releaseBase, m.id).toMatch(/^https:\/\//)
    }
  })

  it('압축이면 형식을 적고, 자산 이름과 어긋나지 않는다', () => {
    for (const m of MANIFESTS) {
      for (const name of Object.values(m.assets ?? {})) {
        const looksArchive = /\.(tar\.gz|tar\.xz|zip)$/.test(name)
        expect(m.archive !== undefined, `${m.id} ${name}`).toBe(looksArchive)
        if (m.archive !== undefined) expect(name.endsWith(m.archive), `${m.id} ${name}`).toBe(true)
      }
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
    // detekt·RuboCop 처럼 JVM·gem 이 관리하는 툴이 여기 해당한다.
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

describe('플랫폼 키', () => {
  it('아는 조합만 만든다', () => {
    expect(platformKey('darwin', 'arm64')).toBe('darwin-arm64')
    expect(platformKey('linux', 'x64')).toBe('linux-x64')
  })

  it('모르는 조합이면 만들지 않는다 — 추측한 URL 로 404 를 받지 않는다', () => {
    expect(platformKey('win32', 'x64')).toBeUndefined()
    expect(platformKey('linux', 'riscv64')).toBeUndefined()
  })
})

describe('자산 해석', () => {
  it('플랫폼별 실제 파일명을 쓴다', () => {
    const m = manifestFor('hadolint')
    if (m === undefined) throw new Error('매니페스트가 없다')
    // v2.13 부터 `Darwin-x86_64` 가 아니라 `macos-x86_64` 다.
    expect(binaryUrl(m, { os: 'darwin', arch: 'x64' })).toContain('hadolint-macos-x86_64')
    expect(binaryUrl(m, { os: 'linux', arch: 'arm64' })).toContain('hadolint-linux-arm64')
  })

  it('os·arch 가 교차로 불규칙해도 맞춘다', () => {
    const m = manifestFor('trivy')
    if (m === undefined) throw new Error('매니페스트가 없다')
    // trivy 는 macOS 쪽만 `ARM64`, 리눅스 x64 는 `64bit` 라고 쓴다.
    expect(binaryUrl(m, { os: 'darwin', arch: 'arm64' })).toContain('macOS-ARM64')
    expect(binaryUrl(m, { os: 'linux', arch: 'x64' })).toContain('Linux-64bit')
  })

  it('압축이면 형식과 찾을 이름을 같이 준다', () => {
    const m = manifestFor('shellcheck')
    if (m === undefined) throw new Error('매니페스트가 없다')
    const a = resolveAsset(m, { os: 'darwin', arch: 'arm64' })
    expect(a?.archive).toBe('tar.gz')
    // 압축 안 경로는 적지 않는다 — 이름으로 찾는다.
    expect(a?.binaryName).toBe('shellcheck')
  })

  it('단일 실행파일이면 압축 형식이 없다', () => {
    const m = manifestFor('hadolint')
    if (m === undefined) throw new Error('매니페스트가 없다')
    expect(resolveAsset(m, { os: 'linux', arch: 'x64' })?.archive).toBeUndefined()
  })

  it('지원하지 않는 플랫폼이면 만들지 않는다', () => {
    const m = manifestFor('hadolint')
    if (m === undefined) throw new Error('매니페스트가 없다')
    expect(binaryUrl(m, { os: 'win32', arch: 'x64' })).toBeUndefined()
  })

  it('ephemeral 툴은 자산이 없다', () => {
    const m = manifestFor('ruff')
    if (m === undefined) throw new Error('매니페스트가 없다')
    expect(binaryUrl(m, { os: 'linux', arch: 'x64' })).toBeUndefined()
  })
})

describe('실행 명령', () => {
  it('npx 는 버전을 붙인다', () => {
    const m = manifestFor('eslint')
    if (m === undefined) throw new Error('매니페스트가 없다')
    expect(runCommandFor(m, '/cache')).toEqual({ command: 'npx', args: [`eslint@${m.version}`] })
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
