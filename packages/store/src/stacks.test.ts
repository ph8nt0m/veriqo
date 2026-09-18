import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { closeDb, type Db, openDb } from './db.js'
import { deleteStack, findStack, MAX_SNAPSHOTS, recentStacks, saveStack } from './stacks.js'

let db: Db
let dir: string
const R = 'github.com/acme/app'

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'veriqo-stack-'))
  db = openDb({ path: join(dir, 'test.db') })
})
afterEach(async () => {
  closeDb(db)
  await rm(dir, { recursive: true, force: true })
})

const save = (over: Record<string, unknown> = {}) =>
  saveStack(db, {
    snapshotId: 'snap1',
    repoId: R,
    origin: 'generated',
    layers: [{ number: 1, title: 'L1' }],
    notes: [],
    ...over,
  })

describe('스택 저장', () => {
  it('저장하고 읽는다', () => {
    expect(save().saved).toBe(true)
    const row = findStack(db, 'snap1')
    expect(row?.origin).toBe('generated')
    expect(row?.layers).toHaveLength(1)
  })

  it('같은 스냅샷은 다시 만들지 않는다 — 레이어가 흔들리면 앵커가 깨진다', () => {
    save()
    const again = save({ layers: [{ number: 1, title: '다른 제목' }] })
    expect(again.saved).toBe(false)
    expect(again.reason).toContain('고정한다')
    // `?.` 뒤에 바로 `.title` 을 붙이면 stack 이 없을 때 TypeError 가 난다 —
    // 단언 실패가 아니라 예외라서 무엇이 틀렸는지 안 보인다.
    const kept = findStack(db, 'snap1')?.layers[0] as { title: string } | undefined
    expect(kept?.title).toBe('L1')
  })

  it('합성이 정상 생성을 덮지 않는다 — 좋은 데이터를 잃으면 안 된다', () => {
    save({ origin: 'generated' })
    const r = save({ origin: 'synthetic', layers: [], notes: ['실패'] })
    expect(r.saved).toBe(false)
    expect(r.reason).toContain('합성으로 덮지 않았다')
    expect(findStack(db, 'snap1')?.origin).toBe('generated')
  })

  it('합성은 정상 생성으로 덮인다 — 재시도가 성공하면 올라와야 한다', () => {
    save({ origin: 'synthetic', layers: [], notes: ['실패'] })
    expect(save({ origin: 'generated' }).saved).toBe(true)
    expect(findStack(db, 'snap1')?.origin).toBe('generated')
  })

  it('복구 기록을 남긴다 — 사용자에게 보여 준다', () => {
    save({ origin: 'repaired', notes: ['ghost.ts 를 뺐다'] })
    expect(findStack(db, 'snap1')?.notes).toEqual(['ghost.ts 를 뺐다'])
  })

  it('아직 안 만든 자리는 무엇도 덮지 않는다', () => {
    save({ origin: 'generated' })
    expect(save({ origin: 'deferred', notes: ['열 때 만든다'] }).saved).toBe(false)
    expect(findStack(db, 'snap1')?.origin).toBe('generated')
  })

  it('아직 안 만든 자리는 만든 것으로 덮인다 — 열었을 때 만든 결과가 올라와야 한다', () => {
    save({ origin: 'deferred', notes: ['열 때 만든다'] })
    expect(save({ origin: 'generated' }).saved).toBe(true)
    expect(findStack(db, 'snap1')?.origin).toBe('generated')
    // 생성이 실패하면 합성으로라도 바뀐다 — "만드는 중"에 영원히 머물면 안 된다.
    save({ snapshotId: 'snap2', origin: 'deferred', notes: [] })
    expect(save({ snapshotId: 'snap2', origin: 'synthetic', notes: ['실패'] }).saved).toBe(true)
  })

  it('없는 스냅샷은 undefined 다', () => {
    expect(findStack(db, 'nope')).toBeUndefined()
  })
})

describe('스냅샷 목록', () => {
  it('리포별로 나눈다', () => {
    save({ snapshotId: 'a' })
    save({ snapshotId: 'b', repoId: 'other' })
    expect(recentStacks(db, R)).toHaveLength(1)
  })

  it('25개를 넘지 않는다 — 오래된 것은 앵커가 이미 옮겨졌다', () => {
    for (let i = 0; i < MAX_SNAPSHOTS + 5; i += 1) save({ snapshotId: `s${i}` })
    expect(recentStacks(db, R)).toHaveLength(MAX_SNAPSHOTS)
  })

  it('더 큰 limit 을 줘도 상한을 넘지 않는다', () => {
    for (let i = 0; i < MAX_SNAPSHOTS + 5; i += 1) save({ snapshotId: `s${i}` })
    expect(recentStacks(db, R, 999)).toHaveLength(MAX_SNAPSHOTS)
  })

  it('지운다', () => {
    save()
    expect(deleteStack(db, 'snap1')).toBe(true)
    expect(deleteStack(db, 'snap1')).toBe(false)
  })
})
