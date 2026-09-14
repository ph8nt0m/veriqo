import { eq } from 'drizzle-orm'
import type { Db } from './db.js'
import { repos } from './schema.js'

/**
 * 리포 신뢰 목록 (ADR-0010).
 *
 * P4 실측 이후 신뢰 판정은 **유일한 방어선이 아니다** — `--safe-mode`·
 * `--restricted`·`--strict-mcp-config` 가 훅·MCP·설정 파일을 실제로 격리한다.
 * 신뢰 목록은 그 플래그의 의미가 상위 버전에서 바뀌는 경우를 대비한 한 겹이고,
 * 사용자에게 "이 리포가 훅을 갖고 있다"를 알리는 통로다.
 */

export type RepoRow = typeof repos.$inferSelect

export function upsertRepo(
  db: Db,
  input: { repoId: string; path: string; defaultBranch?: string },
): RepoRow {
  const existing = db.select().from(repos).where(eq(repos.repoId, input.repoId)).get()
  if (existing !== undefined) {
    // 경로가 바뀔 수 있다 (클론을 옮기거나 워크트리를 쓴다). 신뢰는 유지한다.
    const changed =
      existing.path !== input.path ||
      (input.defaultBranch !== undefined && existing.defaultBranch !== input.defaultBranch)
    if (!changed) return existing
    return db
      .update(repos)
      .set({
        path: input.path,
        ...(input.defaultBranch !== undefined ? { defaultBranch: input.defaultBranch } : {}),
      })
      .where(eq(repos.id, existing.id))
      .returning()
      .get()
  }
  return db
    .insert(repos)
    .values({
      repoId: input.repoId,
      path: input.path,
      ...(input.defaultBranch !== undefined ? { defaultBranch: input.defaultBranch } : {}),
    })
    .returning()
    .get()
}

export function setTrusted(db: Db, repoId: string, trusted: boolean): boolean {
  const res = db.update(repos).set({ trusted }).where(eq(repos.repoId, repoId)).run()
  return res.changes > 0
}

/** 등록되지 않은 리포는 신뢰하지 않는다 — fail-closed */
export function isTrusted(db: Db, repoId: string): boolean {
  return db.select().from(repos).where(eq(repos.repoId, repoId)).get()?.trusted === true
}

export function findRepo(db: Db, repoId: string): RepoRow | undefined {
  return db.select().from(repos).where(eq(repos.repoId, repoId)).get()
}

export function listRepos(db: Db): RepoRow[] {
  return db.select().from(repos).all()
}
