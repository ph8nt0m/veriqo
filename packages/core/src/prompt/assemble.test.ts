import { describe, expect, it } from 'vitest'
import { parseUnifiedDiff } from '../diff/parse.js'
import { assemblePrompt, auditPrefix, type ContextPack, DIMENSIONS } from './assemble.js'

const DIFF = parseUnifiedDiff(
  [
    'diff --git a/src/a.ts b/src/a.ts',
    'index 111..222 100644',
    '--- a/src/a.ts',
    '+++ b/src/a.ts',
    '@@ -10,3 +10,3 @@ function f() {',
    ' const a = 1',
    '-const b = 2',
    '+const b = 3',
    '',
  ].join('\n'),
)

const pack = (over: Partial<ContextPack> = {}): ContextPack => ({
  files: DIFF,
  rules: [],
  referenceDocs: [],
  linterDiagnostics: [],
  ...over,
})

const SYS = '너는 코드 리뷰어다.'

describe('캐시 프리픽스 규율 (ADR-0014 §5)', () => {
  it('차원이 달라도 프리픽스는 바이트 동일하다', () => {
    const p = pack({
      rules: [{ source: 'CLAUDE.md', text: '규약 A' }],
      referenceDocs: [{ path: 'docs/arch.md', text: '아키텍처' }],
      linterDiagnostics: [
        {
          file: 'src/a.ts',
          line: 11,
          rule: 'eslint:no-var',
          message: 'var 금지',
          severity: 'error',
        },
      ],
      pr: { title: 'PR 제목' },
    })
    const hashes = new Set(
      DIMENSIONS.map(
        (d) => assemblePrompt({ systemPrompt: SYS, pack: p, dimension: d }).prefixHash,
      ),
    )
    expect(hashes.size).toBe(1)
  })

  it('차원별 지시문은 항상 마지막에 온다', () => {
    const a = assemblePrompt({ systemPrompt: SYS, pack: pack(), dimension: 'correctness' })
    expect(a.full.endsWith(a.suffix)).toBe(true)
    expect(a.full.startsWith(a.prefix)).toBe(true)
    expect(a.suffix).toContain('functional correctness')
  })

  it('차원마다 지시문이 실제로 다르다', () => {
    const suffixes = DIMENSIONS.map(
      (d) => assemblePrompt({ systemPrompt: SYS, pack: pack(), dimension: d }).suffix,
    )
    expect(new Set(suffixes).size).toBe(DIMENSIONS.length)
  })
})

describe('결정론적 직렬화', () => {
  it('룰 순서가 달라도 같은 프리픽스다 (source 로 정렬)', () => {
    const a = pack({
      rules: [
        { source: 'a.md', text: 'A' },
        { source: 'b.md', text: 'B' },
      ],
    })
    const b = pack({
      rules: [
        { source: 'b.md', text: 'B' },
        { source: 'a.md', text: 'A' },
      ],
    })
    expect(
      assemblePrompt({ systemPrompt: SYS, pack: a, dimension: 'correctness' }).prefixHash,
    ).toBe(assemblePrompt({ systemPrompt: SYS, pack: b, dimension: 'correctness' }).prefixHash)
  })

  it('참조 문서 순서가 달라도 같다 (path 로 정렬)', () => {
    const a = pack({
      referenceDocs: [
        { path: 'x.md', text: 'X' },
        { path: 'y.md', text: 'Y' },
      ],
    })
    const b = pack({
      referenceDocs: [
        { path: 'y.md', text: 'Y' },
        { path: 'x.md', text: 'X' },
      ],
    })
    expect(assemblePrompt({ systemPrompt: SYS, pack: a, dimension: 'security' }).prefixHash).toBe(
      assemblePrompt({ systemPrompt: SYS, pack: b, dimension: 'security' }).prefixHash,
    )
  })

  it('린터 진단 순서가 달라도 같다 (파일·라인·룰로 정렬)', () => {
    const d1 = { file: 'a.ts', line: 5, rule: 'r1', message: 'm1', severity: 'error' as const }
    const d2 = { file: 'a.ts', line: 9, rule: 'r2', message: 'm2', severity: 'warning' as const }
    const a = pack({ linterDiagnostics: [d1, d2] })
    const b = pack({ linterDiagnostics: [d2, d1] })
    expect(
      assemblePrompt({ systemPrompt: SYS, pack: a, dimension: 'correctness' }).prefixHash,
    ).toBe(assemblePrompt({ systemPrompt: SYS, pack: b, dimension: 'correctness' }).prefixHash)
  })

  it('링크된 이슈 순서가 달라도 같다', () => {
    const i1 = { ref: '#1', title: 'T1', body: 'B1' }
    const i2 = { ref: '#2', title: 'T2', body: 'B2' }
    const a = pack({ pr: { linkedIssues: [i1, i2] } })
    const b = pack({ pr: { linkedIssues: [i2, i1] } })
    expect(assemblePrompt({ systemPrompt: SYS, pack: a, dimension: 'intent-gap' }).prefixHash).toBe(
      assemblePrompt({ systemPrompt: SYS, pack: b, dimension: 'intent-gap' }).prefixHash,
    )
  })

  it('내용이 실제로 다르면 프리픽스가 달라진다', () => {
    const a = pack({ rules: [{ source: 'a.md', text: 'A' }] })
    const b = pack({ rules: [{ source: 'a.md', text: 'B' }] })
    expect(
      assemblePrompt({ systemPrompt: SYS, pack: a, dimension: 'correctness' }).prefixHash,
    ).not.toBe(assemblePrompt({ systemPrompt: SYS, pack: b, dimension: 'correctness' }).prefixHash)
  })
})

