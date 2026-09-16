import { describe, expect, it } from 'vitest'
import { buildChatPrompt, parseChatOutput } from './extract.js'

describe('채팅 출력 파싱', () => {
  it('정상 출력을 그대로 받는다', () => {
    const r = parseChatOutput({
      reply: '네, 확인했습니다.',
      learnings: [{ text: '에러를 삼키지 마라', rationale: '사용자가 규약으로 말했다' }],
    })
    expect(r.rejected).toEqual([])
    expect(r.answer.learnings).toHaveLength(1)
  })

  it('learning 이 없는 것이 정상이다 — 질문은 규약이 아니다', () => {
    const r = parseChatOutput({ reply: '이 함수는 세션을 만듭니다.', learnings: [] })
    expect(r.answer.learnings).toEqual([])
    expect(r.rejected).toEqual([])
  })

  it('learning 하나가 깨져도 답변은 살린다 — 아무 응답도 못 받으면 안 된다', () => {
    const r = parseChatOutput({
      reply: '확인했습니다.',
      learnings: [{ text: '에러를 삼키지 마라', rationale: 'ok' }, { text: '짧음' }],
    })
    expect(r.answer.reply).toBe('확인했습니다.')
    expect(r.answer.learnings).toHaveLength(1)
    expect(r.rejected).toHaveLength(1)
  })

  it('reply 가 없으면 살릴 것이 없다', () => {
    const r = parseChatOutput({ learnings: [] })
    expect(r.answer.reply).toBe('')
    expect(r.rejected).toHaveLength(1)
  })

  it('learnings 가 배열이 아니면 빈 배열로 둔다', () => {
    const r = parseChatOutput({ reply: 'x', learnings: 'nope' })
    expect(r.answer.learnings).toEqual([])
  })

  it('알 수 없는 필드를 거절한다 — 스키마 밖은 통과시키지 않는다', () => {
    const r = parseChatOutput({
      reply: 'x',
      learnings: [{ text: '에러를 삼키지 마라', rationale: 'ok', autoApprove: true }],
    })
    expect(r.answer.learnings).toHaveLength(0)
    expect(r.rejected).toHaveLength(1)
  })

  it('파일 패턴은 선택이다', () => {
    const r = parseChatOutput({
      reply: 'x',
      learnings: [{ text: '여기선 async 를 쓴다', filePattern: 'src/api', rationale: 'ok' }],
    })
    expect(r.answer.learnings[0]?.filePattern).toBe('src/api')
  })
})

describe('채팅 프롬프트', () => {
  const base = { comment: '에러 삼키지 마', prTitle: '로그인', prNumber: 7 }

  it('읽기 전용임을 말한다 — 고쳐 달라고 해도 고치지 않는다', () => {
    const p = buildChatPrompt(base)
    expect(p).toContain('읽기 전용')
    expect(p).toContain('autofix')
  })

  it('빈 배열이 정상임을 말한다 — 억지로 만들면 지식 베이스가 쓰레기로 찬다', () => {
    expect(buildChatPrompt(base)).toContain('빈 배열')
  })

  it('스레드 답글이면 어느 지적인지 넣는다', () => {
    const p = buildChatPrompt({
      ...base,
      aboutFinding: { file: 'a.ts', lineStart: 3, summary: '토큰 비교가 상수 시간이 아니다' },
    })
    expect(p).toContain('a.ts:3')
    expect(p).toContain('상수 시간')
  })

  it('이미 있는 규약을 넣어 중복을 막는다', () => {
    const p = buildChatPrompt({ ...base, existing: ['에러를 삼키지 마라'] })
    expect(p).toContain('## 이미 있는 규약')
    expect(p).toContain('- 에러를 삼키지 마라')
  })

  it('규약이 없으면 그 섹션을 만들지 않는다', () => {
    expect(buildChatPrompt({ ...base, existing: [] })).not.toContain('## 이미 있는 규약')
  })

  it('사용자 코멘트를 마지막에 둔다', () => {
    const p = buildChatPrompt(base)
    expect(p.indexOf('## 사용자 코멘트')).toBeGreaterThan(p.indexOf('## learning 판단'))
  })
})
