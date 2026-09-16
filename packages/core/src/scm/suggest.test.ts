import { describe, expect, it } from 'vitest'
import {
  isBot,
  MAX_REVIEWERS,
  MIN_ISSUE_CORPUS,
  type ReviewerEvidence,
  relatedIssues,
  relatedPrs,
  suggestReviewers,
} from './suggest.js'

describe('관련 이슈', () => {
  /**
   * `MIN_ISSUE_CORPUS` 를 넘기려면 문서가 충분해야 한다. 채우는 이슈들은
   * 서로 다른 주제여야 df 가 의미를 갖는다 — 같은 말을 반복하면 실제
   * 리포의 템플릿 이슈와 같은 상황이 된다.
   */
  const filler = Array.from({ length: 10 }, (_, i) => ({
    number: 100 + i,
    title: `무관한 주제 ${i}`,
    body: `deploy pipeline cache index worker queue ${i} 어쩌고 저쩌고`,
  }))
  const issues = [
    { number: 1, title: '결제 승인 타임아웃', body: '결제 승인이 30초 뒤 끊긴다' },
    { number: 2, title: '문서 오탈자', body: 'README 의 오탈자를 고친다' },
    { number: 3, title: '결제 재시도 정책', body: '결제 실패 시 재시도 횟수를 정한다' },
    ...filler,
  ]

  it('어휘가 겹치는 이슈를 올린다', () => {
    const r = relatedIssues({
      prTitle: '결제 승인 재시도를 추가한다',
      prBody: '결제 승인 실패 시 재시도한다',
      files: ['src/payment/approve.ts'],
      issues,
    })
    expect(r.map((x) => x.ref)).toContain('#1')
    expect(r.map((x) => x.ref)).toContain('#3')
  })

  it('**어휘 유사도임을 말한다** — "관련 있다"고 쓰면 이해했다고 믿는다', () => {
    const r = relatedIssues({ prTitle: '결제 승인 재시도', prBody: '결제 승인', files: [], issues })
    expect(r[0]?.why).toContain('단어 기준')
  })

  it('이미 링크된 이슈는 뺀다 — 본문이 이미 말했으면 소음이다', () => {
    const r = relatedIssues({
      prTitle: '결제 승인 재시도',
      prBody: '결제 승인 재시도 Closes #1',
      files: [],
      issues,
      alreadyLinked: ['#1'],
    })
    expect(r.map((x) => x.ref)).not.toContain('#1')
  })

  it('이슈가 없으면 빈 목록이다', () => {
    expect(relatedIssues({ prTitle: 'x', prBody: '', files: [], issues: [] })).toEqual([])
  })

  it('**표본이 적으면 아무것도 내지 않는다** — 조사·어미가 신호로 둔갑한다', () => {
    // 실측: 열린 이슈 2개인 리포에서 무관한 PR 과 17개 어휘가 겹쳤는데
    // 전부 `를`·`한다`·`했다` 같은 문법 요소였다.
    const few = issues.slice(0, MIN_ISSUE_CORPUS - 1)
    expect(
      relatedIssues({ prTitle: '결제 승인 재시도', prBody: '결제 승인', files: [], issues: few }),
    ).toEqual([])
  })

  it('링크된 이슈를 뺀 뒤 표본이 모자라면 내지 않는다', () => {
    const exactly = issues.slice(0, MIN_ISSUE_CORPUS)
    const r = relatedIssues({
      prTitle: '결제 승인',
      prBody: '결제 승인',
      files: [],
      issues: exactly,
      alreadyLinked: ['#1'],
    })
    expect(r).toEqual([])
  })

  it('한 단어만 겹치면 올리지 않는다', () => {
    const r = relatedIssues({
      prTitle: 'bump dependency versions',
      prBody: '',
      files: ['package.json'],
      issues,
    })
    expect(r).toEqual([])
  })

  it('**모든 이슈에 있는 말은 세지 않는다** — 템플릿 이슈가 전부 걸린다', () => {
    // 실측: 자동 생성 감사 이슈가 무관한 PR 과 34개 겹쳤고 전부 템플릿 문구였다.
    const boiler = 'governance exception audit merge branch protection required checks'
    const templated = Array.from({ length: 12 }, (_, i) => ({
      number: 200 + i,
      title: `거버넌스 예외 사용: PR #${i}`,
      body: boiler,
    }))
    const r = relatedIssues({
      prTitle: `governance exception ${boiler}`,
      prBody: boiler,
      files: [],
      issues: templated,
    })
    expect(r).toEqual([])
  })
})

