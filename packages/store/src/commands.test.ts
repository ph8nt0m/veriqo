import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  forgetPrs,
  getPrState,
  isProcessed,
  markProcessed,
  processedIds,
  setPrState,
} from './commands.js'
import { closeDb, type Db, openDb } from './db.js'
import { firedKeys, forgetFired, forgetPrTriggers, markFired } from './triggers.js'
import {
  activeWatchedOrgs,
  getWatchedOrg,
  listWatchedOrgs,
  recordPoll,
  removeWatchedOrg,
  upsertWatchedOrg,
} from './watch.js'

let db: Db
let dir: string
const REPO = 'github.com/acme/app'

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'veriqo-cmd-'))
  db = openDb({ path: join(dir, 'test.db') })
})
afterEach(async () => {
  closeDb(db)
  await rm(dir, { recursive: true, force: true })
})

describe('처리한 코멘트', () => {
  it('기록하고 다시 읽는다', () => {
    markProcessed(db, {
      commentId: 11,
      kind: 'issue',
      repoId: REPO,
      prNumber: 7,
      command: 'review',
      acted: true,
    })
    expect(isProcessed(db, 'issue', 11)).toBe(true)
    expect(processedIds(db, REPO, 7).issue.has(11)).toBe(true)
  })

  it('종류가 다르면 같은 id 라도 다른 코멘트다', () => {
    // GitHub 의 issue comment 와 review comment 는 id 공간이 다르다.
    // 섞으면 처리하지 않은 명령을 처리한 것으로 보고 조용히 무시한다.
    markProcessed(db, { commentId: 500, kind: 'issue', repoId: REPO, prNumber: 7 })
    expect(isProcessed(db, 'issue', 500)).toBe(true)
    expect(isProcessed(db, 'review', 500)).toBe(false)

    const ids = processedIds(db, REPO, 7)
    expect(ids.issue.has(500)).toBe(true)
    expect(ids.review.has(500)).toBe(false)
  })

  it('두 번 기록해도 첫 기록이 남는다', () => {
    // 재시도가 `acted` 를 뒤집으면 "무엇을 했나"가 흐려진다.
    markProcessed(db, {
      commentId: 11,
      kind: 'issue',
      repoId: REPO,
      prNumber: 7,
      command: 'review',
      acted: true,
    })
    markProcessed(db, {
      commentId: 11,
      kind: 'issue',
      repoId: REPO,
      prNumber: 7,
      command: 'pause',
      acted: false,
    })
    const rows = db.$client
      .prepare('SELECT command, acted FROM processed_comments WHERE comment_id = 11')
      .all() as Array<{ command: string; acted: number }>
    expect(rows).toHaveLength(1)
    expect(rows[0]?.command).toBe('review')
    expect(rows[0]?.acted).toBe(1)
  })

  it('다른 PR 의 기록을 섞지 않는다', () => {
    markProcessed(db, { commentId: 1, kind: 'issue', repoId: REPO, prNumber: 7 })
    markProcessed(db, { commentId: 2, kind: 'issue', repoId: REPO, prNumber: 8 })
    expect([...processedIds(db, REPO, 7).issue]).toEqual([1])
  })

  it('없는 PR 은 빈 집합이다', () => {
    const ids = processedIds(db, REPO, 99)
    expect(ids.issue.size).toBe(0)
    expect(ids.review.size).toBe(0)
  })
})

