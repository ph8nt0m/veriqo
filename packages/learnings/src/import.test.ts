import { describe, expect, it } from 'vitest'
import { MAX_IMPORT_LEARNINGS, parseCsv, parseLearningCsv, parseLearningFile } from './import.js'

describe('파일 임포트', () => {
  it('글머리표를 벗긴다', () => {
    const r = parseLearningFile(
      '- 에러를 삼키지 마라\n* 로그에 토큰을 넣지 마라\n1. 테스트를 지우지 마라',
    )
    expect(r.learnings.map((l) => l.text)).toEqual([
      '에러를 삼키지 마라',
      '로그에 토큰을 넣지 마라',
      '테스트를 지우지 마라',
    ])
  })

  it('제목을 규약으로 보지 않는다', () => {
    const r = parseLearningFile('# 코딩 표준\n\n- 에러를 삼키지 마라')
    expect(r.learnings).toHaveLength(1)
  })

  it('코드 펜스 안은 예시다 — 규약이 아니다', () => {
    const r = parseLearningFile('```ts\nconst x = someVeryLongExample()\n```\n- 에러를 삼키지 마라')
    expect(r.learnings).toHaveLength(1)
  })

  it('짧은 줄을 조용히 버리지 않는다', () => {
    const r = parseLearningFile('- 짧다\n- 에러를 삼키지 마라')
    expect(r.learnings).toHaveLength(1)
    expect(r.skipped[0]?.reason).toContain('짧아')
    expect(r.skipped[0]?.line).toBe(1)
  })

  it('문단은 나누라고 말한다', () => {
    const r = parseLearningFile(`- ${'가'.repeat(600)}`)
    expect(r.learnings).toHaveLength(0)
    expect(r.skipped[0]?.reason).toContain('나눠라')
  })

  it('자격증명을 마스킹한다', () => {
    const r = parseLearningFile('- 배포에는 ghp_abcdefghijklmnopqrstuvwxyz0123456789 를 쓴다')
    expect(r.learnings[0]?.text).toContain('***REDACTED_GITHUB_TOKEN***')
    expect(r.learnings[0]?.masked).toContain('GITHUB_TOKEN')
  })

  it('표 구분선을 건너뛴다', () => {
    const r = parseLearningFile('| 규칙 | 설명 |\n|---|---|\n- 에러를 삼키지 마라')
    expect(r.learnings.every((l) => !/^[|:\-\s]+$/.test(l.text))).toBe(true)
  })

  it('상한을 넘으면 그 사실을 말한다', () => {
    const many = Array.from(
      { length: MAX_IMPORT_LEARNINGS + 3 },
      (_, i) => `- 규약 번호 ${i} 입니다`,
    )
    const r = parseLearningFile(many.join('\n'))
    expect(r.learnings).toHaveLength(MAX_IMPORT_LEARNINGS)
    expect(r.skipped).toHaveLength(3)
  })
})

describe('CSV 파서', () => {
  it('따옴표 안의 쉼표를 살린다 — 문장이 잘리면 안 된다', () => {
    expect(parseCsv('"가, 나",다')).toEqual([['가, 나', '다']])
  })

  it('이스케이프된 따옴표', () => {
    expect(parseCsv('"그는 ""안 된다"" 고 했다"')).toEqual([['그는 "안 된다" 고 했다']])
  })

  it('따옴표 안의 줄바꿈', () => {
    expect(parseCsv('"한 줄\n두 줄",x')).toEqual([['한 줄\n두 줄', 'x']])
  })

  it('CRLF 를 처리한다', () => {
    expect(parseCsv('a,b\r\nc,d')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ])
  })

  it('빈 줄은 행이 아니다', () => {
    expect(parseCsv('a,b\n\nc,d')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ])
  })

  it('따옴표가 안 닫혀도 마지막 필드를 버리지 않는다', () => {
    expect(parseCsv('a,"열린 값')).toEqual([['a', '열린 값']])
  })
})

describe('CSV 임포트', () => {
  it('헤더로 열을 찾는다', () => {
    const r = parseLearningCsv('text,path\n에러를 삼키지 마라,src/api')
    expect(r.learnings[0]?.text).toBe('에러를 삼키지 마라')
    expect(r.learnings[0]?.filePattern).toBe('src/api')
  })

  it('헤더 별칭을 받는다', () => {
    expect(parseLearningCsv('learning\n에러를 삼키지 마라').learnings).toHaveLength(1)
    expect(parseLearningCsv('rule\n에러를 삼키지 마라').learnings).toHaveLength(1)
  })

  it('헤더가 없으면 첫 열이 텍스트다', () => {
    const r = parseLearningCsv('에러를 삼키지 마라,src/api')
    expect(r.learnings[0]?.text).toBe('에러를 삼키지 마라')
    expect(r.learnings[0]?.filePattern).toBe('src/api')
  })

  it('파일 패턴을 정규화한다', () => {
    const r = parseLearningCsv('text,path\n에러를 삼키지 마라,./src\\api')
    expect(r.learnings[0]?.filePattern).toBe('src/api')
  })

  it('빈 텍스트 열을 조용히 버리지 않는다', () => {
    const r = parseLearningCsv('text,path\n,src/api\n에러를 삼키지 마라,x')
    expect(r.learnings).toHaveLength(1)
    expect(r.skipped[0]?.reason).toContain('비어 있다')
  })

  it('자격증명을 마스킹한다', () => {
    const r = parseLearningCsv('text\n키는 sk-ant-abcdefghijklmnopqrstuvwxyz 를 쓴다')
    expect(r.learnings[0]?.text).toContain('***REDACTED_ANTHROPIC_KEY***')
  })

  it('빈 파일은 빈 결과다', () => {
    expect(parseLearningCsv('')).toEqual({ learnings: [], skipped: [] })
  })
})
