/**
 * 툴 설정의 공급망 안전성 검사 (ADR-0010 · research/04 §tools③).
 *
 * 원칙 하나: **리포가 통제하는 실행 가능 코드를 절대 로드하지 않는다.**
 * 그런 설정이 보이면 그 툴을 **스킵한다** — 무시하고 실행하지 않는다.
 * 린터 설정 하나가 임의 코드 실행 경로이므로, 리뷰 세션의 읽기 전용 락
 * (ADR-0010 §2)을 걸어 둬도 린터 경로가 열려 있으면 의미가 없다.
 *
 * 판정은 **fail-closed** 다: 설정을 파싱할 수 없으면 안전하다고 보지 않고 스킵한다.
 */

export type SafetyVerdict =
  | { safe: true }
  | {
      safe: false
      /** 무엇 때문에 스킵하는지. 사용자에게 그대로 보여준다 */
      reason: string
    }

const ok: SafetyVerdict = { safe: true }
const deny = (reason: string): SafetyVerdict => ({ safe: false, reason })

/**
 * ESLint 플러그인 allow-list (research/04 §tools③, 8 카테고리 전수).
 *
 * 설정이 참조하는 플러그인이 **하나라도** 이 목록 밖이면 ESLint 를 스킵한다.
 * npm 설치 **전에** 설정을 스캔해야 한다 — 설치 자체가 postinstall 스크립트로
 * 임의 코드를 실행할 수 있다.
 */
export const ESLINT_PLUGIN_ALLOWLIST: ReadonlySet<string> = new Set([
  // 타입·스타일
  '@typescript-eslint',
  '@stylistic',
  // 임포트
  'import',
  'import-x',
  'simple-import-sort',
  'unused-imports',
  'n',
  'node',
  // React 계열
  'react',
  'react-hooks',
  'react-native',
  'react-refresh',
  'jsx-a11y',
  'next',
  // 테스트
  'jest',
  'jest-dom',
  'vitest',
  'testing-library',
  'cypress',
  'playwright',
  'mocha',
  // 프레임워크
  'vue',
  'nuxt',
  'angular',
  '@angular-eslint',
  '@angular-eslint/template',
  '@nx',
  'svelte',
  'astro',
  'solid',
  'qwik',
  'turbo',
  'hydrogen',
  'storybook',
  // 품질
  'sonarjs',
  'security',
  'unicorn',
  'promise',
  'regexp',
  'compat',
  'jsdoc',
  'deprecation',
  'lodash',
  'boundaries',
  'perfectionist',
  'eslint-comments',
  'e18e',
  // 포매팅
  'prettier',
  'tailwindcss',
  // 문서
  'mdx',
])

/** RuboCop 허용 확장 15개 (research/04 §tools③) */
export const RUBOCOP_ALLOWLIST: ReadonlySet<string> = new Set([
  'rubocop',
  'rubocop-performance',
  'rubocop-rails',
  'rubocop-rspec',
  'rubocop-minitest',
  'rubocop-rake',
  'rubocop-sequel',
  'rubocop-capybara',
  'rubocop-factory_bot',
  'rubocop-i18n',
  'rubocop-packaging',
  'rubocop-sorbet',
  'rubocop-thread_safety',
  'rubocop-graphql',
  'standard',
])

/**
 * ESLint 설정에서 참조된 플러그인 이름을 뽑는다.
 *
 * 세 경로를 본다: `plugins` 배열 · `extends: "plugin:<name>/..."` ·
 * `eslint-plugin-<name>` 문자열 언급. 설정이 JS 인 경우(`eslint.config.js`)
 * 실행하지 않고 **텍스트로** 스캔한다 — 실행하는 순간 이미 늦다.
 */
