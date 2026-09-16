import { describe, expect, it } from 'vitest'
import {
  hasParser,
  normalizePath,
  normalizeSeverity,
  type ParseContext,
  parseBiome,
  parseEslint,
  parseGolangci,
  parseHadolint,
  parseOxlint,
  parseRuff,
  parseShellcheck,
  parseYamllint,
} from './parse.js'

/**
 * 픽스처는 **실제 툴을 돌려 받은 출력**이다 (biome·ruff·shellcheck·hadolint·
 * yamllint·oxlint). eslint·golangci-lint 는 이 머신에 없어 문서 기준이다.
 */

const ctx: ParseContext = { repoRoot: '/repo', cwd: '/repo' }

describe('경로 정규화', () => {
  it('절대 경로를 리포 상대 경로로 바꾼다', () => {
    // ruff 가 절대 경로를 낸다. 그대로 두면 변경된 줄 필터가 전부 버린다.
    expect(normalizePath('/repo/src/a.py', ctx)).toBe('src/a.py')
  })

  it('상대 경로는 cwd 기준으로 해석한다', () => {
    expect(normalizePath('a.ts', { repoRoot: '/repo', cwd: '/repo/pkg' })).toBe('pkg/a.ts')
  })

  it('리포 밖 경로는 원본을 유지한다', () => {
    expect(normalizePath('/other/x.ts', ctx)).toBe('/other/x.ts')
  })

  it('빈 경로를 다룬다', () => {
    expect(normalizePath('', ctx)).toBe('')
  })

  it('심볼릭 링크로 표기가 달라도 상대 경로를 만든다', () => {
    // macOS 의 /var 는 /private/var 의 심볼릭 링크다. ruff 는 realpath 를 내는데
    // repoRoot 가 /var/... 면 상대 경로가 ../.. 로 시작해 "리포 밖"이 되고
    // 모든 진단이 조용히 버려진다. 실측으로 확인한 버그다.
    const linked: ParseContext = {
      repoRoot: '/var/folders/xx/repo',
      cwd: '/var/folders/xx/repo',
      repoRootAliases: ['/private/var/folders/xx/repo'],
    }
    expect(normalizePath('/private/var/folders/xx/repo/src/a.py', linked)).toBe('src/a.py')
  })

  it('별칭으로도 리포 밖이면 원본을 유지한다', () => {
    const linked: ParseContext = {
      repoRoot: '/var/repo',
      cwd: '/var/repo',
      repoRootAliases: ['/private/var/repo'],
    }
    expect(normalizePath('/elsewhere/a.py', linked)).toBe('/elsewhere/a.py')
  })
})

describe('severity 정규화', () => {
  it('툴별 표현을 3값으로 좁힌다', () => {
    expect(normalizeSeverity('error')).toBe('error')
    expect(normalizeSeverity('ERROR')).toBe('error')
    expect(normalizeSeverity('warning')).toBe('warning')
    expect(normalizeSeverity('warn')).toBe('warning')
    expect(normalizeSeverity('info')).toBe('info')
    expect(normalizeSeverity('style')).toBe('info')
    expect(normalizeSeverity(undefined)).toBe('info')
  })

  it('ESLint 의 숫자 severity 를 다룬다', () => {
    expect(normalizeSeverity('2')).toBe('error')
    expect(normalizeSeverity('1')).toBe('warning')
  })
})

describe('Biome (실측 픽스처)', () => {
  const fixture = JSON.stringify({
    summary: { errors: 1, warnings: 1 },
    diagnostics: [
      {
        severity: 'warning',
        message: 'Unexpected any. Specify a different type.',
        category: 'lint/suspicious/noExplicitAny',
        location: { path: 'bad.ts', start: { line: 1, column: 22 }, end: { line: 1, column: 25 } },
        advices: [],
      },
      {
        severity: 'error',
        message: 'Using == may be unsafe if you are relying on type coercion.',
        category: 'lint/suspicious/noDoubleEquals',
        location: { path: 'bad.ts', start: { line: 3, column: 12 }, end: { line: 3, column: 14 } },
        advices: [],
      },
    ],
    command: 'lint',
  })

  it('진단을 뽑는다', () => {
    const out = parseBiome(fixture, ctx)
    expect(out).toHaveLength(2)
    expect(out[0]?.rule).toBe('biome:lint/suspicious/noExplicitAny')
    expect(out[0]?.severity).toBe('warning')
    expect(out[1]?.line).toBe(3)
    expect(out[1]?.severity).toBe('error')
  })

  it('같은 줄이면 endLine 을 넣지 않는다', () => {
    expect(parseBiome(fixture, ctx)[0]).not.toHaveProperty('endLine')
  })

  it('깨끗한 출력은 빈 배열이다', () => {
    expect(parseBiome(JSON.stringify({ summary: {}, diagnostics: [] }), ctx)).toEqual([])
  })
})

