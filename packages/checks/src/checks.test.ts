import { parseUnifiedDiff } from '@veriqo/core'
import { describe, expect, it } from 'vitest'
import { coverage, DEFAULT_THRESHOLD, docstringsCheck, ruleFor } from './docstrings.js'
import { blocksMerge, isConclusive, modeOf, STATUS_BADGE, statusFor } from './types.js'

/** 파일 하나짜리 diff 를 만든다. context 줄은 ` ` 로 시작한다 */
const diff = (path: string, body: string) =>
  parseUnifiedDiff(
    [
      `diff --git a/${path} b/${path}`,
      `--- a/${path}`,
      `+++ b/${path}`,
      '@@ -1,20 +1,20 @@',
      ...body.split('\n'),
    ].join('\n'),
  )

describe('상태 어휘', () => {
  it('error 만 머지를 막는다', () => {
    expect(blocksMerge('error')).toBe(true)
    for (const s of ['passed', 'warning', 'inconclusive'] as const) {
      expect(blocksMerge(s), s).toBe(false)
    }
  })

  it('inconclusive 는 판정이 난 것이 아니다', () => {
    // passed 와 같이 칠하면 "검사했고 괜찮았다"로 읽힌다.
    expect(isConclusive('inconclusive')).toBe(false)
    expect(isConclusive('passed')).toBe(true)
  })

  it('네 상태 모두 배지가 다르다', () => {
    expect(new Set(Object.values(STATUS_BADGE)).size).toBe(4)
  })

  it('기본 모드는 warning — 켜자마자 막으면 아무도 안 켠다', () => {
    expect(modeOf(undefined)).toBe('warning')
    expect(modeOf({})).toBe('warning')
    expect(modeOf({ mode: 'error' })).toBe('error')
  })

  it('판정과 시행 강도를 분리한다', () => {
    expect(statusFor(false, 'error')).toBe('passed')
    expect(statusFor(true, 'error')).toBe('error')
    expect(statusFor(true, 'warning')).toBe('warning')
    // off 여도 판정 자체는 난다 — 표시할지는 호출자가 정한다
    expect(statusFor(true, 'off')).toBe('warning')
  })
})

describe('언어 판별', () => {
  it('확장자로 고른다', () => {
    expect(ruleFor('src/a.ts')?.id).toBe('typescript')
    expect(ruleFor('main.py')?.id).toBe('python')
    expect(ruleFor('x.go')?.id).toBe('go')
    expect(ruleFor('y.rs')?.id).toBe('rust')
    expect(ruleFor('Z.java')?.id).toBe('java-like')
    expect(ruleFor('a.rb')?.id).toBe('ruby')
  })

  it('모르는 확장자는 undefined 다', () => {
    expect(ruleFor('README.md')).toBeUndefined()
    expect(ruleFor('data.json')).toBeUndefined()
  })
})

describe('커버리지 측정', () => {
  it('문서가 있는 함수와 없는 함수를 가른다', () => {
    const files = diff(
      'src/a.ts',
      [
        ' const before = 1',
        '+/** 문서가 있다 */',
        '+export function documented(): void {}',
        '+',
        '+export function bare(): void {}',
      ].join('\n'),
    )
    const r = coverage(files)
    expect(r.total).toBe(2)
    expect(r.documented).toBe(1)
    expect(r.percent).toBe(50)
  })

  it('context 줄의 선언도 센다 — 본문만 고쳐도 건드린 함수다', () => {
    const files = diff(
      'src/a.ts',
      [' export function touched(): void {', '+  const x = 1', ' }'].join('\n'),
    )
    // 선언이 hunk 첫 줄이라 판정은 unknown 이지만, **찾기는 했다**.
    expect(coverage(files).functions).toHaveLength(1)
  })

  it('삭제된 줄의 선언은 세지 않는다', () => {
    const files = diff('src/a.ts', ['-export function gone(): void {}', '+const x = 1'].join('\n'))
    expect(coverage(files).total).toBe(0)
  })

  it('삭제된 파일을 건너뛴다', () => {
    const files = parseUnifiedDiff(
      [
        'diff --git a/src/a.ts b/src/a.ts',
        'deleted file mode 100644',
        '--- a/src/a.ts',
        '+++ /dev/null',
        '@@ -1,2 +0,0 @@',
        '-export function gone(): void {}',
      ].join('\n'),
    )
    expect(coverage(files).total).toBe(0)
  })

  it('건드린 함수가 없으면 퍼센트가 없다 — 0% 가 아니다', () => {
    // 0% 로 두면 함수를 안 건드린 PR 이 전부 실패한다.
    const files = diff('src/a.ts', ['+const x = 1'].join('\n'))
    const r = coverage(files)
    expect(r.total).toBe(0)
    expect(r.percent).toBeUndefined()
  })

  it('미지원 파일을 이유와 함께 남긴다', () => {
    const files = diff('README.md', ['+# 제목'].join('\n'))
    const r = coverage(files)
    expect(r.analyzed).toEqual([])
    expect(r.skipped[0]).toEqual({ file: 'README.md', reason: '미지원 확장자' })
  })

  it('python 은 선언 다음 줄을 본다', () => {
    const files = diff(
      'main.py',
      [
        '+def documented():',
        '+    """문서"""',
        '+    pass',
        '+',
        '+def bare():',
        '+    pass',
        ' # 끝',
      ].join('\n'),
    )
    const r = coverage(files)
    expect(r.total).toBe(2)
    expect(r.documented).toBe(1)
  })

  it('데코레이터를 건너뛰고 위의 주석을 찾는다', () => {
    const files = diff(
      'src/a.ts',
      ['+/** 문서 */', '+@Injectable()', '+export function withDecorator(): void {}'].join('\n'),
    )
    expect(coverage(files).documented).toBe(1)
  })

  it('hunk 경계의 함수는 unknown 이고 분모에서 빠진다', () => {
    // 위를 못 봤을 뿐인데 없다고 하면 경계에 걸린 함수가 전부 실패하고,
    // 있다고 하면 커버리지가 부푼다. 잰 척하지 않는다.
    const files = diff('src/a.ts', ['+export function atStart(): void {}'].join('\n'))
    const r = coverage(files)
    expect(r.functions[0]?.documented).toBe('unknown')
    expect(r.unknown).toBe(1)
    expect(r.total).toBe(0)
    expect(r.percent).toBeUndefined()
  })

  it('같은 선언을 두 번 세지 않는다', () => {
    // 두 hunk 가 같은 함수를 걸쳐 보고할 수 있다.
    const files = parseUnifiedDiff(
      [
        'diff --git a/src/a.ts b/src/a.ts',
        '--- a/src/a.ts',
        '+++ b/src/a.ts',
        '@@ -1,2 +1,2 @@',
        ' export function f(): void {',
        '+  const x = 1',
        '@@ -1,2 +1,2 @@',
        ' export function f(): void {',
        '+  const y = 2',
      ].join('\n'),
    )
    expect(coverage(files).functions).toHaveLength(1)
  })
})

