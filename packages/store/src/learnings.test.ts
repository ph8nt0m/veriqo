import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { closeDb, type Db, openDb } from './db.js'
import {
  addLearning,
  candidateLearnings,
  deleteLearning,
  learningStats,
  listLearnings,
  neverUsedLearnings,
  promoteMergedPr,
  purgeLearnings,
  recordUsage,
  sourcePrs,
  updateLearning,
} from './learnings.js'

let db: Db
let dir: string
const R = 'github.com/acme/app'

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'veriqo-learn-'))
  db = openDb({ path: join(dir, 'test.db') })
})
afterEach(async () => {
  closeDb(db)
  await rm(dir, { recursive: true, force: true })
})

const add = (over: Record<string, unknown> = {}) =>
  addLearning(db, { repoId: R, text: '규칙', ...over })

describe('추가와 조회', () => {
  it('기본은 pending 이고 PR 한정이 아니다', () => {
    const l = add()
    expect(l.status).toBe('pending')
    expect(l.prScoped).toBe(false)
    expect(l.source).toBe('auto')
    expect(l.approvedAt).toBeNull()
  })

  it('승인 상태로 넣으면 승인 시각이 찍힌다', () => {
    expect(add({ status: 'approved' }).approvedAt).not.toBeNull()
  })

  it('출처를 남긴다', () => {
    const l = add({ source: 'chat', createdBy: 'dongjun', sourcePrNumber: 7, prScoped: true })
    expect(l.source).toBe('chat')
    expect(l.createdBy).toBe('dongjun')
    expect(l.sourcePrNumber).toBe(7)
  })

  it('거부된 것은 후보에서 뺀다', () => {
    add({ status: 'approved' })
    add({ status: 'rejected' })
    add()
    expect(candidateLearnings(db, R)).toHaveLength(2)
  })

  it('pending 을 후보에 남긴다 — approval_delay 가 지나면 자동 승인이다', () => {
    add({ status: 'pending' })
    expect(candidateLearnings(db, R).map((r) => r.status)).toEqual(['pending'])
  })
})

describe('사용 기록', () => {
  it('센다', () => {
    const l = add()
    expect(recordUsage(db, [l.id])).toBe(1)
    const after = listLearnings(db)[0]
    expect(after?.usageCount).toBe(1)
    expect(after?.lastUsedAt).not.toBeNull()
  })

  it('빈 목록이면 아무것도 세지 않는다', () => {
    add()
    expect(recordUsage(db, [])).toBe(0)
    expect(listLearnings(db)[0]?.usageCount).toBe(0)
  })

  it('한 번도 안 쓴 것을 찾는다', () => {
    const a = add()
    add()
    recordUsage(db, [a.id])
    expect(neverUsedLearnings(db, R)).toHaveLength(1)
  })
})

describe('소스 PR 스코핑', () => {
  it('머지되면 전역으로 올린다 — 출처는 남는다', () => {
    const l = add({ sourcePrNumber: 7, prScoped: true })
    expect(promoteMergedPr(db, R, 7)).toBe(1)
    const after = listLearnings(db).find((r) => r.id === l.id)
    expect(after?.prScoped).toBe(false)
    expect(after?.sourcePrNumber).toBe(7)
  })

  it('다른 PR 의 것은 건드리지 않는다', () => {
    add({ sourcePrNumber: 7, prScoped: true })
    add({ sourcePrNumber: 9, prScoped: true })
    expect(promoteMergedPr(db, R, 7)).toBe(1)
  })

  it('이미 올라간 것을 다시 올리지 않는다', () => {
    add({ sourcePrNumber: 7, prScoped: false })
    expect(promoteMergedPr(db, R, 7)).toBe(0)
  })

  it('소스 PR 목록을 중복 없이 준다', () => {
    add({ sourcePrNumber: 7 })
    add({ sourcePrNumber: 7 })
    add({ sourcePrNumber: 9 })
    add()
    expect(sourcePrs(db, R)).toEqual([9, 7])
  })
})

describe('편집과 삭제', () => {
  it('승인하면 시각이 찍힌다', () => {
    const l = add()
    expect(updateLearning(db, l.id, { status: 'approved' })?.approvedAt).not.toBeNull()
  })

  it('텍스트를 고치면 updatedAt 이 바뀐다', () => {
    const l = add()
    const after = updateLearning(db, l.id, { text: '새 규칙' })
    expect(after?.text).toBe('새 규칙')
    expect(after?.updatedAt).toBeGreaterThanOrEqual(l.updatedAt)
  })

  it('삭제한다', () => {
    const l = add()
    expect(deleteLearning(db, l.id)).toBe(true)
    expect(deleteLearning(db, l.id)).toBe(false)
  })
})

describe('KPI 카드 4개', () => {
  it('total · active · neverUsed · createdThisWeek', () => {
    const now = Math.floor(Date.now() / 1000)
    const a = add()
    add()
    recordUsage(db, [a.id])
    const s = learningStats(db, R, now)
    expect(s.total).toBe(2)
    expect(s.active).toBe(1)
    expect(s.neverUsed).toBe(1)
    expect(s.createdThisWeek).toBe(2)
  })

  it('30일이 지난 사용은 active 가 아니다', () => {
    const a = add()
    recordUsage(db, [a.id])
    const future = Math.floor(Date.now() / 1000) + 31 * 86_400
    expect(learningStats(db, R, future).active).toBe(0)
  })
})

describe('opt_out', () => {
  it('즉시 지운다 — 비활성화가 아니다', () => {
    add()
    add()
    expect(purgeLearnings(db, R)).toBe(2)
    expect(listLearnings(db)).toHaveLength(0)
  })

  it('리포를 지정하지 않으면 전부 지운다', () => {
    add()
    addLearning(db, { repoId: 'github.com/acme/other', text: 'x' })
    expect(purgeLearnings(db)).toBe(2)
  })
})

describe('필터', () => {
  it('사용자로 거른다', () => {
    add({ createdBy: 'a' })
    add({ createdBy: 'b' })
    expect(listLearnings(db, { createdBy: 'a' })).toHaveLength(1)
  })

  it('상태로 거른다', () => {
    add({ status: 'approved' })
    add()
    expect(listLearnings(db, { status: 'approved' })).toHaveLength(1)
  })

  it('파일 패턴으로 거른다', () => {
    add({ filePattern: 'src/auth' })
    add()
    expect(listLearnings(db, { filePattern: 'src/auth' })).toHaveLength(1)
  })
})
