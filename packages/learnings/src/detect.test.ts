import { describe, expect, it } from 'vitest'
import { judgeAcceptance } from './acceptance.js'
import { detectAddressed, signalsFrom } from './detect.js'

const p = (id: string, fp: string, file: string) => ({ findingId: id, fingerprint: fp, file })

describe('다음 리뷰 확인', () => {
  it('같은 지적이 다시 나오면 안 고쳐진 것이다', () => {
    const r = detectAddressed({
      prior: [p('f1', 'x', 'a.ts')],
      current: ['x'],
      reviewedFiles: ['a.ts'],
    })
    expect(r[0]?.verified).toBe(false)
  })

  it('파일이 바뀌었고 지적이 사라졌으면 고쳐진 것이다', () => {
    const r = detectAddressed({
      prior: [p('f1', 'x', 'a.ts')],
      current: [],
      reviewedFiles: ['a.ts'],
    })
    expect(r[0]?.verified).toBe(true)
  })

  it('안 본 파일은 판정하지 않는다 — 손대지 않은 지적을 수락으로 세면 안 된다', () => {
    const r = detectAddressed({
      prior: [p('f1', 'x', 'a.ts')],
      current: [],
      reviewedFiles: ['b.ts'],
    })
    expect(r[0]?.verified).toBeUndefined()
    expect(r[0]?.why).toContain('판정하지 못했다')
  })

  it('여러 지적을 각각 판정한다', () => {
    const r = detectAddressed({
      prior: [p('f1', 'x', 'a.ts'), p('f2', 'y', 'a.ts'), p('f3', 'z', 'c.ts')],
      current: ['x'],
      reviewedFiles: ['a.ts'],
    })
    expect(r.map((v) => v.verified)).toEqual([false, true, undefined])
  })
})

describe('신호 합치기', () => {
  it('코드 확인만 있으면 직접 고친 것이다 — IDE 에서 고친 사람을 잃으면 안 된다', () => {
    const s = signalsFrom({ verified: true, kinds: [] })
    expect(s.manuallyFixed).toBe(true)
    expect(judgeAcceptance(s).verdict).toBe('accepted')
  })

  it('제안 적용 기록이 있으면 그쪽으로 센다', () => {
    const s = signalsFrom({ verified: true, kinds: ['accepted_suggestion'] })
    expect(s.manuallyFixed).toBeUndefined()
    const j = judgeAcceptance(s)
    expect(j.verdict === 'accepted' && j.rule).toBe('suggestion_applied')
  })

  it('AI 수정 기록도 직접 수정으로 세지 않는다', () => {
    expect(
      signalsFrom({ verified: true, kinds: ['accepted_ai_fix'] }).manuallyFixed,
    ).toBeUndefined()
  })

  it('resolve 명령은 수락이 아니다', () => {
    const j = judgeAcceptance(signalsFrom({ verified: undefined, kinds: ['resolved_command'] }))
    expect(j.verdict).toBe('not_accepted')
    expect(j.verdict === 'not_accepted' && j.rule).toBe('resolve_command')
  })

  it('판정 못 한 채 아무 기록도 없으면 보류다', () => {
    // 무시로 세면 손대지 않은 파일의 지적이 전부 "무시됨"이 된다.
    const j = judgeAcceptance(signalsFrom({ verified: undefined, kinds: [] }))
    expect(j.verdict).toBe('not_accepted')
    expect(j.verdict === 'not_accepted' && j.rule).toBe('ignored')
  })

  it('고쳤다는 기록이 있는데 코드가 그대로면 수락이 아니다', () => {
    const j = judgeAcceptance(signalsFrom({ verified: false, kinds: ['accepted_ai_fix'] }))
    expect(j.verdict).toBe('not_accepted')
    expect(j.why).toContain('확인하지 못했다')
  })

  it('verified 가 없으면 그 키를 아예 넣지 않는다 — false 와 구분된다', () => {
    expect('verifiedInNextReview' in signalsFrom({ verified: undefined, kinds: [] })).toBe(false)
  })
})
