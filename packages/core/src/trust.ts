import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * 리포 신뢰 검사 (ADR-0010).
 *
 * P4 실측으로 `--safe-mode --restricted --strict-mcp-config` 가 훅·MCP·설정
 * 파일을 실제로 격리한다는 것을 확인했다. 그래서 신뢰 판정은 **더 이상 유일한
 * 방어선이 아니다** — 다중 방어의 한 겹이다.
 *
 * 그럼에도 유지하는 이유:
 * - 플래그 의미가 상위 버전에서 바뀔 수 있다 (실측 검증이 회귀를 잡지만
 *   사후적이다)
 * - 사용자가 **자기 리포에 무엇이 있는지 알아야 한다.** 포크 PR 을 리뷰할 때
 *   `.claude/settings.json` 훅이 있다는 사실 자체가 정보다
 *
 * **리뷰를 거부하지 않는다.** 경고하고 진행한다 — 격리가 실제로 동작하므로
 * 거부는 과잉이고, 거부하면 사용자가 신뢰 목록을 형식적으로 채우게 된다.
 */

/** 리포가 실행 가능한 것을 담고 있는지 나타내는 파일들 */
export const RISKY_REPO_FILES = [
  '.claude/settings.json',
  '.claude/settings.local.json',
  '.mcp.json',
] as const

export type TrustFinding = {
  /** 발견된 위험 파일 (리포 루트 기준) */
  files: string[]
  /** 신뢰 목록에 있나 */
  trusted: boolean
}

/** 리포에 실행 가능 설정이 있는지 본다. 내용은 읽지 않는다 — 존재만 본다 */
export async function scanRiskyFiles(repoRoot: string): Promise<string[]> {
  const found: string[] = []
  await Promise.all(
    RISKY_REPO_FILES.map(async (rel) => {
      try {
        await readFile(join(repoRoot, rel))
        found.push(rel)
      } catch {
        // 없으면 없는 것이다
      }
    }),
  )
  // 순서를 고정한다 — 경고 문구가 실행마다 달라지면 안 된다.
  return found.sort()
}

/**
 * 사용자에게 보여줄 경고. 신뢰하면 경고하지 않는다.
 *
 * 경고는 **무엇이 막혀 있는지도 말한다.** "위험하다"만 말하면 사용자가 무엇을
 * 해야 하는지 모르고, 실제로는 격리되어 있으므로 불필요하게 겁을 준다.
 */
export function trustWarning(f: TrustFinding, repoId: string): string | undefined {
  if (f.trusted || f.files.length === 0) return undefined
  return [
    `신뢰 목록에 없는 리포에 실행 가능 설정이 있다: ${f.files.join(', ')}`,
    '리뷰 세션은 --safe-mode·--restricted·--strict-mcp-config 로 실행되므로',
    '이 훅과 MCP 서버는 **실행되지 않는다.** 그래도 알고 있어야 할 정보다.',
    `이 리포를 신뢰하려면: veriqo trust ${repoId}`,
  ].join('\n')
}
