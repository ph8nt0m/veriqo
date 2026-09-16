import { describe, expect, it } from 'vitest'
import type { ParseContext } from './parse.js'
import {
  parseActionlint,
  parseAstGrep,
  parseFlake8,
  parseMarkdownlint,
  parsePylint,
  parseRubocop,
  parseSarif,
  parseSqlfluff,
  parseStylelint,
} from './parse.js'

const ctx: ParseContext = { repoRoot: '/repo', cwd: '/repo' }

/**
 * 아래 픽스처는 **실제 툴을 돌려 받은 출력**이다 (pylint 4.0.8 · flake8 7.3.0 ·
 * sqlfluff 4.3.0 · stylelint 17.15.0 · markdownlint-cli2 0.23.2 ·
 * actionlint 1.7.12 · hadolint 2.15.1 sarif · trivy 0.74.0 sarif ·
 * tflint 0.64.0 sarif). 문서를 보고 쓴 것은 그렇다고 표시한다.
 */

describe('pylint (실측 4.0.8)', () => {
  const raw =
    '[{"type": "convention", "module": "bad", "obj": "", "line": 1, "column": 0, "endLine": null, "endColumn": null, "path": "bad.py", "symbol": "missing-module-docstring", "message": "Missing module docstring", "message-id": "C0114"}]'

  it('symbol 을 룰로 쓴다 — message-id 보다 읽힌다', () => {
    expect(parsePylint(raw, ctx)[0]?.rule).toBe('pylint:missing-module-docstring')
  })

  it('convention 을 경고로 올리지 않는다 — 올리면 스타일이 경고를 덮는다', () => {
    expect(parsePylint(raw, ctx)[0]?.severity).toBe('info')
  })

  it('error·fatal 만 error 다', () => {
    const mk = (t: string) =>
      `[{"type":"${t}","line":3,"column":0,"path":"a.py","symbol":"s","message":"m"}]`
    expect(parsePylint(mk('error'), ctx)[0]?.severity).toBe('error')
    expect(parsePylint(mk('fatal'), ctx)[0]?.severity).toBe('error')
    expect(parsePylint(mk('warning'), ctx)[0]?.severity).toBe('warning')
    expect(parsePylint(mk('refactor'), ctx)[0]?.severity).toBe('info')
  })

  it('열을 1-indexed 로 바꾼다 — pylint 는 0부터 센다', () => {
    expect(parsePylint(raw, ctx)[0]?.column).toBe(1)
  })

  it('endLine 이 null 이어도 죽지 않는다', () => {
    expect(parsePylint(raw, ctx)[0]?.endLine).toBeUndefined()
  })

  it('망가진 출력에 던지지 않는다', () => {
    expect(parsePylint('not json', ctx)).toEqual([])
    expect(parsePylint('', ctx)).toEqual([])
  })
})

describe('flake8 (실측 7.3.0)', () => {
  const raw = [
    "bad.py:1:1:F401:'os' imported but unused",
    'bad.py:1:10:E401:multiple imports on one line',
    "bad.py:2:7:E201:whitespace after '('",
  ].join('\n')

  it('우리가 정한 구분자 포맷을 읽는다', () => {
    const out = parseFlake8(raw, ctx)
    expect(out).toHaveLength(3)
    expect(out[0]).toMatchObject({ file: 'bad.py', line: 1, column: 1, rule: 'flake8:F401' })
  })

  it('F·E9 만 error 다 — 나머지 E·W 는 스타일이다', () => {
    const out = parseFlake8(raw, ctx)
    expect(out[0]?.severity).toBe('error')
    expect(out[1]?.severity).toBe('warning')
  })

  it('메시지에 콜론이 있어도 자르지 않는다', () => {
    const out = parseFlake8('a.py:1:1:E501:line too long (100 > 79 characters): fix it', ctx)
    expect(out[0]?.message).toBe('line too long (100 > 79 characters): fix it')
  })

  it('형식에 안 맞는 줄은 버린다 — 요약 줄을 진단으로 세지 않는다', () => {
    expect(parseFlake8('1     F401 unused\n\n', ctx)).toEqual([])
  })
})

describe('sqlfluff (실측 4.3.0)', () => {
  const raw =
    '[{"filepath": "bad.sql", "violations": [{"start_line_no": 1, "start_line_pos": 1, "code": "LT09", "description": "Select targets should be on a new line unless there is only one select target.", "name": "layout.select_targets", "warning": false, "start_file_pos": 0, "end_line_no": 1, "end_line_pos": 11, "end_file_pos": 10}]}]'

  it('violations 를 읽는다', () => {
    expect(parseSqlfluff(raw, ctx)[0]).toMatchObject({
      file: 'bad.sql',
      line: 1,
      column: 1,
      rule: 'sqlfluff:LT09',
      severity: 'error',
    })
  })

  it('`warning: true` 면 경고다', () => {
    const w = raw.replace('"warning": false', '"warning": true')
    expect(parseSqlfluff(w, ctx)[0]?.severity).toBe('warning')
  })
})

