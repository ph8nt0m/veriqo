import { describe, expect, it } from 'vitest'
import {
  type ActionOutcome,
  type ActionSelection,
  applySkip,
  isRecipePr,
  MAX_ACTIONS,
  type PostMergeAction,
  recipeBranch,
  recipeTitle,
  renderOutcomes,
  renderSelections,
  shouldRunActions,
  validateActions,
} from './post-merge.js'

const action = (over: Partial<PostMergeAction> = {}): PostMergeAction => ({
  name: '릴리스 노트',
  prompt: '변경을 CHANGELOG 에 추가하라',
  ...over,
})

const sel = (over: Partial<ActionSelection> = {}): ActionSelection => ({
  name: '릴리스 노트',
  applicable: true,
  reason: '변경이 사용자에게 보인다',
  ...over,
})

describe('설정 검증', () => {
  it('올바르면 문제가 없다', () => {
    expect(validateActions([action()])).toEqual([])
  })

  it('5개를 넘으면 막는다', () => {
    const many = Array.from({ length: MAX_ACTIONS + 1 }, (_, i) => action({ name: `a${i}` }))
    expect(validateActions(many)[0]?.problem).toContain('최대 5개')
  })

  it('대소문자만 다른 이름을 겹치는 것으로 본다', () => {
    // `--name "A"` 가 정확 일치로 고르는데, 둘이 있으면 어느 것을 건너뛰었는지
    // 알 수 없다.
    const issues = validateActions([action({ name: 'Notes' }), action({ name: 'notes' })])
    expect(issues.some((i) => i.problem.includes('겹친다'))).toBe(true)
  })

  it('긴 이름·지시문을 막는다', () => {
    expect(validateActions([action({ name: 'x'.repeat(101) })])[0]?.problem).toContain('100자')
    expect(validateActions([action({ prompt: 'x'.repeat(10_001) })])[0]?.problem).toContain(
      '10000자',
    )
  })

  it('빈 값을 막는다', () => {
    expect(validateActions([action({ name: ' ', prompt: ' ' })])).toHaveLength(2)
  })
})

describe('실행 판정', () => {
  it('기본 브랜치 머지에서만 돈다', () => {
    expect(shouldRunActions({ targetBranch: 'main', defaultBranch: 'main', prTitle: 'x' })).toEqual(
      { run: true },
    )
  })

  it('다른 브랜치 머지는 트리거하지 않는다', () => {
    // feature → feature 마다 돌면 액션이 수십 번 돈다.
    const d = shouldRunActions({
      targetBranch: 'develop',
      defaultBranch: 'main',
      prTitle: 'x',
    })
    expect(d.run).toBe(false)
    expect(d.run === false && d.reason).toContain('main')
  })

  it('후속 PR 머지에서 재귀하지 않는다', () => {
    // 지시문에 "돌지 마라"를 쓰게 하지 않는다 — 재귀는 확률로 막을 문제가 아니다.
    const d = shouldRunActions({
      targetBranch: 'main',
      defaultBranch: 'main',
      prTitle: recipeTitle('릴리스 노트'),
    })
    expect(d.run).toBe(false)
    expect(d.run === false && d.reason).toContain('재귀')
  })

  it('앞 공백이 있어도 후속 PR 로 알아본다', () => {
    expect(isRecipePr(`  ${recipeTitle('a')}`)).toBe(true)
  })

  it('평범한 제목은 후속 PR 이 아니다', () => {
    expect(isRecipePr('fix: 오타')).toBe(false)
  })
})

describe('후속 PR 브랜치', () => {
  it('액션별 접미어를 붙인다 — 같으면 서로 덮어쓴다', () => {
    const a = recipeBranch('abc123', '릴리스 노트')
    const b = recipeBranch('abc123', 'Slack 알림')
    expect(a).not.toBe(b)
    expect(a.startsWith('veriqo/post-merge/abc123-')).toBe(true)
  })

  it('특수문자를 브랜치에 쓸 수 있게 바꾼다', () => {
    expect(recipeBranch('x', 'A/B: 테스트!')).toBe('veriqo/post-merge/x-a-b-테스트')
  })

  it('이름이 전부 특수문자면 대체 이름을 쓴다', () => {
    expect(recipeBranch('x', '///')).toBe('veriqo/post-merge/x-action')
  })
})