describe('프리픽스 감사 (캐시 무효화 조기 탐지)', () => {
  it('결정론적 프리픽스는 문제가 없다', () => {
    const a = assemblePrompt({ systemPrompt: SYS, pack: pack(), dimension: 'correctness' })
    expect(auditPrefix(a.prefix)).toEqual([])
  })

  const cases: Array<[string, string]> = [
    ['ISO 타임스탬프', '생성 시각: 2026-09-13T12:34:56Z'],
    ['UUID', '요청 id: 550e8400-e29b-41d4-a716-446655440000'],
    ['에포크 밀리초', 'ts=1757800000000'],
    ['프로세스 id', 'pid: 12345'],
    ['임시 디렉터리 경로', '/tmp/veriqo-abc123/work'],
  ]

  for (const [name, poison] of cases) {
    it(`${name} 를 잡아낸다`, () => {
      const a = assemblePrompt({
        systemPrompt: `${SYS}\n${poison}`,
        pack: pack(),
        dimension: 'correctness',
      })
      const issues = auditPrefix(a.auditable)
      expect(issues.map((i) => i.pattern)).toContain(name)
    })
  }

  it('린터 진단은 감사한다 (Veriqo 가 툴을 돌려 만든 것이다)', () => {
    const a = assemblePrompt({
      systemPrompt: SYS,
      pack: pack({
        linterDiagnostics: [
          {
            file: '/tmp/build-xyz/src/a.ts',
            line: 1,
            rule: 'r',
            message: 'm',
            severity: 'error',
          },
        ],
      }),
      dimension: 'correctness',
    })
    expect(auditPrefix(a.auditable).map((i) => i.pattern)).toContain('임시 디렉터리 경로')
  })
})

describe('감사 범위 — 리뷰 대상 코드는 감사하지 않는다', () => {
  // 이 버그로 UUID 리터럴이나 /tmp 경로가 있는 파일을 리뷰할 수 없었다.
  // 그런 내용은 **입력**이고, 같은 입력은 같은 바이트를 만들므로 캐시를 깨지 않는다.
  const poisoned = parseUnifiedDiff(
    [
      'diff --git a/src/cfg.ts b/src/cfg.ts',
      'index 111..222 100644',
      '--- a/src/cfg.ts',
      '+++ b/src/cfg.ts',
      '@@ -1,2 +1,3 @@',
      " const CACHE = '/tmp/myapp-cache'",
      "+const TRACE = '550e8400-e29b-41d4-a716-446655440000'",
      " const TS = '2026-09-13T12:00:00Z'",
      '',
    ].join('\n'),
  )

  it('diff 안의 UUID·임시경로·타임스탬프는 오탐을 만들지 않는다', () => {
    const a = assemblePrompt({
      systemPrompt: SYS,
      pack: pack({ files: poisoned }),
      dimension: 'correctness',
    })
    expect(auditPrefix(a.auditable)).toEqual([])
    // 프리픽스에는 실제로 들어 있다 — 감사 범위만 좁힌 것이다.
    expect(a.prefix).toContain('550e8400-e29b-41d4-a716-446655440000')
  })

  it('룰·참조문서의 내용도 감사하지 않는다 (리포 파일에서 그대로 온다)', () => {
    const a = assemblePrompt({
      systemPrompt: SYS,
      pack: pack({
        rules: [{ source: 'CLAUDE.md', text: 'id 예시: 550e8400-e29b-41d4-a716-446655440000' }],
        referenceDocs: [{ path: 'docs/a.md', text: '배포 시각 2026-09-13T00:00:00Z' }],
      }),
      dimension: 'correctness',
    })
    expect(auditPrefix(a.auditable)).toEqual([])
  })

  it('그래도 프리픽스는 차원 간 바이트 동일하다', () => {
    const p = pack({ files: poisoned })
    const hashes = new Set(
      DIMENSIONS.map(
        (d) => assemblePrompt({ systemPrompt: SYS, pack: p, dimension: d }).prefixHash,
      ),
    )
    expect(hashes.size).toBe(1)
  })
})

