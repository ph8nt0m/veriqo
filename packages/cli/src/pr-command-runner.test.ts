import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { closeDb, type Db, openDb, setPrState } from '@veriqo/store'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { autoReviewBlocked, buildServices, sweepPrCommands } from './pr-command-runner.js'

let db: Db
let dir: string
const REPO = 'github.com/acme/app'
const PR = { owner: 'acme', repo: 'app', number: 7 }

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'veriqo-prcmd-'))
  db = openDb({ path: join(dir, 'test.db') })
})
afterEach(async () => {
  closeDb(db)
  await rm(dir, { recursive: true, force: true })
})

/** `GithubAdapter` 의 필요한 부분만 흉내 낸다 */
const fakeGh = (over: Record<string, unknown> = {}) =>
  ({
    fetchPrMeta: vi.fn(async () => ({
      number: 7,
      title: 't',
      body: '',
      headSha: 'head-1',
      baseRef: 'main',
      linkedIssues: [],
    })),
    resolveAllThreads: vi.fn(async () => 3),
    approvePr: vi.fn(async () => {}),
    ...over,
    // biome-ignore lint/suspicious/noExplicitAny: 테스트용 부분 구현이다
  }) as any

describe('자동 리뷰 차단', () => {
  it('상태가 없으면 막지 않는다', () => {
    expect(autoReviewBlocked(db, REPO, 7)).toBeUndefined()
  })

  it('pause 는 이유를 남기고 막는다', () => {
    setPrState(db, REPO, 7, { paused: true })
    expect(autoReviewBlocked(db, REPO, 7)).toContain('pause')
  })

  it('ignore 가 pause 보다 강하다', () => {
    setPrState(db, REPO, 7, { paused: true, ignored: true })
    expect(autoReviewBlocked(db, REPO, 7)).toContain('ignore')
  })

  it('해제하면 다시 리뷰한다', () => {
    setPrState(db, REPO, 7, { paused: true })
    setPrState(db, REPO, 7, { paused: false })
    expect(autoReviewBlocked(db, REPO, 7)).toBeUndefined()
  })

  it('다른 PR 을 막지 않는다', () => {
    setPrState(db, REPO, 7, { paused: true })
    expect(autoReviewBlocked(db, REPO, 8)).toBeUndefined()
  })
})

describe('서비스 조립', () => {
  it('pause 를 저장한다', async () => {
    const s = buildServices({ gh: fakeGh(), pr: PR, repoId: REPO, repoRoot: dir, db })
    await s.setPaused?.({ prNumber: 7, paused: true })
    expect(autoReviewBlocked(db, REPO, 7)).toContain('pause')
  })

  it('ignore 는 본 시점의 head 를 함께 기록한다', async () => {
    // 지운 순간이 아니라 **다음 커밋부터** 재개해야 한다.
    const gh = fakeGh()
    const s = buildServices({ gh, pr: PR, repoId: REPO, repoRoot: dir, db })
    await s.setIgnored?.({ prNumber: 7, ignored: true })
    expect(gh.fetchPrMeta).toHaveBeenCalledOnce()
    const row = db.$client
      .prepare('SELECT ignore_head_sha AS sha FROM pr_state WHERE pr_number = 7')
      .get() as { sha: string }
    expect(row.sha).toBe('head-1')
  })

  it('resolve 는 처리한 수를 돌려준다', async () => {
    const s = buildServices({ gh: fakeGh(), pr: PR, repoId: REPO, repoRoot: dir, db })
    expect(await s.resolveAll?.(7)).toBe(3)
  })

  it('스레드 resolve 를 지원하지 않는 어댑터면 0 이다', async () => {
    const gh = fakeGh({ resolveAllThreads: undefined })
    const s = buildServices({ gh, pr: PR, repoId: REPO, repoRoot: dir, db })
    expect(await s.resolveAll?.(7)).toBe(0)
  })

  it('한도를 모른다고 말한다 — 0 도 무제한도 거짓이다', async () => {
    const s = buildServices({ gh: fakeGh(), pr: PR, repoId: REPO, repoRoot: dir, db })
    const q = await s.quota?.()
    expect(q?.remaining).toBeUndefined()
    expect(q?.note).toContain('수치로 노출되지 않는다')
  })

  it('리뷰 서비스를 주지 않으면 맵에 없다', () => {
    const s = buildServices({ gh: fakeGh(), pr: PR, repoId: REPO, repoRoot: dir, db })
    expect(s.review).toBeUndefined()
  })

  it('리뷰 서비스를 주면 그대로 쓴다', async () => {
    const review = vi.fn(async () => ({ findings: 2 }))
    const s = buildServices({ gh: fakeGh(), pr: PR, repoId: REPO, repoRoot: dir, db, review })
    expect(await s.review?.({ prNumber: 7, full: true })).toEqual({ findings: 2 })
  })
})

describe('체크박스 훑기', () => {
  const SELF = 'veriqo-bot'
  const trigger = '<!-- veriqo:touch:autofix:commit -->'
  const walkthrough = (checked: boolean, id = 100) => ({
    id,
    kind: 'issue' as const,
    author: SELF,
    body: [
      '## Veriqo 리뷰',
      '',
      '### ✨ Finishing Touches',
      '',
      `- [${checked ? 'x' : ' '}] Push a commit to this branch ${trigger}`,
    ].join('\n'),
    createdAt: '2026-01-01T00:00:00Z',
  })

  const sweep = async (comments: unknown[], over: Record<string, unknown> = {}) => {
    const postComment = vi.fn(async () => {})
    const gh = fakeGh({
      fetchExistingComments: vi.fn(async () => comments),
      postComment,
      ...over,
    })
    const touch = vi.fn(async () => ({ changed: true, report: '커밋했다' }))
    const out = await sweepPrCommands({
      gh,
      pr: PR,
      repoId: REPO,
      repoRoot: dir,
      db,
      selfLogin: SELF,
      // 실제 쓰기 세션을 열지 않도록 서비스를 갈아 끼운다.
      touch,
    })
    return { out, touch, postComment }
  }

  it('체크된 트리거를 돌린다', async () => {
    const { touch } = await sweep([walkthrough(true)])
    expect(touch).toHaveBeenCalledTimes(1)
  })

  it('두 번째 훑기에서는 다시 돌지 않는다 — 폴링마다 커밋이 쌓이면 안 된다', async () => {
    await sweep([walkthrough(true)])
    const { touch } = await sweep([walkthrough(true)])
    expect(touch).not.toHaveBeenCalled()
  })

  it('미체크로 돌아온 뒤 다시 체크하면 돈다', async () => {
    await sweep([walkthrough(true)])
    await sweep([walkthrough(false)])
    const { touch } = await sweep([walkthrough(true)])
    expect(touch).toHaveBeenCalledTimes(1)
  })

  it('미체크만 있으면 아무것도 하지 않는다', async () => {
    const { touch, postComment } = await sweep([walkthrough(false)])
    expect(touch).not.toHaveBeenCalled()
    expect(postComment).not.toHaveBeenCalled()
  })

  it('결과를 PR 대화에 단다 — issue 코멘트에는 답글 스레드가 없다', async () => {
    const { postComment } = await sweep([walkthrough(true)])
    expect(postComment).toHaveBeenCalledTimes(1)
    expect((postComment.mock.calls[0] as unknown[])[1]).toContain('커밋했다')
  })
})
