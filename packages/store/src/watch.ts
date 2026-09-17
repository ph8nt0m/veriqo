import { desc, eq } from 'drizzle-orm'
import type { Db } from './db.js'
import { watchedOrgs } from './schema.js'

/**
 * 데몬이 감시하는 조직 (ADR-0012).
 *
 * 대시보드가 쓰고 데몬이 읽는다. **설정 파일이 아니라 DB 인 이유**: 둘이 같은
 * 파일을 두고 경합하지 않게 하고, 마지막 폴링 결과 같은 런타임 상태를 같은
 * 자리에 둘 수 있기 때문이다.
 */

export type WatchedOrgRow = typeof watchedOrgs.$inferSelect

export type WatchedOrgInput = {
  org: string
  enabled?: boolean
  intervalSeconds?: number
  maxPerCycle?: number
  commands?: boolean
  /** `null` 을 주면 **끈다**. `undefined` 는 "건드리지 않는다"이다 */
  failOn?: 'critical' | 'major' | 'minor' | null
}

export function listWatchedOrgs(db: Db): WatchedOrgRow[] {
  return db.select().from(watchedOrgs).orderBy(desc(watchedOrgs.createdAt)).all()
}

/** 감시 중이고 켜져 있는 것만. 데몬 루프가 쓴다 */
export function activeWatchedOrgs(db: Db): WatchedOrgRow[] {
  return db.select().from(watchedOrgs).where(eq(watchedOrgs.enabled, true)).all()
}

export function getWatchedOrg(db: Db, org: string): WatchedOrgRow | undefined {
  return db.select().from(watchedOrgs).where(eq(watchedOrgs.org, org)).get()
}

/**
 * 조직을 추가하거나 설정을 바꾼다.
 *
 * **주지 않은 필드는 건드리지 않는다.** 대시보드가 간격만 바꿀 때 `enabled`
 * 까지 덮으면 켜 둔 감시가 조용히 꺼진다.
 */
export function upsertWatchedOrg(db: Db, input: WatchedOrgInput): WatchedOrgRow {
  const set = {
    ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
    ...(input.intervalSeconds !== undefined ? { intervalSeconds: input.intervalSeconds } : {}),
    ...(input.maxPerCycle !== undefined ? { maxPerCycle: input.maxPerCycle } : {}),
    ...(input.commands !== undefined ? { commands: input.commands } : {}),
    // `null` 과 `undefined` 를 구별한다 — 끄는 것과 안 건드리는 것은 다르다.
    ...(input.failOn !== undefined ? { failOn: input.failOn } : {}),
  }
  const values = {
    org: input.org,
    enabled: input.enabled ?? true,
    intervalSeconds: input.intervalSeconds ?? 60,
    maxPerCycle: input.maxPerCycle ?? 5,
    commands: input.commands ?? true,
    failOn: input.failOn ?? null,
  }

  // 바꿀 것이 없으면 `DO NOTHING` 이다. 빈 `set` 을 주면 drizzle 이 거부하는데,
  // 그것은 **이미 감시 중인 조직을 다시 추가하는** 흔한 경로다.
  if (Object.keys(set).length === 0) {
    db.insert(watchedOrgs).values(values).onConflictDoNothing().run()
    const row = getWatchedOrg(db, input.org)
    if (row === undefined) throw new Error(`감시 조직을 만들지 못했다: ${input.org}`)
    return row
  }

  return (
    db
      .insert(watchedOrgs)
      .values(values)
      // 이미 있으면 **준 것만** 바꾼다.
      .onConflictDoUpdate({ target: watchedOrgs.org, set })
      .returning()
      .get()
  )
}

export function removeWatchedOrg(db: Db, org: string): boolean {
  return db.delete(watchedOrgs).where(eq(watchedOrgs.org, org)).run().changes > 0
}

/**
 * 폴링 결과를 기록한다.
 *
 * 성공이면 **이전 오류를 지운다.** 남겨 두면 화면이 이미 회복된 실패를
 * 계속 보여주고, 사용자가 고쳐야 할 것이 있다고 오해한다.
 */
export function recordPoll(db: Db, org: string, error?: string): void {
  db.update(watchedOrgs)
    .set({
      lastPolledAt: Math.floor(Date.now() / 1000),
      lastError: error ?? null,
    })
    .where(eq(watchedOrgs.org, org))
    .run()
}
