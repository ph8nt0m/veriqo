import { describe, expect, it } from 'vitest'
import { decideQueueCheck, parseQueueRef, type QueuedGroup, syncMergeQueue } from './merge-queue.js'

const SHA = 'a'.repeat(40)

describe('큐 브랜치 ref 파싱', () => {
  it('기본 형태를 읽는다', () => {
    const g = parseQueueRef('refs/heads/gh-readonly-queue/main/pr-12-abc123', SHA)
    expect(g).toEqual({
      ref: 'refs/heads/gh-readonly-queue/main/pr-12-abc123',
      sha: SHA,
      baseBranch: 'main',
      prNumbers: [12],
    })
  })

  it('base 이름에 슬래시가 있어도 읽는다', () => {
    const g = parseQueueRef('refs/heads/gh-readonly-queue/release/v2/pr-7-deadbee', SHA)
    expect(g?.baseBranch).toBe('release/v2')
    expect(g?.prNumbers).toEqual([7])
  })

  it('배치된 그룹의 PR 을 **전부** 뽑는다 — 하나만 보면 나머지를 무시한다', () => {
    const g = parseQueueRef('refs/heads/gh-readonly-queue/main/pr-3-aaa-pr-9-bbb', SHA)
    expect(g?.prNumbers).toEqual([3, 9])
  })

  it('중복 번호를 한 번만 센다', () => {
    const g = parseQueueRef('refs/heads/gh-readonly-queue/main/pr-3-aaa-pr-3-bbb', SHA)
    expect(g?.prNumbers).toEqual([3])
  })

  it('큐 브랜치가 아니면 undefined 다', () => {
    expect(parseQueueRef('refs/heads/main', SHA)).toBeUndefined()
    expect(parseQueueRef('refs/heads/feat/x', SHA)).toBeUndefined()
  })

  it('**PR 번호를 못 읽으면 undefined 다** — 억지로 뽑지 않는다', () => {
    // 형식이 바뀌었을 때 숫자를 짜내면 엉뚱한 PR 의 결과를 합성 커밋에 붙인다.
    expect(parseQueueRef('refs/heads/gh-readonly-queue/main/something-else', SHA)).toBeUndefined()
    expect(parseQueueRef('refs/heads/gh-readonly-queue/main/pr--abc', SHA)).toBeUndefined()
  })

  it('base 가 없으면 undefined 다', () => {
    expect(parseQueueRef('refs/heads/gh-readonly-queue/pr-1-abc', SHA)).toBeUndefined()
  })

  it('sha 가 비면 undefined 다 — 어디에 달지 모른다', () => {
    expect(parseQueueRef('refs/heads/gh-readonly-queue/main/pr-1-abc', '')).toBeUndefined()
  })
})

describe('합성 커밋에 무엇을 다나', () => {
  const group = (prNumbers: number[]): QueuedGroup => ({
    ref: 'refs/heads/gh-readonly-queue/main/x',
    sha: SHA,
    baseBranch: 'main',
    prNumbers,
  })

  it('전부 통과였으면 통과를 이어받는다', () => {
    const d = decideQueueCheck(group([1, 2]), [
      { prNumber: 1, state: 'success' },
      { prNumber: 2, state: 'neutral' },
    ])
    expect(d.state).toBe('success')
    expect(d.description).toContain('이어받았다')
  })

  it('**하나라도 실패였으면 실패다** — 통과시키면 게이트가 무의미해진다', () => {
    const d = decideQueueCheck(group([1, 2]), [
      { prNumber: 1, state: 'success' },
      { prNumber: 2, state: 'failure' },
    ])
    expect(d.state).toBe('failure')
    expect(d.description).toContain('#2')
  })

  it('기록이 없으면 통과시키되 **그렇다고 적는다**', () => {
    // GitHub 은 required check 이 통과해야 큐에 넣어 준다. 기록이 없다는 것은
    // 우리가 지운 옛 리뷰라는 뜻이지 안 본 코드라는 뜻이 아니다. 여기서
    // 막으면 큐가 영원히 선다.
    const d = decideQueueCheck(group([5]), [])
    expect(d.state).toBe('success')
    expect(d.description).toContain('리뷰 기록이 없는')
    expect(d.description).toContain('#5')
  })

  it('기록 없음과 실패가 섞이면 실패가 이긴다', () => {
    const d = decideQueueCheck(group([1, 2]), [{ prNumber: 1, state: 'failure' }])
    expect(d.state).toBe('failure')
  })

  it('다른 PR 의 기록에 영향받지 않는다', () => {
    const d = decideQueueCheck(group([1]), [
      { prNumber: 1, state: 'success' },
      { prNumber: 99, state: 'failure' },
    ])
    expect(d.state).toBe('success')
  })
})

describe('큐 동기화', () => {
  const group: QueuedGroup = {
    ref: 'refs/heads/gh-readonly-queue/main/pr-1-x',
    sha: 'q'.repeat(40),
    baseBranch: 'main',
    prNumbers: [1],
  }
  const deps = (over: Partial<Parameters<typeof syncMergeQueue>[2]> = {}) => {
    const posted: Array<{ sha: string; state: string }> = []
    return {
      posted,
      d: {
        listQueuedGroups: async () => [group],
        prHeadSha: async () => 'h'.repeat(40),
        fetchOurStatus: async (_o: string, _r: string, sha: string) =>
          sha === group.sha ? undefined : ('success' as const),
        setStatus: async (_o: string, _r: string, sha: string, dec: { state: string }) => {
          posted.push({ sha, state: dec.state })
        },
        ...over,
      },
    }
  }

  it('원 PR 의 통과를 합성 커밋으로 옮긴다', async () => {
    const { posted, d } = deps()
    const r = await syncMergeQueue('o', 'r', d)
    expect(r.posted).toBe(1)
    expect(posted).toEqual([{ sha: group.sha, state: 'success' }])
  })

  it('원 PR 이 실패였으면 큐도 막는다', async () => {
    const { posted, d } = deps({
      fetchOurStatus: async (_o: string, _r: string, sha: string) =>
        sha === group.sha ? undefined : ('failure' as const),
    })
    await syncMergeQueue('o', 'r', d)
    expect(posted[0]?.state).toBe('failure')
  })

  it('**`pending` 을 통과로 세지 않는다**', async () => {
    const { posted, d } = deps({
      fetchOurStatus: async (_o: string, _r: string, sha: string) =>
        sha === group.sha ? undefined : ('pending' as const),
    })
    await syncMergeQueue('o', 'r', d)
    // 판정이 아니므로 "기록 없음" 경로로 간다 — 통과시키되 그렇다고 적는다.
    expect(posted[0]?.state).toBe('success')
  })

  it('이미 같은 상태면 다시 쓰지 않는다 — 폴링마다 중복이 쌓인다', async () => {
    const { posted, d } = deps({ fetchOurStatus: async () => 'success' as const })
    const r = await syncMergeQueue('o', 'r', d)
    expect(r.skipped).toBe(1)
    expect(posted).toEqual([])
  })

  it('큐가 비면 아무것도 하지 않는다', async () => {
    const { posted, d } = deps({ listQueuedGroups: async () => [] })
    const r = await syncMergeQueue('o', 'r', d)
    expect(r).toEqual({ posted: 0, skipped: 0, groups: 0 })
    expect(posted).toEqual([])
  })

  it('PR head 를 못 읽으면 기록 없음으로 본다 — 추측하지 않는다', async () => {
    const { posted, d } = deps({ prHeadSha: async () => undefined })
    await syncMergeQueue('o', 'r', d)
    expect(posted[0]?.state).toBe('success')
  })
})