describe('PR 상태', () => {
  it('없으면 undefined 다 — 기본값을 추측하지 않는다', () => {
    expect(getPrState(db, REPO, 7)).toBeUndefined()
  })

  it('부분 갱신이 다른 필드를 지우지 않는다', () => {
    // `pause` 명령과 설명의 `ignore` 감지가 서로 다른 경로로 들어온다.
    setPrState(db, REPO, 7, { paused: true })
    setPrState(db, REPO, 7, { ignored: true, ignoreHeadSha: 'abc123' })
    const s = getPrState(db, REPO, 7)
    expect(s?.paused).toBe(true)
    expect(s?.ignored).toBe(true)
    expect(s?.ignoreHeadSha).toBe('abc123')
  })

  it('감시가 끝낸 head 를 남긴다 — 다른 상태를 지우지 않는다', () => {
    setPrState(db, REPO, 7, { paused: true })
    setPrState(db, REPO, 7, { watchedHeadSha: 'e6cb8e13' })
    const s = getPrState(db, REPO, 7)
    expect(s?.watchedHeadSha).toBe('e6cb8e13')
    expect(s?.paused).toBe(true)
  })

  it('되돌릴 수 있다', () => {
    setPrState(db, REPO, 7, { paused: true })
    setPrState(db, REPO, 7, { paused: false })
    expect(getPrState(db, REPO, 7)?.paused).toBe(false)
  })

  it('PR 마다 따로 둔다', () => {
    setPrState(db, REPO, 7, { paused: true })
    expect(getPrState(db, REPO, 8)).toBeUndefined()
  })

  it('갱신 시각을 올린다', () => {
    const a = setPrState(db, REPO, 7, { paused: true })
    const b = setPrState(db, REPO, 7, { paused: false })
    expect(b.updatedAt).toBeGreaterThanOrEqual(a.updatedAt)
  })
})

describe('체크 오버라이드 (마이그레이션 4)', () => {
  it('무시 상태와 누가 했는지를 남긴다', () => {
    // `override_requested_reviewers_only` 감사를 위해 사람이 필요하다.
    setPrState(db, REPO, 7, { checksIgnored: true, checksIgnoredBy: 'dongjun' })
    const s = getPrState(db, REPO, 7)
    expect(s?.checksIgnored).toBe(true)
    expect(s?.checksIgnoredBy).toBe('dongjun')
  })

  it('기본은 무시하지 않음이다', () => {
    setPrState(db, REPO, 7, { paused: true })
    expect(getPrState(db, REPO, 7)?.checksIgnored).toBe(false)
  })

  it('건너뛸 액션 이름을 배열로 둔다', () => {
    setPrState(db, REPO, 7, { skippedActions: ['Deploy Docs', 'Notify'] })
    expect(getPrState(db, REPO, 7)?.skippedActions).toEqual(['Deploy Docs', 'Notify'])
  })

  it('빈 배열과 전부 건너뜀을 구분한다', () => {
    // `skip post-merge actions` 를 이름 없이 쓰면 전부다. 빈 배열과 다르다.
    setPrState(db, REPO, 7, { skippedActions: [], skipAllActions: true })
    const s = getPrState(db, REPO, 7)
    expect(s?.skippedActions).toEqual([])
    expect(s?.skipAllActions).toBe(true)
  })

  it('부분 갱신이 다른 오버라이드를 지우지 않는다', () => {
    setPrState(db, REPO, 7, { checksIgnored: true, checksIgnoredBy: 'a' })
    setPrState(db, REPO, 7, { skipAllActions: true })
    const s = getPrState(db, REPO, 7)
    expect(s?.checksIgnored).toBe(true)
    expect(s?.skipAllActions).toBe(true)
  })
})

describe('정리', () => {
  it('닫힌 PR 의 기록을 지운다', () => {
    markProcessed(db, { commentId: 1, kind: 'issue', repoId: REPO, prNumber: 7 })
    markProcessed(db, { commentId: 2, kind: 'issue', repoId: REPO, prNumber: 8 })
    setPrState(db, REPO, 7, { paused: true })

    expect(forgetPrs(db, REPO, [7])).toBe(1)
    expect(isProcessed(db, 'issue', 1)).toBe(false)
    expect(isProcessed(db, 'issue', 2)).toBe(true)
    expect(getPrState(db, REPO, 7)).toBeUndefined()
  })

  it('빈 목록에 쿼리를 날리지 않는다', () => {
    expect(forgetPrs(db, REPO, [])).toBe(0)
  })
})

