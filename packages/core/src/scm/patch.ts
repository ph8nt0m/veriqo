import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseUnifiedDiff } from '../diff/parse.js'
import type { Finding } from '../finding.js'
import { git } from '../git/run.js'

/**
 * `suggestedPatch` → GitHub suggestion 블록 (ADR-0007 · 0013).
 *
 * GitHub 은 suggestion 블록을 **커밋 가능한 제안**으로 렌더한다. 정렬이 어긋나면
 * 사용자가 버튼 한 번으로 **코드를 깨뜨린다.** 그래서 두 관문을 둔다:
 *
 * 1. `git apply --check` — 패치가 실제 워킹 트리에 적용되는가
 * 2. 앵커 검증 — 패치의 new 쪽 범위가 코멘트를 달 줄 범위와 맞는가
 *
 * 하나라도 통과하지 못하면 **suggestion 을 만들지 않는다.** 코멘트 본문은
 * 그대로 게시된다 — 제안만 빠진다. 틀린 제안보다 제안 없음이 낫다.
 */

export type SuggestionResult =
  | { ok: true; suggestion: string; lineStart: number; lineEnd: number }
  | { ok: false; reason: string }

/**
 * 패치가 이 리포에 적용되는지 확인한다.
 *
 * `--check` 는 적용하지 않고 검사만 한다. `git apply` 는 stdin 을 받지만
 * 임시 파일로 주는 편이 오류 메시지가 명확하다.
 */
export async function patchApplies(
  repoRoot: string,
  patch: string,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'veriqo-patch-'))
  const file = join(dir, 'suggested.patch')
  try {
    // 마지막 개행이 없으면 git 이 "corrupt patch" 로 거부한다.
    await writeFile(file, patch.endsWith('\n') ? patch : `${patch}\n`)
    await git(['apply', '--check', '--recount', file], { cwd: repoRoot })
    return { ok: true }
  } catch (e) {
    return {
      ok: false,
      reason: e instanceof Error ? (e.message.split('\n')[0] ?? 'apply 실패') : 'apply 실패',
    }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

/**
 * 패치에서 suggestion 본문(대체될 새 내용)을 뽑는다.
 *
 * 보수적으로 판정한다 — 애매하면 만들지 않는다:
 * - 패치가 **정확히 한 파일**을 건드려야 하고 그 파일이 finding 의 파일이어야 한다
 * - 그 파일에 **훅이 하나**여야 한다 (여러 훅은 한 코멘트로 표현할 수 없다)
 * - 훅의 **old 쪽 범위**가 코멘트 줄 범위와 같아야 한다 — GitHub 은 코멘트가
 *   달린 줄들을 suggestion 내용으로 **대체**하므로, 범위가 어긋나면 엉뚱한
 *   줄이 지워진다
 */
export function patchToSuggestion(patch: string, f: Finding): SuggestionResult {
  let files: ReturnType<typeof parseUnifiedDiff>
  try {
    files = parseUnifiedDiff(patch)
  } catch {
    return { ok: false, reason: '패치를 파싱할 수 없다' }
  }
  if (files.length !== 1) {
    return { ok: false, reason: `패치가 파일 ${files.length}개를 건드린다 (1개여야 한다)` }
  }
  const file = files[0]
  if (file === undefined) return { ok: false, reason: '패치가 비어 있다' }
  if (file.path !== f.file) {
    return { ok: false, reason: `패치 대상(${file.path})이 finding 파일(${f.file})과 다르다` }
  }
  if (file.hunks.length !== 1) {
    return { ok: false, reason: `훅이 ${file.hunks.length}개다 (한 코멘트로 표현할 수 없다)` }
  }
  const hunk = file.hunks[0]
  if (hunk === undefined) return { ok: false, reason: '훅이 없다' }

  // 대체될 원본(old) 줄 범위를 구한다. 삭제·문맥 줄이 old 쪽이다.
  const oldLines = hunk.lines.filter((l) => l.kind !== 'add')
  const oldNums = oldLines.map((l) => l.oldLine).filter((n): n is number => n !== undefined)
  if (oldNums.length === 0) {
    // 순수 추가 패치는 대체할 줄이 없다 — suggestion 으로 표현할 수 없다.
    return { ok: false, reason: '순수 추가 패치는 suggestion 으로 만들 수 없다' }
  }
  const oldStart = Math.min(...oldNums)
  const oldEnd = Math.max(...oldNums)

  if (oldStart !== f.lineStart || oldEnd !== f.lineEnd) {
    return {
      ok: false,
      reason: `패치 범위(${oldStart}-${oldEnd})가 코멘트 범위(${f.lineStart}-${f.lineEnd})와 다르다`,
    }
  }

  // 새 내용 = 유지되는 문맥 + 추가된 줄 (삭제된 줄은 빠진다)
  const replacement = hunk.lines
    .filter((l) => l.kind !== 'del')
    .map((l) => l.text)
    .join('\n')

  return { ok: true, suggestion: replacement, lineStart: oldStart, lineEnd: oldEnd }
}

/**
 * finding 의 제안 패치를 게시 가능한 suggestion 으로 바꾼다.
 *
 * 두 관문을 모두 통과해야 한다. 실패 사유는 버리지 않고 돌려준다 — 왜 제안이
 * 안 붙었는지 물어볼 수 있어야 한다.
 */
export async function buildSuggestion(repoRoot: string, f: Finding): Promise<SuggestionResult> {
  const patch = f.suggestedPatch
  if (patch === undefined || patch.trim() === '') {
    return { ok: false, reason: '제안 패치가 없다' }
  }
  const applies = await patchApplies(repoRoot, patch)
  if (!applies.ok) return { ok: false, reason: `git apply --check 실패: ${applies.reason}` }
  return patchToSuggestion(patch, f)
}
