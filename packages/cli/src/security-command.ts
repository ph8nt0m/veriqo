import { writeFile } from 'node:fs/promises'
import { ReviewError, repoIdentity, repoRoot, rowToFinding } from '@veriqo/core'
import {
  EXPORT_FORMATS,
  type ExportFormat,
  toAgentMarkdown,
  toCsv,
  toJson,
  toSarif,
} from '@veriqo/security'
import { activeFindings, closeDb, openDb, recentReviews } from '@veriqo/store'
import type { CommandIo } from './review-command.js'

/**
 * `veriqo security --format <형식>` (ADR-0021).
 *
 * **SARIF 가 있는 것이 핵심이다.** GitHub code scanning·IDE·다른 도구가 읽는
 * 표준 형식이라, 우리 결과가 그 생태계에 들어갈 수 있다.
 */

export type SecurityFlags = {
  cwd?: string
  /** `sarif` · `csv` · `json` · `agents`. 기본 `sarif` */
  format?: string
  /** 파일로 쓴다. 없으면 stdout */
  out?: string
  /** 보안 카테고리만. 기본은 전부 */
  securityOnly?: boolean
}

export async function securityCommand(flags: SecurityFlags, io: CommandIo): Promise<number> {
  const format = (flags.format ?? 'sarif') as ExportFormat
  if (!(EXPORT_FORMATS as readonly string[]).includes(format)) {
    io.stderr(`--format 은 ${EXPORT_FORMATS.join(' · ')} 중 하나여야 한다: ${format}`)
    return 2
  }

  const cwd = flags.cwd ?? process.cwd()
  const root = await repoRoot(cwd)
  if (root === undefined) throw new ReviewError(`git 리포가 아니다: ${cwd}`)
  const repoId = await repoIdentity(root)

  const db = openDb()
  try {
    const latest = recentReviews(db, repoId, 20).find((r) => r.status === 'success')
    if (latest === undefined) {
      // **빈 파일을 만들지 않는다.** 내보낼 것이 없는 것과 결함이 없는 것은
      // 다르고, 빈 SARIF 를 CI 에 올리면 "통과"로 읽힌다.
      io.stderr('성공한 리뷰가 없다 — 먼저 `veriqo review` 를 돌려라')
      return 1
    }

    const all = activeFindings(db, latest.id).map(rowToFinding)
    const findings =
      flags.securityOnly === true ? all.filter((f) => f.category === 'security and privacy') : all

    const text =
      format === 'sarif'
        ? toSarif(findings, { version: ENGINE, repoUri: `file://${root}` })
        : format === 'csv'
          ? toCsv(findings)
          : format === 'json'
            ? toJson(findings)
            : toAgentMarkdown(findings, {
                repoId,
                snapshotId: latest.patchId,
                ...(latest.prNumber !== null ? { prNumber: latest.prNumber } : {}),
              })

    if (flags.out === undefined) {
      io.stdout(text)
    } else {
      await writeFile(flags.out, text, 'utf8')
      io.stderr(`${flags.out} 에 ${findings.length}건을 썼다 (리뷰 #${latest.id})`)
    }
    // **0건이어도 그 사실을 말한다.**
    if (findings.length === 0) {
      io.stderr(
        '내보낼 finding 이 0건이다 — 이 리뷰에서 올라온 것이 없다는 뜻이지 안전하다는 뜻이 아니다',
      )
    }
    return 0
  } finally {
    closeDb(db)
  }
}

/** SARIF 에 적는 도구 버전 */
const ENGINE = '0.1.0'