export function extractEslintPlugins(source: string): string[] {
  const found = new Set<string>()

  // `plugins: ['a']` · `"plugins": ["a"]` — JSON 은 키가 인용부호로 감싸인다.
  for (const m of source.matchAll(/["']?plugins["']?\s*:\s*\[([^\]]*)\]/g)) {
    for (const q of (m[1] ?? '').matchAll(/['"`]([^'"`]+)['"`]/g)) {
      if (q[1] !== undefined) found.add(normalizeEslintPlugin(q[1]))
    }
  }
  // `extends: 'plugin:react/recommended'`
  for (const m of source.matchAll(/plugin:([^/'"`\s]+(?:\/[^/'"`\s]+)?)\//g)) {
    if (m[1] !== undefined) found.add(normalizeEslintPlugin(m[1]))
  }
  // `eslint-plugin-foo` · `@scope/eslint-plugin`
  for (const m of source.matchAll(/(@[\w.-]+\/)?eslint-plugin(-[\w.-]+)?/g)) {
    const scope = m[1]
    const suffix = m[2]
    if (scope !== undefined) {
      // `@scope/eslint-plugin` → `@scope` / `@scope/eslint-plugin-x` → `@scope/x`
      const base = scope.slice(0, -1)
      found.add(suffix === undefined ? base : `${base}/${suffix.slice(1)}`)
    } else if (suffix !== undefined) {
      found.add(suffix.slice(1))
    }
  }
  return [...found]
}

/** `plugin:@angular-eslint/template` 처럼 스코프 뒤 경로까지 이름인 경우가 있다 */
function normalizeEslintPlugin(raw: string): string {
  const name = raw.trim()
  // `eslint-plugin-` 접두사는 이름이 아니다
  if (name.startsWith('@')) {
    const parts = name.split('/')
    if (parts[1] === 'eslint-plugin') return parts[0] ?? name
    return parts.slice(0, 2).join('/')
  }
  return name.replace(/^eslint-plugin-/, '')
}

export function checkEslintConfig(source: string): SafetyVerdict {
  const plugins = extractEslintPlugins(source)
  const disallowed = plugins.filter((p) => !ESLINT_PLUGIN_ALLOWLIST.has(p))
  if (disallowed.length > 0) {
    return deny(
      `allow-list 밖 ESLint 플러그인이 참조되었다: ${disallowed.join(', ')}. ` +
        '설정이 임의 코드를 로드할 수 있으므로 ESLint 를 건너뛴다',
    )
  }
  return ok
}

/**
 * ast-grep 설정 (`sgconfig.yml`).
 *
 * **룰 디렉터리는 YAML 이고 실행 코드가 아니다** — 그래서 ESLint 처럼 위험하지
 * 않다. 다만 두 가지는 거부한다:
 * - `packages:` — 원격 룰 패키지를 끌어온다. 리포 밖 내용을 검사할 수 없다
 * - 리포 밖을 가리키는 `ruleDirs` — 우리가 읽지 않은 룰이 돈다
 */
export function checkAstGrepConfig(source: string): SafetyVerdict {
  if (/^\s*packages\s*:/m.test(source)) {
    return deny('ast-grep 설정에 `packages` 가 있다 — 원격 룰을 검사할 수 없어 건너뛴다')
  }
  const dirs = [...source.matchAll(/^\s*-\s*(.+)$/gm)]
    .map((m) => (m[1] ?? '').trim().replace(/^["']|["']$/g, ''))
    .filter((d) => d !== '')
  const outside = dirs.filter((d) => d.startsWith('/') || d.startsWith('~') || d.includes('..'))
  if (outside.length > 0) {
    return deny(`ast-grep 룰 디렉터리가 리포 밖을 가리킨다: ${outside.join(', ')} — 건너뛴다`)
  }
  return ok
}

export function checkRubocopConfig(source: string): SafetyVerdict {
  // 다른 파일·gem 을 상속하면 그 내용이 리포 밖에서 온다 — 검사할 수 없다.
  if (/^\s*inherit_from\s*:/m.test(source)) {
    return deny('RuboCop 설정에 `inherit_from` 이 있다 — 상속된 설정을 검사할 수 없어 건너뛴다')
  }
  if (/^\s*inherit_gem\s*:/m.test(source)) {
    return deny('RuboCop 설정에 `inherit_gem` 이 있다 — gem 의 설정을 검사할 수 없어 건너뛴다')
  }
  // `require` / `plugins` 는 Ruby 코드를 로드한다. allow-list 밖이면 스킵.
  const referenced = new Set<string>()
  const clean = (raw: string): string =>
    raw
      .trim()
      .replace(/^-\s*/, '') // YAML 리스트 표식
      .replace(/^['"]|['"]$/g, '')
      .trim()

  // 인라인 형식: `require: rubocop-rails` · `require: ['a', 'b']`
  // `\s*` 를 쓰면 개행을 넘어 다음 줄의 리스트 항목까지 빨아들인다 — [ \t]* 로 묶는다.
  for (const m of source.matchAll(/^[ \t]*(?:require|plugins)[ \t]*:[ \t]*(\S.*)$/gm)) {
    for (const item of (m[1] ?? '').replace(/^\[|\]$/g, '').split(',')) {
      const v = clean(item)
      if (v !== '') referenced.add(v)
    }
  }
  // 블록 형식: `require:\n  - rubocop-rails`
  for (const m of source.matchAll(
    /^[ \t]*(?:require|plugins)[ \t]*:[ \t]*\n((?:[ \t]*-[ \t]*\S.*\n?)+)/gm,
  )) {
    for (const line of (m[1] ?? '').split('\n')) {
      const v = clean(line)
      if (v !== '') referenced.add(v)
    }
  }
  const disallowed = [...referenced].filter((r) => !RUBOCOP_ALLOWLIST.has(r))
  if (disallowed.length > 0) {
    return deny(
      `allow-list 밖 RuboCop 확장이 참조되었다: ${disallowed.join(', ')}. Ruby 코드를 로드하므로 건너뛴다`,
    )
  }
  return ok
}

export function checkPylintConfig(source: string): SafetyVerdict {
  // 문서 표현대로: "분석 전에 리포 통제 코드를 로드할 수 있으므로"
  for (const key of ['init-hook', 'load-plugins', 'load_plugins']) {
    if (new RegExp(`^\\s*${key.replace('-', '[-_]')}\\s*=`, 'm').test(source)) {
      return deny(`Pylint 설정에 \`${key}\` 가 있다 — 분석 전에 리포 코드를 로드하므로 건너뛴다`)
    }
  }
  return ok
}

export function checkGolangciConfig(source: string): SafetyVerdict {
  // 플러그인 금지. top-level `plugins` 가 있으면 스킵.
  if (/^plugins\s*:/m.test(source)) {
    return deny('golangci-lint 설정에 top-level `plugins` 가 있다 — 플러그인을 로드하지 않는다')
  }
  // 비어있지 않은 preset 번들은 어떤 린터가 켜지는지 예측할 수 없다.
  const presetBlock = /^[ \t]*presets[ \t]*:[ \t]*\n[ \t]*-[ \t]*\S/m.test(source)
  const presetInline = /^[ \t]*presets[ \t]*:[ \t]*\[[^\]]*\S[^\]]*\]/m.test(source)
  if (presetBlock || presetInline) {
    return deny(
      'golangci-lint 설정에 비어있지 않은 `presets` 가 있다 — 활성 린터를 확정할 수 없어 건너뛴다',
    )
  }
  return ok
}

export function checkOxlintConfig(source: string): SafetyVerdict {
  // 비어있지 않은 `jsPlugins` (top-level 또는 overrides 내부)면 스킵.
  // built-in `plugins` 설정은 계속 동작한다 — 코드를 로드하지 않는다.
  const m = /"jsPlugins"\s*:\s*\[([^\]]*)\]/.exec(source)
  if (m !== null && /\S/.test(m[1] ?? '')) {
    return deny('Oxlint 설정에 비어있지 않은 `jsPlugins` 가 있다 — JS 플러그인을 로드하지 않는다')
  }
  return ok
}

export function checkBiomeConfig(source: string): SafetyVerdict {
  // `node_modules` 로 해석되는 패키지 기반 `extends` 는 로드하지 않는다.
  const ext = /"extends"\s*:\s*\[([^\]]*)\]/.exec(source)
  if (ext !== null) {
    for (const q of (ext[1] ?? '').matchAll(/"([^"]+)"/g)) {
      const v = q[1] ?? ''
      // 상대 경로는 리포 안이라 검사 가능하다. 그 외는 패키지 해석이다.
      if (!v.startsWith('./') && !v.startsWith('../') && v !== '') {
        return deny(
          `Biome 설정이 패키지 \`${v}\` 를 extends 한다 — 패키지 기반 설정을 로드하지 않는다`,
        )
      }
    }
  }
  // `[^\]]*\S` 로 쓰면 `\S` 가 닫는 대괄호 자체를 먹어서 빈 배열도 걸린다.
  // 내용을 따로 잡아서 검사한다.
  const plugins = /"plugins"\s*:\s*\[([^\]]*)\]/.exec(source)
  if (plugins !== null && /\S/.test(plugins[1] ?? '')) {
    return deny('Biome 설정에 플러그인이 있다 — JS 기반 플러그인을 로드하지 않는다')
  }
  return ok
}

/**
 * SwiftLint: 설정이 요구하는 버전이 우리가 가진 것보다 높으면 스킵.
 * 낮은 버전으로 돌리면 룰 해석이 달라져 엉뚱한 진단이 나온다.
 */
export function checkSwiftlintConfig(source: string, ourVersion: string): SafetyVerdict {
  const m = /^\s*swiftlint_version\s*:\s*['"]?([\d.]+)['"]?/m.exec(source)
  if (m?.[1] === undefined) return ok
  if (compareVersions(m[1], ourVersion) > 0) {
    return deny(`SwiftLint 설정이 ${m[1]} 을 요구하는데 우리는 ${ourVersion} 이다 — 건너뛴다`)
  }
  return ok
}

/** `1.2.10` vs `1.2.9` 를 숫자로 비교한다. 문자열 비교는 틀린다 */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => Number.parseInt(n, 10) || 0)
  const pb = b.split('.').map((n) => Number.parseInt(n, 10) || 0)
  const len = Math.max(pa.length, pb.length)
  for (let i = 0; i < len; i += 1) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d !== 0) return d > 0 ? 1 : -1
  }
  return 0
}
