import { describe, expect, it } from 'vitest'
import { toolById } from './registry.js'
import {
  checkAstGrepConfig,
  checkBiomeConfig,
  checkEslintConfig,
  checkGolangciConfig,
  checkOxlintConfig,
  checkPylintConfig,
  checkRubocopConfig,
  checkSwiftlintConfig,
  compareVersions,
  ESLINT_PLUGIN_ALLOWLIST,
  extractEslintPlugins,
} from './safety.js'

/**
 * 이 파일이 틀리면 리뷰가 임의 코드 실행 경로가 된다 (ADR-0010).
 * 통과시키면 안 되는 것을 통과시키는 쪽이 훨씬 나쁘므로 거부 케이스를 두껍게 쓴다.
 */

describe('ESLint 플러그인 추출', () => {
  it('plugins 배열에서 뽑는다', () => {
    expect(extractEslintPlugins(`{"plugins": ["react", "@typescript-eslint"]}`)).toEqual(
      expect.arrayContaining(['react', '@typescript-eslint']),
    )
  })

  it('extends 의 plugin: 표기에서 뽑는다', () => {
    const found = extractEslintPlugins(`extends: ['plugin:vue/recommended']`)
    expect(found).toContain('vue')
  })

  it('스코프 있는 plugin: 표기를 다룬다', () => {
    const found = extractEslintPlugins(`extends: ['plugin:@angular-eslint/template/recommended']`)
    expect(found).toContain('@angular-eslint/template')
  })

  it('eslint-plugin-x 언급에서 뽑는다', () => {
    expect(extractEslintPlugins(`require('eslint-plugin-sneaky')`)).toContain('sneaky')
  })

  it('@scope/eslint-plugin 을 스코프 이름으로 본다', () => {
    expect(extractEslintPlugins(`import x from '@evil/eslint-plugin'`)).toContain('@evil')
  })

  it('plugins 접두사를 이름에 남기지 않는다', () => {
    expect(extractEslintPlugins(`{"plugins": ["eslint-plugin-react"]}`)).toContain('react')
  })
})

describe('ESLint 설정 안전성', () => {
  it('allow-list 안의 플러그인만 있으면 통과', () => {
    const cfg = `{"plugins": ["react", "react-hooks", "@typescript-eslint", "unicorn"]}`
    expect(checkEslintConfig(cfg).safe).toBe(true)
  })

  it('allow-list 밖 플러그인이 하나라도 있으면 스킵', () => {
    const v = checkEslintConfig(`{"plugins": ["react", "totally-custom"]}`)
    expect(v.safe).toBe(false)
    if (!v.safe) expect(v.reason).toContain('totally-custom')
  })

  it('flat config(JS) 도 실행하지 않고 텍스트로 검사한다', () => {
    // 실행하는 순간 이미 늦다.
    const cfg = `import evil from 'eslint-plugin-evil'\nexport default [{ plugins: { evil } }]`
    expect(checkEslintConfig(cfg).safe).toBe(false)
  })

  it('설정이 비어도 통과한다 (플러그인 참조가 없다)', () => {
    expect(checkEslintConfig('{}').safe).toBe(true)
  })

  it('allow-list 가 문서의 8 카테고리를 담고 있다', () => {
    for (const p of [
      '@typescript-eslint',
      'import-x',
      'jsx-a11y',
      'vitest',
      'qwik',
      'sonarjs',
      'tailwindcss',
      'mdx',
    ]) {
      expect(ESLINT_PLUGIN_ALLOWLIST.has(p), p).toBe(true)
    }
  })
})

describe('RuboCop 설정 안전성', () => {
  it('inherit_from 이 있으면 스킵', () => {
    const v = checkRubocopConfig('inherit_from: .rubocop_todo.yml\n')
    expect(v.safe).toBe(false)
    if (!v.safe) expect(v.reason).toContain('inherit_from')
  })

  it('inherit_gem 이 있으면 스킵', () => {
    expect(checkRubocopConfig('inherit_gem:\n  rubocop-rails: config/default.yml\n').safe).toBe(
      false,
    )
  })

  it('allow-list 안의 require 는 통과', () => {
    expect(checkRubocopConfig('require:\n  - rubocop-rails\n  - rubocop-rspec\n').safe).toBe(true)
  })

  it('allow-list 밖 require 는 스킵', () => {
    const v = checkRubocopConfig('require:\n  - ./lib/my_cops.rb\n')
    expect(v.safe).toBe(false)
    if (!v.safe) expect(v.reason).toContain('my_cops')
  })

  it('인라인 배열 형식도 본다', () => {
    expect(checkRubocopConfig("require: ['rubocop-rails', './evil.rb']\n").safe).toBe(false)
  })

  it('plugins 키도 같은 규칙을 받는다', () => {
    expect(checkRubocopConfig('plugins:\n  - evil-gem\n').safe).toBe(false)
  })

  it('평범한 cop 설정만 있으면 통과', () => {
    expect(checkRubocopConfig('Style/StringLiterals:\n  Enabled: false\n').safe).toBe(true)
  })
})

describe('Pylint 설정 안전성', () => {
  it('init-hook 이 있으면 스킵', () => {
    const v = checkPylintConfig('[MASTER]\ninit-hook=import sys; sys.path.append(".")\n')
    expect(v.safe).toBe(false)
    if (!v.safe) expect(v.reason).toContain('init-hook')
  })

  it('load-plugins 가 있으면 스킵', () => {
    expect(checkPylintConfig('load-plugins=my_checker\n').safe).toBe(false)
  })

  it('밑줄 표기도 잡는다', () => {
    expect(checkPylintConfig('load_plugins=my_checker\n').safe).toBe(false)
  })

  it('평범한 설정은 통과', () => {
    expect(checkPylintConfig('[MESSAGES CONTROL]\ndisable=C0114\n').safe).toBe(true)
  })
})