describe('관련 PR', () => {
  it('squash 머지 제목에서 PR 번호를 읽는다', () => {
    const r = relatedPrs({
      commitSubjects: ['결제 승인 경로를 고친다 (#42)', '리팩터 (#7)'],
    })
    expect(r).toEqual([
      { ref: '#42', title: '결제 승인 경로를 고친다', why: '이 PR 이 바꾸는 파일을 이전에 바꿨다' },
      { ref: '#7', title: '리팩터', why: '이 PR 이 바꾸는 파일을 이전에 바꿨다' },
    ])
  })

  it('**자기 자신은 빼다**', () => {
    const r = relatedPrs({ commitSubjects: ['내 커밋 (#10)', '남의 것 (#3)'], currentPr: 10 })
    expect(r.map((x) => x.ref)).toEqual(['#3'])
  })

  it('같은 PR 을 한 번만 센다 — 최신 제목을 남긴다', () => {
    const r = relatedPrs({ commitSubjects: ['최신 (#5)', '예전 (#5)'] })
    expect(r).toHaveLength(1)
    expect(r[0]?.title).toBe('최신')
  })

  it('본문 중간의 `#123` 은 PR 로 보지 않는다', () => {
    // 그 커밋이 그 PR 이라는 뜻이 아니라 참조일 뿐이다.
    expect(relatedPrs({ commitSubjects: ['#123 을 참고해 고친다'] })).toEqual([])
  })

  it('PR 번호가 없는 리포면 빈 목록이다 — 억지로 채우지 않는다', () => {
    expect(relatedPrs({ commitSubjects: ['merge branch feat/x', '그냥 커밋'] })).toEqual([])
  })
})

describe('제안 리뷰어', () => {
  const ev = (over: Partial<ReviewerEvidence>): ReviewerEvidence => ({
    login: 'alice',
    basis: 'recent-contributor',
    weight: 5,
    ...over,
  })

  it('근거가 강한 순으로 낸다', () => {
    const r = suggestReviewers({
      evidence: [
        ev({ login: 'contributor', basis: 'recent-contributor', weight: 9 }),
        ev({ login: 'owner', basis: 'code-owner', weight: 1 }),
      ],
    })
    expect(r.map((x) => x.login)).toEqual(['owner', 'contributor'])
  })

  it('왜 골랐는지 말한다', () => {
    const r = suggestReviewers({
      evidence: [ev({ login: 'owner', basis: 'code-owner', weight: 1 })],
    })
    expect(r[0]?.reason).toContain('CODEOWNERS')
  })

  it('**봇은 절대 제안하지 않는다**', () => {
    const r = suggestReviewers({
      evidence: [
        ev({ login: 'dependabot[bot]', basis: 'code-owner', weight: 1 }),
        ev({ login: 'github-actions', basis: 'code-owner', weight: 1 }),
        ev({ login: 'renovate-bot', basis: 'code-owner', weight: 1 }),
      ],
    })
    expect(r).toEqual([])
  })

  it('**PR 작성자 자신은 제안하지 않는다**', () => {
    const r = suggestReviewers({
      evidence: [ev({ login: 'Alice', basis: 'code-owner', weight: 1 })],
      prAuthor: 'alice',
    })
    expect(r).toEqual([])
  })

  it('우리 봇 계정도 뺀다 — 우리가 우리에게 요청하면 안 된다', () => {
    const r = suggestReviewers({
      evidence: [ev({ login: 'veriqo', basis: 'code-owner', weight: 1 })],
      selfLogin: 'veriqo',
    })
    expect(r).toEqual([])
  })

  it('**커밋 하나짜리 근거는 후보가 되지 않는다**', () => {
    const r = suggestReviewers({ evidence: [ev({ basis: 'recent-contributor', weight: 1 })] })
    expect(r).toEqual([])
  })

  it('선언적 근거는 1회로 충분하다 — 횟수가 아니라 선언이다', () => {
    for (const basis of ['code-owner', 'requested', 'configured'] as const) {
      const r = suggestReviewers({ evidence: [ev({ basis, weight: 1 })] })
      expect(r, basis).toHaveLength(1)
    }
  })

  it('약한 근거를 버려도 강한 근거가 있으면 남는다', () => {
    const r = suggestReviewers({
      evidence: [
        ev({ login: 'alice', basis: 'recent-contributor', weight: 1 }),
        ev({ login: 'alice', basis: 'code-owner', weight: 1 }),
      ],
    })
    expect(r.map((x) => x.login)).toEqual(['alice'])
    // 약한 근거는 세지 않았으므로 "근거 2가지"라고 말하지 않는다.
    expect(r[0]?.reason).not.toContain('2가지')
  })

  it('근거가 여럿이면 그 사실을 말한다', () => {
    const r = suggestReviewers({
      evidence: [
        ev({ login: 'alice', basis: 'code-owner', weight: 1 }),
        ev({ login: 'alice', basis: 'repo-reviewer', weight: 4 }),
      ],
    })
    expect(r[0]?.reason).toContain('근거 2가지')
  })

  it('상한을 지킨다', () => {
    const many = Array.from({ length: 10 }, (_, i) =>
      ev({ login: `user${i}`, basis: 'code-owner', weight: 1 }),
    )
    expect(suggestReviewers({ evidence: many })).toHaveLength(MAX_REVIEWERS)
  })

  it('동점이면 이름순으로 잘라 결정론을 지킨다', () => {
    const r = suggestReviewers({
      evidence: [
        ev({ login: 'zoe', basis: 'code-owner', weight: 1 }),
        ev({ login: 'adam', basis: 'code-owner', weight: 1 }),
      ],
      limit: 1,
    })
    expect(r[0]?.login).toBe('adam')
  })
})

describe('봇 판별', () => {
  it('GitHub 봇 접미사를 안다', () => {
    expect(isBot('dependabot[bot]')).toBe(true)
    expect(isBot('renovate-bot')).toBe(true)
    expect(isBot('github-actions')).toBe(true)
  })

  it('사람 이름을 봇으로 보지 않는다', () => {
    expect(isBot('alice')).toBe(false)
    expect(isBot('robot-lover')).toBe(false)
  })
})