describe('stylelint (실측 17.15.0)', () => {
  const raw =
    '[{"source":"/repo/bad.css","warnings":[{"line":1,"column":5,"endLine":1,"endColumn":10,"rule":"declaration-block-no-duplicate-properties","severity":"error","text":"Duplicate property \\"color\\""}]}]'

  it('절대 경로를 리포 기준으로 바꾼다', () => {
    expect(parseStylelint(raw, ctx)[0]?.file).toBe('bad.css')
  })

  it('룰과 심각도를 읽는다', () => {
    expect(parseStylelint(raw, ctx)[0]).toMatchObject({
      rule: 'stylelint:declaration-block-no-duplicate-properties',
      severity: 'error',
      column: 5,
    })
  })

  it('endLine 이 같으면 넣지 않는다', () => {
    expect(parseStylelint(raw, ctx)[0]?.endLine).toBeUndefined()
  })
})

describe('markdownlint (실측 cli2 0.23.2)', () => {
  const raw = [
    'markdownlint-cli2 v0.23.2 (markdownlint v0.41.1)',
    'Finding: bad.md',
    'Linting: 1 file',
    'Summary: 3 issues in 1 file',
    'bad.md:1:3 error MD019/no-multiple-space-atx Multiple spaces after hash on atx style heading [Context: "#  Title"]',
    'bad.md:1 error MD022/blanks-around-headings Headings should be surrounded by blank lines [Expected: 1; Actual: 0; Below]',
  ].join('\n')

  it('머리말 줄을 진단으로 세지 않는다', () => {
    expect(parseMarkdownlint(raw, ctx)).toHaveLength(2)
  })

  it('열이 있는 줄과 없는 줄을 둘 다 읽는다 — 실측에서 섞여 나온다', () => {
    const out = parseMarkdownlint(raw, ctx)
    expect(out[0]).toMatchObject({ line: 1, column: 3, rule: 'markdownlint:MD019' })
    expect(out[1]).toMatchObject({ line: 1, rule: 'markdownlint:MD022' })
    expect(out[1]?.column).toBeUndefined()
  })

  it('룰에서 별칭을 떼고 코드만 쓴다', () => {
    expect(parseMarkdownlint(raw, ctx)[0]?.rule).toBe('markdownlint:MD019')
  })
})

describe('actionlint (실측 1.7.12)', () => {
  const raw =
    '[{"message":"\\"github.event.pull_request.title\\" is potentially untrusted.","filepath":".github/workflows/w.yml","line":7,"column":24,"kind":"expression","end_column":54}]'

  it('kind 를 룰로 쓴다 — actionlint 는 룰 id 를 따로 주지 않는다', () => {
    expect(parseActionlint(raw, ctx)[0]).toMatchObject({
      file: '.github/workflows/w.yml',
      line: 7,
      column: 24,
      rule: 'actionlint:expression',
      severity: 'error',
    })
  })
})

