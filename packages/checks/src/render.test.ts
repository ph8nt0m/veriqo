import { describe, expect, it } from 'vitest'
import {
  blockingChecks,
  hasMore,
  needsAttention,
  preview,
  renderChecks,
  summarize,
} from './render.js'
import type { CheckResult } from './types.js'

const r = (over: Partial<CheckResult> = {}): CheckResult => ({
  name: 'title',
  objective: '제목이 변경을 반영한다',
  status: 'passed',
  explanation: '제목이 diff 와 일치한다',
  ...over,
})

describe('프리뷰', () => {
  it('줄바꿈을 편다 — 표 셀을 깨뜨린다', () => {
    expect(preview('a\n  b')).toBe('a b')
  })

  it('길면 자르고 말줄임을 붙인다', () => {
    const out = preview('x'.repeat(200), 20)
    expect(out).toHaveLength(20)
    expect(out.endsWith('…')).toBe(true)
  })

  it('짧으면 그대로 둔다', () => {
    expect(preview('짧다')).toBe('짧다')
  })
})

describe('주의가 필요한 상태', () => {
  it('passed 만 통과 테이블로 간다', () => {
    expect(needsAttention('passed')).toBe(false)
    for (const s of ['error', 'warning', 'inconclusive'] as const) {
      expect(needsAttention(s), s).toBe(true)
    }
  })

  it('inconclusive 를 접어 숨기지 않는다', () => {
    // 통과 테이블에 넣으면 "검사했고 괜찮았다"로 읽힌다.
    const out = renderChecks([r({ status: 'inconclusive' })])
    expect(out).toContain('확인 필요')
    expect(out.indexOf('확인 필요')).toBeLessThan(out.indexOf('<details>') + 1e9)
  })
})

describe('렌더', () => {
  it('체크가 없으면 아무것도 그리지 않는다', () => {
    expect(renderChecks([])).toBe('')
  })

  it('실패는 드러내고 통과는 접는다', () => {
    const out = renderChecks([r({ status: 'error', name: 'docstrings' }), r()])
    expect(out).toContain('확인 필요 1건')
    expect(out).toContain('<summary>통과한 체크 1건</summary>')
  })

  it('네 열을 모두 그린다', () => {
    const out = renderChecks([r({ status: 'error', resolution: '제목을 고치라' })])
    expect(out).toContain('| Objective | Status | Explanation | Resolution |')
    expect(out).toContain('제목을 고치라')
  })

  it('배지로 상태를 구분한다', () => {
    expect(renderChecks([r({ status: 'error' })])).toContain('❌ Error')
    expect(renderChecks([r({ status: 'warning' })])).toContain('⚠️ Warning')
    expect(renderChecks([r({ status: 'inconclusive' })])).toContain('❓ Inconclusive')
    expect(renderChecks([r()])).toContain('✅ Passed')
  })

  it('파이프를 이스케이프한다 — 안 하면 열이 밀린다', () => {
    const out = renderChecks([r({ status: 'error', explanation: 'a | b' })])
    expect(out).toContain('a \\| b')
  })

  it('무시해도 결과를 지우지 않고 태그만 붙인다', () => {
    // 지우면 왜 언블록됐는지 나중에 알 수 없다.
    const out = renderChecks([r({ status: 'error', ignored: true })])
    expect(out).toContain('❌ Error')
    expect(out).toContain('`[IGNORED]`')
  })

  it('실패가 있을 때만 무시 체크박스를 그린다', () => {
    expect(renderChecks([r({ status: 'error' })], { showIgnoreBox: true })).toContain(
      '- [ ] **Ignore failed checks**',
    )
    expect(renderChecks([r()], { showIgnoreBox: true })).not.toContain('Ignore failed checks')
  })

  it('이미 무시했으면 체크박스가 켜져 있다', () => {
    const out = renderChecks([r({ status: 'error' })], {
      showIgnoreBox: true,
      ignoreChecked: true,
    })
    expect(out).toContain('- [x] **Ignore failed checks**')
  })

  it('요청된 리뷰어만 가능하면 그렇게 알린다', () => {
    const out = renderChecks([r({ status: 'error' })], {
      showIgnoreBox: true,
      requestedReviewersOnly: true,
    })
    expect(out).toContain('요청된 리뷰어만')
    expect(out).toContain('작성자는 제외')
  })

  it('긴 설명을 Full details 로 보낸다', () => {
    const long = `${'가'.repeat(300)}\n두 번째 줄`
    const out = renderChecks([r({ status: 'error', explanation: long })])
    expect(out).toContain('<summary>Full details</summary>')
    expect(out).toContain('두 번째 줄')
    // 표에는 프리뷰만 있다
    expect(out).toContain('…')
  })

  it('짧으면 Full details 를 만들지 않는다', () => {
    expect(renderChecks([r()])).not.toContain('Full details')
  })

  it('Full details 에도 IGNORED 를 남긴다', () => {
    const out = renderChecks([
      r({ status: 'error', ignored: true, explanation: `${'가'.repeat(300)}\nx` }),
    ])
    expect(out).toContain('#### title `[IGNORED]`')
  })
})

describe('hasMore', () => {
  it('줄바꿈이 있으면 더 있다', () => {
    expect(hasMore(r({ explanation: 'a\nb' }))).toBe(true)
  })

  it('길면 더 있다', () => {
    expect(hasMore(r({ explanation: '가'.repeat(300) }))).toBe(true)
  })

  it('긴 resolution 도 센다', () => {
    expect(hasMore(r({ resolution: '가'.repeat(300) }))).toBe(true)
  })

  it('짧고 한 줄이면 없다', () => {
    expect(hasMore(r())).toBe(false)
  })
})

describe('차단 판정', () => {
  it('error 만 막는다', () => {
    const results = [
      r({ name: 'a', status: 'error' }),
      r({ name: 'b', status: 'warning' }),
      r({ name: 'c', status: 'inconclusive' }),
    ]
    expect(blockingChecks(results).map((x) => x.name)).toEqual(['a'])
  })

  it('무시된 것은 세지 않는다 — 그것이 체크박스의 존재 이유다', () => {
    expect(blockingChecks([r({ status: 'error', ignored: true })])).toEqual([])
  })
})

describe('요약', () => {
  it('상태별 개수를 심각한 것부터 쓴다', () => {
    const out = summarize([
      r({ status: 'passed' }),
      r({ status: 'error' }),
      r({ status: 'warning' }),
    ])
    expect(out.indexOf('Error')).toBeLessThan(out.indexOf('Warning'))
    expect(out.indexOf('Warning')).toBeLessThan(out.indexOf('Passed'))
  })

  it('없으면 없다고 쓴다', () => {
    expect(summarize([])).toBe('체크 없음')
  })
})
