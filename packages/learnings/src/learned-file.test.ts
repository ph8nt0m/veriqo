import { describe, expect, it } from 'vitest'
import { needsWrite, renderLearnedFile } from './learned-file.js'
import type { Learning } from './record.js'

const l = (over: Partial<Learning> = {}): Learning => ({
  id: 1,
  repoId: 'r',
  text: '에러를 삼키지 마라',
  scope: 'auto',
  status: 'approved',
  source: 'chat',
  prScoped: false,
  evidenceCount: 1,
  usageCount: 0,
  createdAt: 0,
  updatedAt: 0,
  ...over,
})

describe('learned.md', () => {
  it('사본이라는 사실을 적는다 — 여기를 고치고 왜 안 되는지 찾게 두면 안 된다', () => {
    const f = renderLearnedFile([l()])
    expect(f).toContain('생성물이다')
    expect(f).toContain('정본은 Veriqo 의 DB')
  })

  it('승인된 것만 쓴다 — 제안이 섞이면 무엇이 규약인지 알 수 없다', () => {
    const f = renderLearnedFile([l({ id: 1 }), l({ id: 2, text: '대기 중', status: 'pending' })])
    expect(f).toContain('에러를 삼키지 마라')
    expect(f).not.toContain('대기 중')
  })

  it('거부된 것도 쓰지 않는다', () => {
    expect(renderLearnedFile([l({ text: '거부됨', status: 'rejected' })])).not.toContain('거부됨')
  })

  it('비어 있으면 그렇게 말한다', () => {
    expect(renderLearnedFile([])).toContain('아직 승인된 규약이 없다')
  })

  it('경로별을 따로 묶는다', () => {
    const f = renderLearnedFile([
      l({ id: 1 }),
      l({ id: 2, text: 'API 규약', filePattern: 'src/api' }),
    ])
    expect(f).toContain('## 리포 전체')
    expect(f).toContain('## 경로별')
    expect(f).toContain('### `src/api`')
  })

  it('타임스탬프를 기본으로 넣지 않는다 — 매 실행마다 diff 가 생긴다', () => {
    expect(renderLearnedFile([l()])).toBe(renderLearnedFile([l()]))
    expect(renderLearnedFile([l()])).not.toContain('생성:')
  })

  it('요청하면 타임스탬프를 넣는다', () => {
    expect(renderLearnedFile([l()], { generatedAt: '2026-09-16' })).toContain('2026-09-16')
  })

  it('정렬이 결정론적이다 — DB 순회 순서로 diff 가 생기면 안 된다', () => {
    const a = renderLearnedFile([
      l({ id: 2, text: 'B 규약이다' }),
      l({ id: 1, text: 'A 규약이다' }),
    ])
    const b = renderLearnedFile([
      l({ id: 1, text: 'A 규약이다' }),
      l({ id: 2, text: 'B 규약이다' }),
    ])
    expect(a).toBe(b)
    expect(a.indexOf('A 규약이다')).toBeLessThan(a.indexOf('B 규약이다'))
  })

  it('경로 묶음도 정렬한다', () => {
    const f = renderLearnedFile([
      l({ id: 1, text: 'z 규약이다', filePattern: 'z/' }),
      l({ id: 2, text: 'a 규약이다', filePattern: 'a/' }),
    ])
    expect(f.indexOf('`a/`')).toBeLessThan(f.indexOf('`z/`'))
  })
})

describe('쓰기 판단', () => {
  it('같으면 쓰지 않는다 — 워킹 트리가 더러워지면 Finishing Touches 가 거부한다', () => {
    expect(needsWrite('a\n', 'a')).toBe(false)
  })

  it('다르면 쓴다', () => {
    expect(needsWrite('a', 'b')).toBe(true)
  })

  it('파일이 없으면 쓴다', () => {
    expect(needsWrite(undefined, 'a')).toBe(true)
  })
})