describe('감시 조직 (마이그레이션 5)', () => {
  it('추가하고 읽는다', () => {
    upsertWatchedOrg(db, { org: 'acme' })
    const rows = listWatchedOrgs(db)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.org).toBe('acme')
    expect(rows[0]?.enabled).toBe(true)
    expect(rows[0]?.intervalSeconds).toBe(60)
  })

  it('주지 않은 필드를 건드리지 않는다', () => {
    // 간격만 바꿀 때 enabled 까지 덮으면 켜 둔 감시가 조용히 꺼진다.
    upsertWatchedOrg(db, { org: 'o', enabled: false, maxPerCycle: 9 })
    upsertWatchedOrg(db, { org: 'o', intervalSeconds: 30 })
    const r = getWatchedOrg(db, 'o')
    expect(r?.enabled).toBe(false)
    expect(r?.maxPerCycle).toBe(9)
    expect(r?.intervalSeconds).toBe(30)
  })

  it('켜진 것만 돌려주는 목록이 따로 있다', () => {
    upsertWatchedOrg(db, { org: 'on' })
    upsertWatchedOrg(db, { org: 'off', enabled: false })
    expect(activeWatchedOrgs(db).map((r) => r.org)).toEqual(['on'])
  })

  it('폴링 성공이 이전 오류를 지운다', () => {
    // 남겨 두면 이미 회복된 실패를 계속 보여준다.
    upsertWatchedOrg(db, { org: 'o' })
    recordPoll(db, 'o', 'gh 실패')
    expect(getWatchedOrg(db, 'o')?.lastError).toBe('gh 실패')
    recordPoll(db, 'o')
    expect(getWatchedOrg(db, 'o')?.lastError).toBeNull()
    expect(getWatchedOrg(db, 'o')?.lastPolledAt).toBeGreaterThan(0)
  })

  it('지운다', () => {
    upsertWatchedOrg(db, { org: 'o' })
    expect(removeWatchedOrg(db, 'o')).toBe(true)
    expect(removeWatchedOrg(db, 'o')).toBe(false)
    expect(listWatchedOrgs(db)).toEqual([])
  })
})

describe('체크박스 트리거 기록', () => {
  const t = (triggerKey: string, commentId = 100, prNumber = 7) => ({
    repoId: 'r',
    prNumber,
    commentId,
    triggerKey,
  })

  it('돌린 것을 기억한다', () => {
    markFired(db, t('autofix:commit'))
    expect(firedKeys(db, 'r', 7)).toEqual(new Set(['100:autofix:commit']))
  })

  it('같은 키를 두 번 기록해도 터지지 않는다 — 재시도가 죽으면 안 된다', () => {
    markFired(db, t('autofix:commit'))
    markFired(db, t('autofix:commit'))
    expect(firedKeys(db, 'r', 7).size).toBe(1)
  })

  it('전달 방식이 다르면 다른 요청이다', () => {
    markFired(db, t('autofix:commit'))
    markFired(db, t('autofix:stacked_pr'))
    expect(firedKeys(db, 'r', 7).size).toBe(2)
  })

  it('다른 PR 의 기록은 섞이지 않는다', () => {
    markFired(db, t('autofix:commit', 100, 7))
    markFired(db, t('autofix:commit', 200, 8))
    expect(firedKeys(db, 'r', 7)).toEqual(new Set(['100:autofix:commit']))
  })

  it('잊으면 다시 돌 수 있다', () => {
    markFired(db, t('autofix:commit'))
    expect(forgetFired(db, 100, ['autofix:commit'])).toBe(1)
    expect(firedKeys(db, 'r', 7).size).toBe(0)
  })

  it('빈 목록을 주면 아무것도 지우지 않는다 — 전부 지우면 재실행 폭주다', () => {
    markFired(db, t('autofix:commit'))
    expect(forgetFired(db, 100, [])).toBe(0)
    expect(firedKeys(db, 'r', 7).size).toBe(1)
  })

  it('PR 기록을 통째로 지운다', () => {
    markFired(db, t('autofix:commit', 100, 7))
    markFired(db, t('fix_ci:stacked_pr', 101, 7))
    markFired(db, t('autofix:commit', 200, 8))
    expect(forgetPrTriggers(db, 'r', 7)).toBe(2)
    expect(firedKeys(db, 'r', 8).size).toBe(1)
  })
})