describe('프롬프트 내용', () => {
  it('diff 에 라인 번호를 붙인다 (리뷰어가 위치를 지목해야 한다)', () => {
    const a = assemblePrompt({ systemPrompt: SYS, pack: pack(), dimension: 'correctness' })
    expect(a.prefix).toContain('   10  const a = 1')
    expect(a.prefix).toContain('   11 +const b = 3')
  })

  it('린터가 이미 잡은 것을 다시 지적하지 말라고 지시한다', () => {
    const a = assemblePrompt({
      systemPrompt: SYS,
      pack: pack({
        linterDiagnostics: [
          { file: 'src/a.ts', line: 11, rule: 'eslint:no-var', message: 'var', severity: 'error' },
        ],
      }),
      dimension: 'correctness',
    })
    expect(a.prefix).toContain('다시 지적하지 마라')
    expect(a.prefix).toContain('eslint:no-var')
  })

  it('기존 코멘트로 중복 제안을 막는다', () => {
    const a = assemblePrompt({
      systemPrompt: SYS,
      pack: pack({
        pr: { existingComments: [{ path: 'src/a.ts', line: 11, body: '이미 지적됨' }] },
      }),
      dimension: 'correctness',
    })
    expect(a.prefix).toContain('중복 제안을 하지 마라')
    expect(a.prefix).toContain('src/a.ts:11 이미 지적됨')
  })

  it('룰의 범위를 표시한다', () => {
    const a = assemblePrompt({
      systemPrompt: SYS,
      pack: pack({ rules: [{ source: 'rules.md', text: 'SQL 파라미터화', scope: 'src/db/**' }] }),
      dimension: 'project-rules',
    })
    expect(a.prefix).toContain('rules.md (범위: src/db/**)')
  })

  it('파일 전문을 접이식으로 넣는다', () => {
    const a = assemblePrompt({
      systemPrompt: SYS,
      pack: pack({ fileContents: new Map([['src/a.ts', 'const a = 1\nconst b = 3\n']]) }),
      dimension: 'correctness',
    })
    expect(a.prefix).toContain('<summary>파일 전문 (변경 후)</summary>')
  })

  it('바이너리 파일을 표시하고 diff 를 넣지 않는다', () => {
    const bin = parseUnifiedDiff(
      [
        'diff --git a/blob.bin b/blob.bin',
        'index 111..222 100644',
        'Binary files a/blob.bin and b/blob.bin differ',
        '',
      ].join('\n'),
    )
    const a = assemblePrompt({
      systemPrompt: SYS,
      pack: pack({ files: bin }),
      dimension: 'correctness',
    })
    expect(a.prefix).toContain('(바이너리 파일)')
  })

  it('blast-radius 는 호출자 확인 의무를 명시한다', () => {
    const a = assemblePrompt({ systemPrompt: SYS, pack: pack(), dimension: 'blast-radius' })
    expect(a.suffix).toContain('호출자를 실제로 찾아보지 않고 판정하지 마라')
  })

  it('intent-gap 은 PR 컨텍스트가 없으면 finding 을 만들지 말라고 한다', () => {
    const a = assemblePrompt({ systemPrompt: SYS, pack: pack(), dimension: 'intent-gap' })
    expect(a.suffix).toContain('PR 컨텍스트가 없으면')
  })
})

describe('룰 우선순위', () => {
  const build = (rules: Array<{ source: string; text: string; priority?: number }>) =>
    assemblePrompt({
      systemPrompt: SYS,
      pack: {
        files: [],
        rules,
        referenceDocs: [],
        linterDiagnostics: [],
      },
      dimension: 'project-rules',
    }).prefix

  it('낮은 priority 가 먼저다 — 알파벳이 우선순위를 정하면 안 된다', () => {
    const p = build([
      { source: 'learning:1', text: 'L', priority: 1 },
      { source: 'path_instructions:**/*.ts', text: 'P', priority: 0 },
    ])
    expect(p.indexOf('path_instructions')).toBeLessThan(p.indexOf('learning:1'))
  })

  it('우선순위가 섞이면 그 사실을 적는다', () => {
    const p = build([
      { source: 'learning:1', text: 'L', priority: 1 },
      { source: 'path_instructions:x', text: 'P', priority: 0 },
    ])
    expect(p).toContain('위에 있는 것을 따른다')
  })

  it('한 종류뿐이면 쓸모없는 문장을 붙이지 않는다', () => {
    expect(build([{ source: 'path_instructions:x', text: 'P' }])).not.toContain(
      '위에 있는 것을 따른다',
    )
  })

  it('같은 priority 안에서는 source 로 정렬한다 — 결정론이 필요하다', () => {
    const p = build([
      { source: 'b', text: 'B' },
      { source: 'a', text: 'A' },
    ])
    expect(p.indexOf('### a')).toBeLessThan(p.indexOf('### b'))
  })
})
