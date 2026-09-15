import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { GitOptions } from './deliver.js'

const exec = promisify(execFile)

/** SHA-1 40자 · SHA-256 64자. 충돌 출력의 첫 줄이 이것이다 */
const TREE_OID = /^[0-9a-f]{40,64}$/

/**
 * 머지 충돌 시뮬레이션 (ADR-0018 `resolve merge conflict`).
 *
 * **작업 트리를 건드리지 않는다.** `git merge-tree --write-tree` 는 인덱스에도
 * HEAD 에도 쓰지 않고 결과 트리만 만든다 — 리뷰 중에 충돌 여부를 알아야 하는데
 * 진짜 머지를 걸면 사용자가 보던 상태가 사라진다.
 */

export type MergeSimulation =
  | { ok: true; clean: true }
  | { ok: true; clean: false; files: string[] }
  /** 판정하지 못했다. **깨끗하다고 읽히면 안 된다** */
  | { ok: false; reason: string }

/**
 * `base` 를 현재 HEAD 에 머지하면 충돌하는가.
 *
 * 세 번째 상태(`ok: false`)를 둔 이유: git 이 오래됐거나 ref 를 못 찾으면
 * 충돌 여부를 알 수 없는데, 그것을 `clean: true` 로 접으면 충돌 위에 수정을
 * 얹게 된다.
 */
export async function simulateMerge(
  opts: GitOptions & { base: string; head?: string },
): Promise<MergeSimulation> {
  const head = opts.head ?? 'HEAD'
  try {
    // 성공하면 exit 0 + 트리 해시. 충돌하면 exit 1 + 트리·충돌 정보.
    const { stdout } = await exec(
      'git',
      ['merge-tree', '--write-tree', '--name-only', head, opts.base],
      { cwd: opts.repoRoot, maxBuffer: 16 * 1024 * 1024 },
    )
    void stdout
    return { ok: true, clean: true }
  } catch (e) {
    const err = e as { code?: number | string; stdout?: string; stderr?: string }
    // **exit code 로는 구분되지 않는다.** 충돌도, 없는 ref 도 둘 다 1 이다
    // (실측: `merge-tree: x - not something we can merge` → exit 1).
    // 구분은 stdout 에 있다 — 충돌이면 첫 줄이 결과 트리 OID 고, 오류면
    // stdout 이 비어 있다. 이것을 구분하지 않으면 git 오류가 "충돌 없음"으로
    // 읽혀 충돌 위에 수정을 얹게 된다.
    const stdout = err.stdout ?? ''
    if (!TREE_OID.test(stdout.split('\n')[0]?.trim() ?? '')) {
      const msg =
        (err.stderr ?? '').split('\n')[0]?.trim() ??
        `git merge-tree 가 ${String(err.code ?? '알 수 없음')} 로 끝났다`
      return { ok: false, reason: `머지를 시뮬레이션하지 못했다: ${msg}` }
    }
    return { ok: true, clean: false, files: conflictFiles(stdout) }
  }
}

/**
 * `merge-tree --name-only` 출력에서 충돌 파일을 읽는다.
 *
 * 실측한 형식 (git 2.50):
 * ```
 * <트리 OID>
 * a.txt
 * b.txt
 * <빈 줄>
 * Auto-merging a.txt
 * CONFLICT (content): Merge conflict in a.txt
 * ```
 *
 * **첫 줄을 파일로 세지 않는다** — 40자 해시가 파일 이름으로 들어가면
 * 사용자에게 의미 없는 문자열을 보여주게 된다. 빈 줄 뒤는 사람이 읽는
 * 메시지이지 파일이 아니다.
 */
export function conflictFiles(stdout: string): string[] {
  const out: string[] = []
  for (const line of stdout.split('\n').slice(1)) {
    const t = line.trim()
    if (t === '') break
    out.push(t)
  }
  return out
}
