import {
  installPrePushHook,
  isHookInstalled,
  ReviewError,
  repoIdentity,
  repoRoot,
  scanRiskyFiles,
  uninstallPrePushHook,
} from '@veriqo/core'
import { closeDb, findRepo, listRepos, openDb, setTrusted, upsertRepo } from '@veriqo/store'
import type { CommandIo } from './review-command.js'

/**
 * 관리 커맨드: `install-hook` · `trust` (P11).
 *
 * 둘 다 **사용자 환경을 바꾼다.** 무엇을 어디에 썼는지 항상 경로를 출력한다 —
 * 되돌리는 방법을 모르면 설치하기 꺼려진다.
 */

async function resolveRoot(cwd: string | undefined): Promise<string> {
  const root = await repoRoot(cwd ?? process.cwd())
  if (root === undefined) throw new ReviewError(`git 리포가 아니다: ${cwd ?? process.cwd()}`)
  return root
}

export type HookFlags = {
  cwd?: string
  /** 푸시를 막는다. 기본은 비차단 */
  blocking?: boolean
  failOn?: 'critical' | 'major' | 'minor'
  /** 우리 블록을 제거한다 */
  uninstall?: boolean
}

export async function hookCommand(flags: HookFlags, io: CommandIo): Promise<number> {
  const root = await resolveRoot(flags.cwd)

  if (flags.uninstall === true) {
    const r = await uninstallPrePushHook(root)
    io.stdout(
      r.removed
        ? `pre-push 훅에서 veriqo 구간을 제거했다: ${r.path}`
        : `제거할 veriqo 구간이 없다: ${r.path}`,
    )
    return 0
  }

  const already = await isHookInstalled(root)
  const r = await installPrePushHook(root, {
    ...(flags.blocking === true ? { blocking: true } : {}),
    ...(flags.failOn !== undefined ? { failOn: flags.failOn } : {}),
  })
  const what =
    r.action === 'created'
      ? 'pre-push 훅을 새로 만들었다'
      : r.action === 'updated'
        ? 'pre-push 훅의 veriqo 구간을 교체했다'
        : '기존 pre-push 훅 뒤에 veriqo 구간을 붙였다'
  io.stdout(
    [
      `${what}: ${r.path}`,
      flags.blocking === true
        ? `차단 모드 — ${flags.failOn ?? 'critical'} 이상이면 푸시를 막는다 (git push --no-verify 로 우회)`
        : '비차단 모드 — 결과만 보여주고 푸시는 통과시킨다',
      already ? '' : '제거: veriqo install-hook --uninstall',
    ]
      .filter((l) => l !== '')
      .join('\n'),
  )
  return 0
}

export type TrustFlags = {
  cwd?: string
  /** 등록된 리포를 나열한다 */
  list?: boolean
  /** 신뢰를 해제한다 */
  revoke?: boolean
  /** 대상 리포 식별자. 없으면 현재 리포 */
  target?: string
}

export async function trustCommand(flags: TrustFlags, io: CommandIo): Promise<number> {
  const db = openDb()
  try {
    if (flags.list === true) {
      const rows = listRepos(db)
      if (rows.length === 0) {
        io.stdout('등록된 리포가 없다. 리뷰를 한 번 돌리면 자동으로 등록된다.')
        return 0
      }
      for (const r of rows) {
        io.stdout(`${r.trusted ? '✅' : '  '} ${r.repoId}  ${r.path}`)
      }
      return 0
    }

    const root = await resolveRoot(flags.cwd)
    const repoId = flags.target ?? (await repoIdentity(root))
    // 등록되어 있지 않으면 먼저 등록한다 — 신뢰는 등록된 리포에만 붙는다.
    upsertRepo(db, { repoId, path: root })

    const trusted = flags.revoke !== true
    setTrusted(db, repoId, trusted)

    const risky = await scanRiskyFiles(root)
    io.stdout(
      [
        trusted ? `신뢰 목록에 추가했다: ${repoId}` : `신뢰를 해제했다: ${repoId}`,
        risky.length > 0
          ? `이 리포의 실행 가능 설정: ${risky.join(', ')} (리뷰 세션에서는 실행되지 않는다)`
          : '',
      ]
        .filter((l) => l !== '')
        .join('\n'),
    )
    return 0
  } finally {
    closeDb(db)
  }
}

/** 현재 리포의 신뢰 상태를 읽는다. 리뷰 경로에서 경고에 쓴다 */
export function trustStateOf(repoId: string): { trusted: boolean } {
  const db = openDb()
  try {
    return { trusted: findRepo(db, repoId)?.trusted === true }
  } finally {
    closeDb(db)
  }
}