describe('SARIF (실측 hadolint 2.15.1 · trivy 0.74.0 · tflint 0.64.0)', () => {
  const hadolint = JSON.stringify({
    runs: [
      {
        tool: { driver: { name: 'Hadolint' } },
        results: [
          {
            level: 'warning',
            ruleId: 'DL3007',
            message: { text: 'Using latest is prone to errors' },
            locations: [
              {
                physicalLocation: {
                  artifactLocation: { uri: 'Dockerfile' },
                  region: { startLine: 1, startColumn: 1, endLine: 1, endColumn: 1 },
                },
              },
            ],
          },
          {
            level: 'note',
            ruleId: 'DL3009',
            message: { text: 'Delete the apt lists' },
            locations: [
              {
                physicalLocation: {
                  artifactLocation: { uri: 'Dockerfile' },
                  region: { startLine: 2 },
                },
              },
            ],
          },
        ],
      },
    ],
  })

  it('level 4값을 3값으로 좁힌다 — note 를 올리지 않는다', () => {
    const out = parseSarif('hadolint')(hadolint, ctx)
    expect(out[0]?.severity).toBe('warning')
    expect(out[1]?.severity).toBe('info')
  })

  it('툴 접두사는 호출자가 정한다 — 파서 하나를 여럿이 쓴다', () => {
    expect(parseSarif('trivy')(hadolint, ctx)[0]?.rule).toBe('trivy:DL3007')
    expect(parseSarif('tflint')(hadolint, ctx)[0]?.rule).toBe('tflint:DL3007')
  })

  it('평평한 ruleIndex 로 룰을 찾는다 — Trivy·TFLint 가 그렇게 쓴다', () => {
    const raw = JSON.stringify({
      runs: [
        {
          tool: {
            driver: { rules: [{ id: 'DS-0001', defaultConfiguration: { level: 'error' } }] },
          },
          results: [
            {
              ruleIndex: 0,
              message: { text: 'x' },
              locations: [
                {
                  physicalLocation: {
                    artifactLocation: { uri: 'Dockerfile' },
                    region: { startLine: 1 },
                  },
                },
              ],
            },
          ],
        },
      ],
    })
    const out = parseSarif('trivy')(raw, ctx)
    expect(out[0]?.rule).toBe('trivy:DS-0001')
    // level 이 없으면 룰의 defaultConfiguration 을 쓴다.
    expect(out[0]?.severity).toBe('error')
  })

  it('여러 줄 메시지를 한 줄로 접는다 — Trivy 가 6줄짜리를 낸다', () => {
    const raw = JSON.stringify({
      runs: [
        {
          results: [
            {
              ruleId: 'DS-0002',
              message: { text: 'Artifact: Dockerfile\nType: dockerfile\nMessage: Specify a USER' },
              locations: [
                {
                  physicalLocation: {
                    artifactLocation: { uri: 'Dockerfile' },
                    region: { startLine: 1 },
                  },
                },
              ],
            },
          ],
        },
      ],
    })
    expect(parseSarif('trivy')(raw, ctx)[0]?.message).toBe(
      'Artifact: Dockerfile / Type: dockerfile / Message: Specify a USER',
    )
  })

  it('startLine 이 없으면 버린다 — 줄 번호를 지어내지 않는다', () => {
    const raw = JSON.stringify({
      runs: [
        {
          results: [
            {
              ruleId: 'X',
              message: { text: 'file-level' },
              locations: [{ physicalLocation: { artifactLocation: { uri: 'a.tf' } } }],
            },
          ],
        },
      ],
    })
    expect(parseSarif('tflint')(raw, ctx)).toEqual([])
  })

  it('logicalLocations 만 있으면 버린다 — zizmor 가 그렇다', () => {
    const raw = JSON.stringify({
      runs: [
        {
          results: [
            {
              ruleId: 'zizmor/template-injection',
              level: 'error',
              message: { text: 'may expand into attacker-controllable code' },
              locations: [{ logicalLocations: [{ properties: {} }] }],
            },
          ],
        },
      ],
    })
    expect(parseSarif('zizmor')(raw, ctx)).toEqual([])
  })

  it('file:// uri 와 퍼센트 인코딩을 푼다', () => {
    const raw = JSON.stringify({
      runs: [
        {
          results: [
            {
              ruleId: 'X',
              message: { text: 'm' },
              locations: [
                {
                  physicalLocation: {
                    artifactLocation: { uri: 'file:///repo/src/my%20file.tf' },
                    region: { startLine: 3 },
                  },
                },
              ],
            },
          ],
        },
      ],
    })
    expect(parseSarif('tflint')(raw, ctx)[0]?.file).toBe('src/my file.tf')
  })

  it('망가진 출력에 던지지 않는다', () => {
    expect(parseSarif('trivy')('not json', ctx)).toEqual([])
    expect(parseSarif('trivy')('{"runs":null}', ctx)).toEqual([])
  })
})

describe('문서만 보고 쓴 파서 (실측하지 않았다)', () => {
  it('rubocop: convention 을 경고로 올리지 않는다', () => {
    const raw = JSON.stringify({
      files: [
        {
          path: 'a.rb',
          offenses: [
            {
              severity: 'convention',
              message: 'Style/StringLiterals',
              cop_name: 'Style/StringLiterals',
              location: { start_line: 4, start_column: 2, last_line: 4 },
            },
          ],
        },
      ],
    })
    expect(parseRubocop(raw, ctx)[0]).toMatchObject({
      file: 'a.rb',
      line: 4,
      column: 2,
      severity: 'info',
      rule: 'rubocop:Style/StringLiterals',
    })
  })

  it('ast-grep: 0-indexed 줄을 1-indexed 로 올린다', () => {
    const raw = JSON.stringify([
      {
        file: 'src/a.ts',
        ruleId: 'no-console',
        severity: 'warning',
        message: 'no console',
        range: { start: { line: 9, column: 2 }, end: { line: 9, column: 12 } },
      },
    ])
    expect(parseAstGrep(raw, ctx)[0]).toMatchObject({ line: 10, column: 3 })
  })
})