describe('docstrings 체크', () => {
  it('임계를 넘으면 통과한다', () => {
    const files = diff('src/a.ts', ['+/** 문서 */', '+export function f(): void {}'].join('\n'))
    const r = docstringsCheck(files, { threshold: 80 })
    expect(r.status).toBe('passed')
    expect(r.explanation).toContain('100%')
  })

  it('잰 결과가 임계 미만이면 fail 이다 — inconclusive 가 아니다', () => {
    const files = diff(
      'src/a.ts',
      [' const before = 1', '+export function bare(): void {}'].join('\n'),
    )
    const r = docstringsCheck(files, { threshold: 80, mode: 'error' })
    expect(r.status).toBe('error')
    expect(r.explanation).toContain('bare')
    expect(r.resolution).toContain('generate docstrings')
  })

  it('warning 모드는 막지 않는다', () => {
    const files = diff(
      'src/a.ts',
      [' const before = 1', '+export function bare(): void {}'].join('\n'),
    )
    expect(blocksMerge(docstringsCheck(files, { threshold: 80 }).status)).toBe(false)
  })

  it('분석할 파일이 없으면 inconclusive 다 — 못 잰 것이지 나쁜 것이 아니다', () => {
    const files = diff('README.md', ['+# 제목'].join('\n'))
    const r = docstringsCheck(files)
    expect(r.status).toBe('inconclusive')
    expect(blocksMerge(r.status)).toBe(false)
    expect(r.explanation).toContain('README.md')
    expect(r.explanation).toContain('미지원 확장자')
  })

  it('건너뛴 파일을 숨기지 않는다', () => {
    const files = [
      ...diff('src/a.ts', '+/** d */\n+export function f(): void {}'),
      ...diff('a.md', '+x'),
    ]
    expect(docstringsCheck(files).explanation).toContain('a.md')
  })

  it('함수를 건드리지 않았으면 통과다', () => {
    const files = diff('src/a.ts', ['+const x = 1'].join('\n'))
    const r = docstringsCheck(files)
    expect(r.status).toBe('passed')
    expect(r.explanation).toContain('건드린 함수가 없다')
  })

  it('기본 임계는 80 이다', () => {
    expect(DEFAULT_THRESHOLD).toBe(80)
    const files = diff(
      'src/a.ts',
      [
        ' const before = 1',
        '+/** d */',
        '+export function a(): void {}',
        '+/** d */',
        '+export function b(): void {}',
        '+/** d */',
        '+export function c(): void {}',
        '+/** d */',
        '+export function d(): void {}',
        '+export function e(): void {}',
      ].join('\n'),
    )
    // 4/5 = 80% — 임계와 같으면 통과다
    expect(docstringsCheck(files).status).toBe('passed')
  })

  it('목표를 임계와 함께 적는다', () => {
    expect(docstringsCheck([], { threshold: 60 }).objective).toContain('60%')
  })
})
