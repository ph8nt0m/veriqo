import { describe, expect, it } from 'vitest'
import type { Learning } from './record.js'
import { learningSummary, renderLearningsAdded, renderLearningsBlock } from './render.js'

describe('Learnings Added 섹션', () => {
  it('없으면 빈 문자열이다 — 빈 섹션을 코멘트에 붙이지 않는다', () => {
    expect(renderLearningsAdded([])).toBe('')
  })

  it('언제부터 적용되는지 말한다', () => {
    const s = renderLearningsAdded([{ text: '에러를 삼키지 마라' }])
    expect(s).toContain('다음 리뷰부터 적용된다')
  })

  it('PR 한정이면 그 사실과 승격 조건을 말한다', () => {
    const s = renderLearningsAdded([{ text: '규약', prScopedTo: 7 }])
    expect(s).toContain('이 PR(#7)에만')
    expect(s).toContain('머지되면')
    // PR 한정인데 "다음 리뷰부터 적용"이라고 하면 거짓이다.
    expect(s).not.toContain('다음 리뷰부터 적용된다')
  })

  it('승인 대기면 며칠인지 말한다', () => {
    const s = renderLearningsAdded([{ text: '규약', pendingDays: 3 }])
    expect(s).toContain('3일 뒤')
  })

  it('파일 한정을 말한다', () => {
    expect(renderLearningsAdded([{ text: '규약', filePattern: 'src/api' }])).toContain('`src/api`')
  })

  it('가린 자격증명을 알린다 — 조용히 바꾸지 않는다', () => {
    const s = renderLearningsAdded([{ text: '규약', masked: ['GITHUB_TOKEN', 'GITHUB_TOKEN'] }])
    expect(s).toContain('자격증명을 가렸다')
    // 같은 종류를 두 번 적지 않는다
    expect(s.match(/GITHUB_TOKEN/g)).toHaveLength(1)
  })

  it('개수를 제목에 넣는다', () => {
    expect(renderLearningsAdded([{ text: 'a 규약이다' }, { text: 'b 규약이다' }])).toContain('(2)')
  })

  it('접혀 있다 — 코멘트를 길게 만들지 않는다', () => {
    const s = renderLearningsAdded([{ text: '규약' }])
    expect(s.startsWith('<details>')).toBe(true)
    expect(s).not.toContain('<details open>')
  })
})

describe('리뷰 프롬프트 블록', () => {
  const l = (text: string, filePattern?: string) => ({
    text,
    ...(filePattern ? { filePattern } : {}),
  })

  it('없으면 빈 문자열이다', () => {
    expect(renderLearningsBlock([])).toBe('')
  })

  it('path instructions 가 우선임을 적는다 — 안 적으면 모델이 임의로 고른다', () => {
    const b = renderLearningsBlock([l('에러를 삼키지 마라')])
    expect(b).toContain('path instructions 를 따른다')
  })

  it('파일 한정을 표시한다', () => {
    expect(renderLearningsBlock([l('async 를 쓴다', 'src/api')])).toContain('(`src/api`)')
  })

  it('전체 규약은 표시 없이 낸다', () => {
    expect(renderLearningsBlock([l('에러를 삼키지 마라')])).toContain('- 에러를 삼키지 마라')
  })
})

describe('요약', () => {
  const base: Learning = {
    id: 1,
    repoId: 'r',
    text: '에러를 삼키지 마라',
    scope: 'auto',
    status: 'approved',
    source: 'chat',
    prScoped: false,
    evidenceCount: 1,
    usageCount: 3,
    createdAt: 0,
    updatedAt: 0,
  }

  it('어디에 걸리는지와 사용 횟수를 담는다', () => {
    expect(learningSummary(base)).toContain('리포 전체')
    expect(learningSummary(base)).toContain('사용 3회')
  })

  it('파일 한정이면 패턴을 쓴다', () => {
    expect(learningSummary({ ...base, filePattern: 'src/api' })).toContain('src/api')
  })
})
