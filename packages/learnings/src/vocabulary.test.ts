import { describe, expect, it } from 'vitest'
import {
  buildVocabPrompt,
  MAX_VOCABULARY,
  MIN_REPEATS,
  parseVocabulary,
  proposePathInstructions,
  renderProposals,
  renderProposalYaml,
  renderVocabulary,
} from './vocabulary.js'

describe('용어집 파싱', () => {
  const term = (over: Record<string, unknown> = {}) => ({
    term: 'patchId',
    meaning: '정규화된 diff 의 안정 해시',
    ...over,
  })

  it('정상 출력을 받는다', () => {
    expect(parseVocabulary({ terms: [term()] }).terms).toHaveLength(1)
  })

  it('용어 하나가 깨져도 나머지를 쓴다 — 49개도 쓸모가 있다', () => {
    const r = parseVocabulary({ terms: [term(), { term: 'x' }] })
    expect(r.terms).toHaveLength(1)
    expect(r.rejected).toBe(1)
  })

  it('상한을 넘기지 않는다', () => {
    const many = Array.from({ length: MAX_VOCABULARY + 10 }, (_, i) => term({ term: `t${i}` }))
    expect(parseVocabulary({ terms: many }).terms.length).toBeLessThanOrEqual(MAX_VOCABULARY)
  })

  it('구조가 깨지면 빈 결과다', () => {
    expect(parseVocabulary({ nope: 1 }).terms).toEqual([])
  })
})

describe('용어집 렌더', () => {
  it('이름 순으로 정렬한다 — 재생성마다 diff 가 생기면 안 된다', () => {
    const m = renderVocabulary([
      { term: 'zeta', meaning: '마지막 글자다' },
      { term: 'alpha', meaning: '첫 글자다' },
    ])
    expect(m.indexOf('alpha')).toBeLessThan(m.indexOf('zeta'))
  })

  it('본 파일을 적는다', () => {
    expect(renderVocabulary([{ term: 'x', meaning: '뜻', seenIn: ['a.ts'] }])).toContain('`a.ts`')
  })

  it('비어 있으면 그 사실을 말한다 — 빈 파일을 만들지 않는다', () => {
    expect(renderVocabulary([])).toContain('찾지 못했다')
  })

  it('마커를 남긴다', () => {
    expect(renderVocabulary([])).toContain('veriqo:vocabulary:v1')
  })
})

describe('용어집 프롬프트', () => {
  it('일반 용어를 넣지 말라고 적는다', () => {
    const p = buildVocabPrompt({})
    expect(p).toContain('일반 프로그래밍 용어를 넣지 마라')
    expect(p).toContain('async')
  })

  it('틀린 용어집이 없는 것보다 나쁘다고 적는다', () => {
    expect(buildVocabPrompt({})).toContain('없는 것보다 나쁘다')
  })

  it('실제로 본 파일을 요구한다', () => {
    expect(buildVocabPrompt({})).toContain('실제로 본 파일')
  })
})

describe('path instruction 제안', () => {
  const sample = (file: string, category = 'security and privacy') => ({
    file,
    summary: `${file} 의 지적`,
    category,
  })

  it('같은 디렉터리·같은 종류가 반복되면 제안한다', () => {
    const p = proposePathInstructions([
      sample('src/api/a.ts'),
      sample('src/api/b.ts'),
      sample('src/api/c.ts'),
    ])
    expect(p).toHaveLength(1)
    expect(p[0]?.path).toBe('src/api/**')
    expect(p[0]?.count).toBe(3)
  })

  it('한두 번은 패턴이 아니다', () => {
    expect(proposePathInstructions([sample('src/api/a.ts'), sample('src/api/b.ts')])).toEqual([])
  })

  it('종류가 다르면 묶지 않는다', () => {
    const p = proposePathInstructions([
      sample('src/api/a.ts', 'security and privacy'),
      sample('src/api/b.ts', 'functional correctness'),
      sample('src/api/c.ts', 'performance and scalability'),
    ])
    expect(p).toEqual([])
  })

  it('루트 파일은 제안하지 않는다 — `**` 가 전 리포가 된다', () => {
    const p = proposePathInstructions([sample('a.ts'), sample('b.ts'), sample('c.ts')])
    expect(p).toEqual([])
  })

  it('예시를 3개까지만 넣는다 — PR 본문이 지적 덤프가 되면 안 된다', () => {
    const many = Array.from({ length: 10 }, (_, i) => sample(`src/api/f${i}.ts`))
    expect(proposePathInstructions(many)[0]?.examples).toHaveLength(3)
  })

  it('반복이 많은 것부터 낸다', () => {
    const p = proposePathInstructions([
      ...Array.from({ length: 3 }, (_, i) => sample(`src/a/f${i}.ts`)),
      ...Array.from({ length: 5 }, (_, i) => sample(`src/b/f${i}.ts`)),
    ])
    expect(p[0]?.path).toBe('src/b/**')
  })

  it('순서가 결정론적이다', () => {
    const s = Array.from({ length: 3 }, (_, i) => sample(`src/api/f${i}.ts`))
    expect(proposePathInstructions(s)).toEqual(proposePathInstructions(s))
  })
})

describe('제안 렌더', () => {
  const proposals = [
    { path: 'src/api/**', count: 4, examples: ['지적 1'], category: 'security and privacy' },
  ]

  it('적용이 아니라 제안임을 말한다', () => {
    const m = renderProposals(proposals, 7)
    expect(m).toContain('아직 적용되지 않았다')
    expect(m).toContain('머지해야')
  })

  it('비어 있으면 최소 반복 수를 말한다', () => {
    expect(renderProposals([], 7)).toContain(String(MIN_REPEATS))
  })

  it('YAML 조각을 만든다', () => {
    const y = renderProposalYaml(proposals)
    expect(y).toContain('path_instructions')
    expect(y).toContain('src/api/**')
    // 초안임을 YAML 안에도 적는다 — 복사해 붙이는 사람이 볼 곳이다.
    expect(y).toContain('제안 초안')
  })

  it('비어 있으면 빈 YAML 을 만들지 않는다', () => {
    expect(renderProposalYaml([])).toBe('')
  })
})