describe('체크박스 렌더', () => {
  it('해당하는 것만 체크한다', () => {
    const out = renderSelections([sel(), sel({ name: '다른 것', applicable: false })])
    expect(out).toContain('- [x] **릴리스 노트**')
    expect(out).toContain('- [ ] **다른 것**')
  })

  it('판정할 수 없으면 미체크로 남긴다 — 기본이 "안 함" 이어야 한다', () => {
    const out = renderSelections([
      sel({ applicable: false, reason: '해당 여부를 판정하지 못했다' }),
    ])
    expect(out).toContain('- [ ]')
    expect(out).toContain('판정하지 못했다')
  })

  it('건너뛴 것에 태그를 붙인다', () => {
    const out = renderSelections([sel({ skipped: true })])
    expect(out).toContain('`[SKIPPED]`')
    expect(out).toContain('- [ ]')
  })

  it('해제하는 법을 알린다', () => {
    expect(renderSelections([sel()])).toContain('skip post-merge actions')
  })

  it('없으면 아무것도 그리지 않는다', () => {
    expect(renderSelections([])).toBe('')
  })
})

describe('skip 적용', () => {
  it('이름을 주지 않으면 전부 건너뛴다', () => {
    const r = applySkip([sel({ name: 'a' }), sel({ name: 'b' })], [])
    expect(r.selections.every((s) => s.skipped === true)).toBe(true)
  })

  it('이름은 정확 일치·대소문자 보존이다', () => {
    // 느슨하게 맞추면 의도하지 않은 액션을 건너뛰고 머지 뒤에야 드러난다.
    const r = applySkip([sel({ name: 'Notes' })], ['notes'])
    expect(r.selections[0]?.skipped).toBeUndefined()
    expect(r.unmatched).toEqual(['notes'])
  })

  it('맞는 것만 건너뛴다', () => {
    const r = applySkip([sel({ name: 'a' }), sel({ name: 'b' })], ['a'])
    expect(r.selections[0]?.skipped).toBe(true)
    expect(r.selections[1]?.skipped).toBeUndefined()
  })

  it('맞지 않은 이름을 조용히 버리지 않는다', () => {
    // 오타면 사용자는 건너뛴 줄 안다.
    expect(applySkip([sel({ name: 'a' })], ['없는이름']).unmatched).toEqual(['없는이름'])
  })
})

describe('결과 코멘트', () => {
  const ok = (over: Partial<ActionOutcome> = {}): ActionOutcome => ({
    name: '릴리스 노트',
    ok: true,
    mode: 'follow_up_pr',
    detail: 'https://github.com/a/b/pull/9',
    ...over,
  })

  it('성공과 실패를 구분한다', () => {
    const out = renderOutcomes([ok(), ok({ name: '알림', ok: false, detail: '토큰 없음' })])
    expect(out).toContain('✅ **릴리스 노트**')
    expect(out).toContain('❌ **알림**')
  })

  it('실패하면 작성자를 최상단에 멘션한다', () => {
    // 액션은 머지 뒤에 도는데 그때 사람은 이미 PR 을 떠났다.
    const out = renderOutcomes([ok({ ok: false, detail: '실패' })], 'dongjun')
    expect(out.startsWith('@dongjun')).toBe(true)
  })

  it('전부 성공이면 멘션하지 않는다', () => {
    expect(renderOutcomes([ok()], 'dongjun').startsWith('@')).toBe(false)
  })

  it('출력 모드를 적는다', () => {
    expect(renderOutcomes([ok({ mode: 'inline_report' })])).toContain('인라인')
    expect(renderOutcomes([ok({ mode: 'integration' })])).toContain('연동으로 전달')
  })

  it('재트리거를 권하지 않는다 — 단일 실행의 기록이다', () => {
    const out = renderOutcomes([ok({ ok: false, detail: '실패' })], 'x')
    expect(out).not.toContain('다시 돌리')
  })

  it('없으면 아무것도 그리지 않는다', () => {
    expect(renderOutcomes([])).toBe('')
  })
})
