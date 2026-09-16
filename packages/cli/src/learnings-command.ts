import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { ReviewError, repoIdentity, repoRoot } from '@veriqo/core'
import { LEARNED_FILE, needsWrite, renderLearnedFile, rowToLearning } from '@veriqo/learnings'
import { closeDb, listLearnings, openDb, updateLearning } from '@veriqo/store'
import type { CommandIo } from './review-command.js'

/**
 * `veriqo learnings` — 목록 · 승인 · `.veriqo/learned.md` 내보내기 (ADR-0008).
 *
 * 대시보드가 주된 표면이지만 CLI 가 있어야 하는 이유: **파일 승격은 git 작업**
 * 이고, 사람들은 그것을 터미널에서 한다. 대시보드 버튼이 커밋까지 하게 만들면
 * 되돌리기 어려운 쪽이 클릭 하나가 된다.
 */

export type LearningsFlags = {
  cwd?: string
  /** `.veriqo/learned.md` 를 쓴다 */
  export?: boolean
  /** 승인할 id */
  approve?: number
  /** 거부할 id */
  reject?: number
  json?: boolean
}

export async function learningsCommand(flags: LearningsFlags, io: CommandIo): Promise<number> {
  const cwd = flags.cwd ?? process.cwd()
  const root = await repoRoot(cwd)
  if (root === undefined) throw new ReviewError(`git 리포가 아니다: ${cwd}`)
  const repoId = await repoIdentity(root)

  const db = openDb()
  try {
    if (flags.approve !== undefined || flags.reject !== undefined) {
      const id = flags.approve ?? flags.reject
      if (id === undefined) return 2
      const status = flags.approve !== undefined ? 'approved' : 'rejected'
      const row = updateLearning(db, id, { status })
      if (row === undefined) {
        io.stderr(`learning #${id} 가 없다`)
        return 1
      }
      io.stdout(`#${id} → ${status}: ${row.text}`)
      return 0
    }

    const rows = listLearnings(db, { repoId }).map(rowToLearning)

    if (flags.export === true) {
      const path = join(root, LEARNED_FILE)
      const next = renderLearnedFile(rows)
      const current = await readFile(path, 'utf8').catch(() => undefined)
      // **같으면 쓰지 않는다.** 매번 건드리면 워킹 트리가 더러워지고
      // Finishing Touches 가 "커밋되지 않은 변경이 있다"며 거부한다.
      if (!needsWrite(current, next)) {
        io.stdout(`${LEARNED_FILE} 은 이미 최신이다`)
        return 0
      }
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, next, 'utf8')
      const approved = rows.filter((l) => l.status === 'approved').length
      io.stdout(`${LEARNED_FILE} 에 승인된 규약 ${approved}개를 썼다`)
      io.stderr('git 에 커밋하면 팀이 읽는다. 이 파일은 사본이고 정본은 Veriqo DB 다.')
      return 0
    }

    if (flags.json === true) {
      io.stdout(JSON.stringify(rows, null, 2))
      return 0
    }

    if (rows.length === 0) {
      io.stdout('learning 이 없다.')
      return 0
    }
    for (const l of rows) {
      const where = l.filePattern === undefined ? '' : ` (${l.filePattern})`
      const used = l.usageCount === 0 ? '한 번도 안 씀' : `사용 ${l.usageCount}회`
      io.stdout(`#${l.id} [${l.status}] ${l.text}${where} — ${used}`)
    }
    return 0
  } finally {
    closeDb(db)
  }
}