describe('Ruff (실측 픽스처)', () => {
  const fixture = JSON.stringify([
    {
      code: 'I001',
      name: 'unsorted-imports',
      message: 'Import block is un-sorted or un-formatted',
      filename: '/repo/bad.py',
      location: { row: 1, column: 1 },
      end_location: { row: 3, column: 10 },
      severity: 'error',
      fix: { applicability: 'safe', message: 'Organize imports' },
    },
  ])

  it('절대 경로를 상대 경로로 바꾼다', () => {
    expect(parseRuff(fixture, ctx)[0]?.file).toBe('bad.py')
  })

  it('code 를 룰 id 로 쓰고 fix 메시지를 권고로 쓴다', () => {
    const d = parseRuff(fixture, ctx)[0]
    expect(d?.rule).toBe('ruff:I001')
    expect(d?.suggestion).toBe('Organize imports')
  })

  it('여러 줄 범위를 유지한다', () => {
    expect(parseRuff(fixture, ctx)[0]?.endLine).toBe(3)
  })
})

describe('ShellCheck (실측 픽스처)', () => {
  const fixture = JSON.stringify([
    {
      file: 'bad.sh',
      line: 2,
      endLine: 2,
      column: 6,
      level: 'info',
      code: 2086,
      message: 'Double quote to prevent globbing and word splitting.',
    },
  ])

  it('숫자 code 에 SC 를 붙인다', () => {
    expect(parseShellcheck(fixture, ctx)[0]?.rule).toBe('shellcheck:SC2086')
  })

  it('level 을 severity 로 바꾼다', () => {
    expect(parseShellcheck(fixture, ctx)[0]?.severity).toBe('info')
  })
})

describe('Hadolint (실측 픽스처)', () => {
  const fixture = JSON.stringify([
    {
      code: 'DL3007',
      column: 1,
      file: 'Dockerfile',
      level: 'warning',
      line: 1,
      message: 'Using latest is prone to errors',
    },
  ])

  it('진단을 뽑는다', () => {
    const d = parseHadolint(fixture, ctx)[0]
    expect(d?.rule).toBe('hadolint:DL3007')
    expect(d?.file).toBe('Dockerfile')
    expect(d?.severity).toBe('warning')
  })
})

describe('YAMLlint (실측 픽스처 — 텍스트 출력)', () => {
  const fixture = [
    'bad.yaml:1:1: [warning] missing document start "---" (document-start)',
    'bad.yaml:2:1: [error] duplication of key "a" in mapping (key-duplicates)',
    '',
  ].join('\n')

  it('parsable 텍스트를 읽는다', () => {
    const out = parseYamllint(fixture, ctx)
    expect(out).toHaveLength(2)
    expect(out[0]?.rule).toBe('yamllint:document-start')
    expect(out[0]?.severity).toBe('warning')
    expect(out[1]?.line).toBe(2)
    expect(out[1]?.severity).toBe('error')
  })

  it('룰 이름이 없는 줄도 다룬다', () => {
    const out = parseYamllint('a.yaml:3:1: [error] something broke', ctx)
    expect(out[0]?.rule).toBe('yamllint')
    expect(out[0]?.message).toBe('something broke')
  })

  it('형식이 아닌 줄은 무시한다', () => {
    expect(parseYamllint('hello\n\n', ctx)).toEqual([])
  })
})