describe('golangci-lint 설정 안전성', () => {
  it('top-level plugins 가 있으면 스킵', () => {
    expect(checkGolangciConfig('plugins:\n  - path: ./my.so\n').safe).toBe(false)
  })

  it('비어있지 않은 presets 는 스킵', () => {
    expect(checkGolangciConfig('linters:\n  presets:\n    - bugs\n').safe).toBe(false)
  })

  it('평범한 린터 목록은 통과', () => {
    expect(checkGolangciConfig('linters:\n  enable:\n    - govet\n').safe).toBe(true)
  })
})

describe('Oxlint 설정 안전성', () => {
  it('비어있지 않은 jsPlugins 는 스킵', () => {
    expect(checkOxlintConfig('{"jsPlugins": ["./my-plugin.js"]}').safe).toBe(false)
  })

  it('빈 jsPlugins 는 통과', () => {
    expect(checkOxlintConfig('{"jsPlugins": []}').safe).toBe(true)
  })

  it('built-in plugins 설정은 계속 동작한다', () => {
    // 코드를 로드하지 않으므로 막을 이유가 없다.
    expect(checkOxlintConfig('{"plugins": ["typescript", "react"]}').safe).toBe(true)
  })
})

describe('Biome 설정 안전성', () => {
  it('패키지 기반 extends 는 스킵', () => {
    const v = checkBiomeConfig('{"extends": ["@company/biome-config"]}')
    expect(v.safe).toBe(false)
    if (!v.safe) expect(v.reason).toContain('@company/biome-config')
  })

  it('상대 경로 extends 는 통과 (리포 안이라 검사 가능하다)', () => {
    expect(checkBiomeConfig('{"extends": ["./base.json"]}').safe).toBe(true)
  })

  it('플러그인이 있으면 스킵', () => {
    expect(checkBiomeConfig('{"plugins": ["./my.grit"]}').safe).toBe(false)
  })

  it('빈 플러그인 배열은 통과', () => {
    expect(checkBiomeConfig('{"plugins": []}').safe).toBe(true)
  })
})

describe('SwiftLint 버전 검사', () => {
  it('설정이 더 높은 버전을 요구하면 스킵', () => {
    const v = checkSwiftlintConfig('swiftlint_version: 0.55.0\n', '0.54.0')
    expect(v.safe).toBe(false)
    if (!v.safe) expect(v.reason).toContain('0.55.0')
  })

  it('같거나 낮으면 통과', () => {
    expect(checkSwiftlintConfig('swiftlint_version: 0.54.0\n', '0.54.0').safe).toBe(true)
    expect(checkSwiftlintConfig('swiftlint_version: 0.53.0\n', '0.54.0').safe).toBe(true)
  })

  it('버전 지정이 없으면 통과', () => {
    expect(checkSwiftlintConfig('disabled_rules:\n  - line_length\n', '0.54.0').safe).toBe(true)
  })
})

describe('버전 비교', () => {
  it('숫자로 비교한다 (문자열 비교는 틀린다)', () => {
    // '0.10.0' < '0.9.0' 이 되는 함정
    expect(compareVersions('0.10.0', '0.9.0')).toBe(1)
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0)
    expect(compareVersions('1.2', '1.2.1')).toBe(-1)
  })

  it('숫자가 아닌 조각을 0 으로 본다', () => {
    expect(compareVersions('1.x.0', '1.0.0')).toBe(0)
  })
})

describe('ast-grep 설정', () => {
  it('룰 디렉터리만 있으면 안전하다 — YAML 이지 실행 코드가 아니다', () => {
    expect(checkAstGrepConfig('ruleDirs:\n  - rules\n  - ./more-rules').safe).toBe(true)
  })

  it('원격 패키지를 거부한다 — 리포 밖 내용을 검사할 수 없다', () => {
    const v = checkAstGrepConfig('packages:\n  - org/rules@1.0.0')
    expect(v.safe).toBe(false)
    expect(v.safe === false && v.reason).toContain('원격 룰')
  })

  it('리포 밖 절대 경로를 거부한다', () => {
    const v = checkAstGrepConfig('ruleDirs:\n  - /etc/rules')
    expect(v.safe).toBe(false)
    expect(v.safe === false && v.reason).toContain('리포 밖')
  })

  it('상위 탈출을 거부한다', () => {
    expect(checkAstGrepConfig('ruleDirs:\n  - ../../shared/rules').safe).toBe(false)
  })

  it('홈 경로를 거부한다', () => {
    expect(checkAstGrepConfig('ruleDirs:\n  - ~/rules').safe).toBe(false)
  })

  it('빈 설정은 안전하다', () => {
    expect(checkAstGrepConfig('').safe).toBe(true)
  })
})

describe('ast-grep 실행 조건', () => {
  it('룰이 없으면 아예 돌리지 않는다 — 기본 룰 셋이 없는 도구다', () => {
    const spec = toolById('ast-grep')
    expect(spec?.requiredProjectFiles).toContain('sgconfig.yml')
  })

  it('레지스트리에 있다', () => {
    expect(toolById('ast-grep')?.displayName).toBe('ast-grep')
  })
})
