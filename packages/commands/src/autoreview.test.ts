import { describe, expect, it } from 'vitest'
import { autoReviewState, ignoreLines, resumeDecision } from './autoreview.js'
import type { CommentLike } from './detect.js'

const c = (body: string, id = 1, createdAt = '2026-09-14T00:00:00Z'): CommentLike => ({
  id,
  body,
  kind: 'issue',
  author: 'dongjun',
  authorIsBot: false,
  createdAt,
})

describe('ignore', () => {
  it('설명에 있으면 자동 리뷰가 꺼진다', () => {
    const s = autoReviewState({ description: '@veriqo ignore', comments: [] })
    expect(s.enabled).toBe(false)
    expect(s.ignored).toBe(true)
    expect(s.reason).toContain('다음 커밋부터')
  })

  it('없으면 켜져 있다', () => {
    expect(autoReviewState({ description: '보통 설명', comments: [] }).enabled).toBe(true)
  })

  it('설명의 다른 명령이 ignore 를 가리지 않는다', () => {
    // parseCommand 는 첫 멘션만 본다 — 줄마다 확인하지 않으면 놓친다.
    const description = '@veriqo summary\n\n본문\n\n@veriqo ignore'
    expect(autoReviewState({ description, comments: [] }).ignored).toBe(true)
  })

  it('코드 펜스 안의 ignore 는 세지 않는다', () => {
    const description = '이렇게 씁니다:\n```\n@veriqo ignore\n```'
    expect(autoReviewState({ description, comments: [] }).ignored).toBe(false)
  })

  it('여러 번 써도 하나로 본다', () => {
    expect(ignoreLines('@veriqo ignore\n@veriqo ignore')).toHaveLength(2)
    expect(
      autoReviewState({ description: '@veriqo ignore\n@veriqo ignore', comments: [] }).ignored,
    ).toBe(true)
  })

  it('코멘트의 ignore 는 효과가 없다 — 자리가 다르다', () => {
    const s = autoReviewState({ description: '', comments: [c('@veriqo ignore')] })
    expect(s.ignored).toBe(false)
    expect(s.enabled).toBe(true)
  })
})

describe('pause / resume', () => {
  it('pause 가 끄고 resume 이 켠다', () => {
    const paused = autoReviewState({ description: '', comments: [c('@veriqo pause')] })
    expect(paused.enabled).toBe(false)
    expect(paused.reason).toContain('resume')

    const resumed = autoReviewState({
      description: '',
      comments: [
        c('@veriqo pause', 1, '2026-09-14T01:00:00Z'),
        c('@veriqo resume', 2, '2026-09-14T02:00:00Z'),
      ],
    })
    expect(resumed.enabled).toBe(true)
  })

  it('마지막 것이 이긴다 — 순서가 뒤집혀 들어와도 그렇다', () => {
    const s = autoReviewState({
      description: '',
      comments: [
        c('@veriqo resume', 2, '2026-09-14T02:00:00Z'),
        c('@veriqo pause', 3, '2026-09-14T03:00:00Z'),
      ],
    })
    expect(s.paused).toBe(true)
  })

  it('봇의 pause 는 기본으로 무시한다', () => {
    const bot: CommentLike = { ...c('@veriqo pause'), author: 'x[bot]', authorIsBot: true }
    expect(autoReviewState({ description: '', comments: [bot] }).enabled).toBe(true)
    expect(autoReviewState({ description: '', comments: [bot], includeBots: true }).enabled).toBe(
      false,
    )
  })

  it('ignore 가 pause 보다 강하다 — 이유를 ignore 로 말한다', () => {
    const s = autoReviewState({ description: '@veriqo ignore', comments: [c('@veriqo pause')] })
    expect(s.enabled).toBe(false)
    expect(s.reason).toContain('ignore')
  })
})

describe('재개 시점', () => {
  it('ignore 가 있으면 리뷰하지 않는다', () => {
    expect(resumeDecision(undefined, { ignored: true, headSha: 'a' }).review).toBe(false)
  })

  it('지운 직후에는 리뷰하지 않는다 — 다음 커밋부터다', () => {
    // 설명을 정리하다 지웠을 수도 있다. 즉시 돌면 의도하지 않은 리뷰가 된다.
    const r = resumeDecision({ ignored: true, headSha: 'a' }, { ignored: false, headSha: 'a' })
    expect(r.review).toBe(false)
    expect(r.reason).toContain('다음 커밋')
  })

  it('새 커밋이 오면 재개한다', () => {
    expect(
      resumeDecision({ ignored: true, headSha: 'a' }, { ignored: false, headSha: 'b' }).review,
    ).toBe(true)
  })

  it('처음 보는 PR 은 평소대로 판단한다', () => {
    expect(resumeDecision(undefined, { ignored: false, headSha: 'a' }).review).toBe(true)
  })

  it('계속 켜져 있던 PR 은 그대로 리뷰한다', () => {
    expect(
      resumeDecision({ ignored: false, headSha: 'a' }, { ignored: false, headSha: 'a' }).review,
    ).toBe(true)
  })
})