describe('Oxlint (실측 픽스처)', () => {
  const fixture = JSON.stringify({
    diagnostics: [
      {
        message: '`debugger` statement is not allowed',
        code: 'eslint(no-debugger)',
        severity: 'warning',
        help: 'Remove the debugger statement',
        filename: 'ox.js',
        labels: [{ span: { offset: 0, length: 8, line: 1, column: 1 } }],
      },
    ],
    number_of_files: 1,
  })

  it('labels[0].span.line 에서 줄 번호를 읽는다', () => {
    const d = parseOxlint(fixture, ctx)[0]
    expect(d?.line).toBe(1)
    expect(d?.rule).toBe('oxlint:eslint(no-debugger)')
    expect(d?.suggestion).toBe('Remove the debugger statement')
  })

  it('labels 가 없으면 버린다 (위치를 모르면 쓸 수 없다)', () => {
    const out = parseOxlint(
      JSON.stringify({ diagnostics: [{ message: 'x', filename: 'a.js' }] }),
      ctx,
    )
    expect(out).toEqual([])
  })
})

describe('ESLint (문서 기준 — 실측 안 함)', () => {
  it('파일별 messages 를 펼친다', () => {
    const fixture = JSON.stringify([
      {
        filePath: '/repo/src/a.ts',
        messages: [
          { ruleId: 'no-undef', severity: 2, message: "'x' is not defined.", line: 4, endLine: 4 },
          { ruleId: 'no-unused-vars', severity: 1, message: "'y' is assigned", line: 9 },
        ],
      },
    ])
    const out = parseEslint(fixture, ctx)
    expect(out).toHaveLength(2)
    expect(out[0]?.severity).toBe('error')
    expect(out[0]?.file).toBe('src/a.ts')
    expect(out[1]?.severity).toBe('warning')
  })

  it('messages 가 비면 진단이 없다', () => {
    expect(parseEslint(JSON.stringify([{ filePath: '/repo/a.ts', messages: [] }]), ctx)).toEqual([])
  })
})

describe('golangci-lint (문서 기준 — 실측 안 함)', () => {
  it('Issues 를 읽는다', () => {
    const fixture = JSON.stringify({
      Issues: [
        { FromLinter: 'govet', Text: 'shadow declaration', Pos: { Filename: 'main.go', Line: 12 } },
      ],
    })
    const d = parseGolangci(fixture, ctx)[0]
    expect(d?.rule).toBe('golangci-lint:govet')
    expect(d?.line).toBe(12)
    // Severity 가 없으면 warning 으로 본다
    expect(d?.severity).toBe('warning')
  })
})

describe('파서 견고성', () => {
  const all = [
    parseBiome,
    parseRuff,
    parseShellcheck,
    parseHadolint,
    parseYamllint,
    parseOxlint,
    parseEslint,
    parseGolangci,
  ]

  it('깨진 JSON 에 던지지 않는다', () => {
    // 툴 하나의 출력이 예상과 달라도 리뷰 전체가 죽으면 안 된다.
    for (const p of all) expect(p('{쓰레기', ctx)).toEqual([])
  })

  it('빈 입력에 던지지 않는다', () => {
    for (const p of all) expect(p('', ctx)).toEqual([])
  })

  it('예상과 다른 구조에 던지지 않는다', () => {
    for (const p of all) expect(p('{"nope": 1}', ctx)).toEqual([])
    for (const p of all) expect(p('[{"nope": 1}]', ctx)).toEqual([])
  })

  it('줄 번호가 없는 항목은 버린다', () => {
    expect(parseBiome(JSON.stringify({ diagnostics: [{ message: 'x' }] }), ctx)).toEqual([])
    expect(parseRuff(JSON.stringify([{ filename: 'a.py' }]), ctx)).toEqual([])
  })

  it('실행 대상 툴에 파서가 있다', () => {
    for (const id of [
      'biome',
      'ruff',
      'shellcheck',
      'hadolint',
      'yamllint',
      'oxlint',
      'eslint',
      'pylint',
      'flake8',
      'sqlfluff',
      'stylelint',
      'markdownlint',
      'actionlint',
      'rubocop',
      'trivy',
      'tflint',
    ]) {
      expect(hasParser(id), id).toBe(true)
    }
    // 매니페스트에는 있지만 리뷰에서 돌리지 않는 툴. zizmor 는 SARIF 에
    // 줄 번호를 주지 않아 레지스트리에 넣지 않았다 (실측).
    expect(hasParser('zizmor')).toBe(false)
    expect(hasParser('semgrep')).toBe(false)
  })
})
