import { describe, expect, it } from 'vitest'
import { DEFAULT_CI_ERROR_LIMIT, normalizePath, parseCiLog, stripAnsi } from './ci-log.js'

const ESC = String.fromCharCode(27)

describe('형식별 파싱', () => {
  it('tsc', () => {
    const e = parseCiLog('src/a.ts(12,5): error TS2304: Cannot find name x')[0]
    expect(e).toMatchObject({ file: 'src/a.ts', line: 12, column: 5, severity: 'error' })
    expect(e?.message).toContain('TS2304')
  })

  it('eslint 형식', () => {
    const e = parseCiLog('src/a.ts:3:1: error no-unused-vars')[0]
    expect(e).toMatchObject({ file: 'src/a.ts', line: 3, column: 1, severity: 'error' })
  })

  it('warning 을 구분한다', () => {
    expect(parseCiLog('src/a.ts:3:1: warning 쓰지 않는 변수')[0]?.severity).toBe('warning')
    expect(parseCiLog('src/a.ts(3,1): warning TS6133: x')[0]?.severity).toBe('warning')
  })

  it('GitHub Actions 주석', () => {
    const e = parseCiLog('::error file=src/a.ts,line=9,col=2::타입이 맞지 않는다')[0]
    expect(e).toMatchObject({ file: 'src/a.ts', line: 9, column: 2 })
    expect(e?.message).toBe('타입이 맞지 않는다')
  })

  it('##[error] 접두어를 넘긴다', () => {
    expect(parseCiLog('##[error]src/a.ts(1,1): error TS1005: x')[0]?.file).toBe('src/a.ts')
  })

  it('파이썬 트레이스백', () => {
    const e = parseCiLog('  File "app/main.py", line 42, in handler')[0]
    expect(e).toMatchObject({ file: 'app/main.py', line: 42 })
  })

  it('스택 프레임', () => {
    const e = parseCiLog('    at Object.<anonymous> (/repo/src/a.ts:12:9)')[0]
    expect(e).toMatchObject({ line: 12, column: 9 })
  })

  it('컬럼 없는 형식', () => {
    expect(parseCiLog('src/a.ts:7: 무언가 틀렸다')[0]).toMatchObject({ file: 'src/a.ts', line: 7 })
  })

  it('severity 를 모르면 error 다 — warning 으로 접으면 게시 임계에서 사라진다', () => {
    expect(parseCiLog('src/a.ts:7:1: 무언가 틀렸다')[0]?.severity).toBe('error')
  })
})

describe('노이즈 처리', () => {
  it('ANSI 색을 지운다', () => {
    const e = parseCiLog(`${ESC}[31msrc/a.ts:3:1: error 빨간 글씨${ESC}[0m`)[0]
    expect(e?.file).toBe('src/a.ts')
    expect(e?.message).not.toContain('[0m')
  })

  it('오류가 아닌 줄을 줍지 않는다', () => {
    const log = ['Run pnpm test', '> vitest run', 'Test Files  3 passed'].join('\n')
    expect(parseCiLog(log)).toEqual([])
  })

  it('아주 긴 줄을 건너뛴다 — 로그 덤프는 오류 줄이 아니다', () => {
    expect(parseCiLog(`src/a.ts:1:1: ${'x'.repeat(2000)}`)).toEqual([])
  })

  it('같은 파일·라인을 합친다 — 매트릭스 잡이면 같은 코멘트가 여러 개 달린다', () => {
    const log = ['src/a.ts:3:1: error x', 'src/a.ts:3:1: error x'].join('\n')
    expect(parseCiLog(log)).toHaveLength(1)
  })

  it('다른 라인은 합치지 않는다', () => {
    const log = ['src/a.ts:3:1: error x', 'src/a.ts:9:1: error y'].join('\n')
    expect(parseCiLog(log)).toHaveLength(2)
  })

  it('상한을 지킨다', () => {
    const log = Array.from({ length: 50 }, (_, i) => `src/a.ts:${i + 1}:1: error x`).join('\n')
    expect(parseCiLog(log)).toHaveLength(DEFAULT_CI_ERROR_LIMIT)
  })

  it('원본 줄을 남긴다 — 사용자가 대조할 수 있어야 한다', () => {
    expect(parseCiLog('src/a.ts:3:1: error x')[0]?.raw).toBe('src/a.ts:3:1: error x')
  })

  it('체크 이름을 담는다', () => {
    expect(parseCiLog('src/a.ts:3:1: error x', { check: 'build' })[0]?.check).toBe('build')
  })
})

describe('경로 정규화', () => {
  it('`./` 를 지운다', () => {
    expect(normalizePath('./src/a.ts', undefined)).toBe('src/a.ts')
  })

  it('Windows 구분자를 바꾼다', () => {
    expect(normalizePath('src\\a.ts', undefined)).toBe('src/a.ts')
  })

  it('변경 파일에 맞는 접미사를 찾는다 — CI 는 절대 경로를 찍는다', () => {
    const changed = new Set(['src/a.ts'])
    expect(normalizePath('/home/runner/work/repo/repo/src/a.ts', changed)).toBe('src/a.ts')
  })

  it('가장 긴 일치를 고른다 — 짧은 접미사는 엉뚱한 파일에 붙는다', () => {
    const changed = new Set(['a.ts', 'src/vendor/a.ts'])
    expect(normalizePath('/w/src/vendor/a.ts', changed)).toBe('src/vendor/a.ts')
  })

  it('변경 파일에 없으면 버린다 — 고칠 수 없는 곳에 코멘트가 생기면 안 된다', () => {
    expect(normalizePath('/w/node_modules/x/index.js', new Set(['src/a.ts']))).toBeUndefined()
  })

  it('공백이 든 경로를 받지 않는다 — 산문을 경로로 오인한 것이다', () => {
    expect(normalizePath('Run tests for src', undefined)).toBeUndefined()
  })

  it('빈 경로를 받지 않는다', () => {
    expect(normalizePath('   ', undefined)).toBeUndefined()
  })
})

describe('변경 파일 필터', () => {
  const log = ['src/a.ts:3:1: error 우리 파일', 'vendor/b.ts:9:1: error 남의 파일'].join('\n')

  it('변경된 파일만 남긴다', () => {
    const r = parseCiLog(log, { changedFiles: ['src/a.ts'] })
    expect(r.map((e) => e.file)).toEqual(['src/a.ts'])
  })

  it('목록을 안 주면 전부 남긴다', () => {
    expect(parseCiLog(log)).toHaveLength(2)
  })
})

describe('stripAnsi', () => {
  it('색 코드만 지우고 글자는 남긴다', () => {
    expect(stripAnsi(`${ESC}[1;31m오류${ESC}[0m 났다`)).toBe('오류 났다')
  })

  it('색이 없으면 그대로다', () => {
    expect(stripAnsi('평범한 줄')).toBe('평범한 줄')
  })
})
