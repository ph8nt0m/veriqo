import { describe, expect, it } from 'vitest'
import { buildIndex, DUPLICATE_RATIO, partitionHits, search, tokenize } from './similarity.js'

describe('토큰화', () => {
  it('라틴은 단어 단위다', () => {
    expect(tokenize('error reporting')).toEqual(['error', 'reporting'])
  })

  it('대소문자를 무시한다', () => {
    expect(tokenize('Error')).toEqual(['error'])
  })

  it('한국어를 bigram 으로 자른다 — 공백 분리만 쓰면 전부 토큰 하나가 된다', () => {
    expect(tokenize('토큰')).toEqual(['토큰'])
    expect(tokenize('세션토큰')).toEqual(['세션', '션토', '토큰'])
  })

  it('한 글자 조사를 토큰으로 만들지 않는다 — 거의 모든 문서에 나타난다', () => {
    // `이`·`다` 같은 한 글자가 토큰이면 어휘가 안 겹치는 문서끼리도 점수가 붙는다.
    expect(tokenize('토큰이다')).not.toContain('이')
    expect(tokenize('토큰이다')).not.toContain('다')
  })

  it('한 글자 단어는 그대로 쓴다 — bigram 을 만들 수 없다', () => {
    expect(tokenize('키')).toEqual(['키'])
  })

  it('구두점을 버린다', () => {
    expect(tokenize('a, b.')).toEqual(['a', 'b'])
  })

  it('빈 입력은 빈 배열이다', () => {
    expect(tokenize('')).toEqual([])
    expect(tokenize('!!!')).toEqual([])
  })
})

describe('BM25 검색', () => {
  const docs = [
    { id: '1', text: '세션 토큰을 상수 시간으로 비교한다' },
    { id: '2', text: '로그인 폼의 검증 로직' },
    { id: '3', text: '토큰 만료 시간을 늘린다' },
  ]
  const index = buildIndex(docs)

  it('겹치는 어휘가 많은 것을 위로 올린다', () => {
    const hits = search(index, '세션 토큰 비교')
    expect(hits[0]?.id).toBe('1')
  })

  it('안 겹치면 결과에 없다', () => {
    expect(search(index, 'kubernetes 배포').map((h) => h.id)).toEqual([])
  })

  it('빈 질의는 빈 결과다', () => {
    expect(search(index, '')).toEqual([])
  })

  it('빈 인덱스는 빈 결과다', () => {
    expect(search(buildIndex([]), '토큰')).toEqual([])
  })

  it('순서가 결정론적이다 — 같은 질의에 같은 순위', () => {
    expect(search(index, '토큰')).toEqual(search(index, '토큰'))
  })

  it('limit 를 지킨다', () => {
    expect(search(index, '토큰', 1)).toHaveLength(1)
  })

  it('영어도 찾는다', () => {
    const i = buildIndex([
      { id: 'a', text: 'timing safe comparison of session tokens' },
      { id: 'b', text: 'database migration script' },
    ])
    expect(search(i, 'session token comparison')[0]?.id).toBe('a')
  })

  it('흔한 토큰의 가중치가 낮다 — 모든 문서에 있으면 변별력이 없다', () => {
    const i = buildIndex([
      { id: 'a', text: 'token token token 고유어휘' },
      { id: 'b', text: 'token 다른내용' },
      { id: 'c', text: 'token 또다른내용' },
    ])
    // `token` 은 전부에 있으므로 `고유어휘` 가 순위를 정해야 한다.
    expect(search(i, '고유어휘')[0]?.id).toBe('a')
  })
})

describe('중복 후보 판정', () => {
  it('1등에 가까운 것을 중복 후보로 본다', () => {
    const r = partitionHits([
      { id: 'a', score: 10 },
      { id: 'b', score: 9 },
      { id: 'c', score: 2 },
    ])
    expect(r.duplicates.map((h) => h.id)).toEqual(['a', 'b'])
    expect(r.related.map((h) => h.id)).toEqual(['c'])
  })

  it('점수가 낮으면 1등도 중복이 아니다 — 아무것도 안 비슷해도 1등은 있다', () => {
    const r = partitionHits([{ id: 'a', score: 0.3 }])
    expect(r.duplicates).toEqual([])
    expect(r.related).toHaveLength(1)
  })

  it('비어 있으면 둘 다 비어 있다', () => {
    expect(partitionHits([])).toEqual({ duplicates: [], related: [] })
  })

  it('비율 임계를 쓴다 — 절대 임계는 코퍼스마다 뜻이 달라진다', () => {
    const r = partitionHits([
      { id: 'a', score: 100 },
      { id: 'b', score: 100 * DUPLICATE_RATIO },
      { id: 'c', score: 100 * DUPLICATE_RATIO - 0.01 },
    ])
    expect(r.duplicates.map((h) => h.id)).toEqual(['a', 'b'])
  })
})
