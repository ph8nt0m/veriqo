import { describe, expect, it } from 'vitest'
import { detectionRate, detectMissed, MIN_SAMPLE } from './missed.js'

const comment = (over: Record<string, unknown> = {}) => ({
  id: 1,
  author: 'reviewer',
  body: '여기 널 체크가 없다',
  path: 'src/a.ts',
  line: 10,
  ...over,
})

const finding = (line: number, file = 'src/a.ts') => ({
  id: `f${line}`,
  file,
  lineStart: line,
  lineEnd: line,
})

const run = (over: Record<string, unknown> = {}) =>
  detectMissed({ comments: [comment()], findings: [], selfLogin: 'veriqo-bot', ...over })

describe('미탐지 탐지', () => {
  it('사람이 짚었는데 우리가 안 짚으면 미탐지다', () => {
    const r = run()
    expect(r.missed).toHaveLength(1)
    expect(r.missed[0]?.path).toBe('src/a.ts')
  })

  it('우리도 같은 곳을 짚었으면 covered 다', () => {
    const r = run({ findings: [finding(10)] })
    expect(r.missed).toHaveLength(0)
    expect(r.covered).toBe(1)
  })

  it('몇 줄 차이는 같은 곳으로 본다 — 사람은 위아래를 짚는다', () => {
    expect(run({ findings: [finding(12)] }).covered).toBe(1)
  })

  it('멀리 떨어지면 다른 곳이다', () => {
    expect(run({ findings: [finding(99)] }).missed).toHaveLength(1)
  })

  it('다른 파일이면 다른 곳이다', () => {
    expect(run({ findings: [finding(10, 'src/b.ts')] }).missed).toHaveLength(1)
  })

  it('`./` 접두어를 같은 경로로 본다', () => {
    expect(run({ findings: [finding(10, './src/a.ts')] }).covered).toBe(1)
  })
})

describe('무엇을 세지 않는가', () => {
  it('우리 코멘트를 사람 지적으로 세지 않는다', () => {
    expect(run({ comments: [comment({ author: 'veriqo-bot' })] }).missed).toHaveLength(0)
  })

  it('다른 봇도 세지 않는다', () => {
    expect(run({ comments: [comment({ authorIsBot: true })] }).missed).toHaveLength(0)
  })

  it('답글은 새 지적이 아니다 — 우리 지적에 달린 답글까지 세면 안 된다', () => {
    expect(run({ comments: [comment({ inReplyToId: 5 })] }).missed).toHaveLength(0)
  })

  it('PR 작성자의 자기 메모는 리뷰가 아니다', () => {
    const r = run({ comments: [comment({ author: 'me' })], prAuthor: 'me' })
    expect(r.missed).toHaveLength(0)
  })

  it('파일·라인이 없으면 판정하지 않는다 — "좋은 PR 이네요"가 탐지 실패가 되면 안 된다', () => {
    const r = run({ comments: [comment({ path: undefined, line: undefined })] })
    expect(r.missed).toHaveLength(0)
    expect(r.unanchored).toBe(1)
  })

  it('라인만 없어도 판정하지 않는다', () => {
    expect(run({ comments: [comment({ line: undefined })] }).unanchored).toBe(1)
  })
})

describe('탐지율', () => {
  const many = (covered: number, missed: number) =>
    detectionRate({
      covered,
      missed: Array.from({ length: missed }, (_, i) => ({
        commentId: i,
        author: 'r',
        path: 'a.ts',
        line: i,
        excerpt: 'x',
      })),
      unanchored: 0,
    })

  it('표본이 적으면 신뢰할 수 없다고 말한다 — n=3 의 67% 는 잡음이다', () => {
    const r = many(2, 1)
    expect(r.reportable).toBe(false)
    expect(r.note).toContain('신뢰할 수 없다')
  })

  it('표본이 충분하면 표시한다', () => {
    const r = many(8, 2)
    expect(r.reportable).toBe(true)
    expect(r.percent).toBe(80)
  })

  it('최소 표본 경계', () => {
    expect(many(MIN_SAMPLE - 1, 0).reportable).toBe(false)
    expect(many(MIN_SAMPLE, 0).reportable).toBe(true)
  })

  it('판정 못 한 것을 분모에서 뺀다', () => {
    const r = detectionRate({ covered: 5, missed: [], unanchored: 100 })
    expect(r.percent).toBe(100)
    expect(r.unanchored).toBe(100)
  })

  it('휴리스틱임을 항상 말한다', () => {
    expect(many(20, 0).note).toContain('휴리스틱')
  })

  it('표본이 0이면 퍼센트를 만들지 않는다', () => {
    expect(detectionRate({ covered: 0, missed: [], unanchored: 0 }).percent).toBeUndefined()
  })
})
