import type { FileDiff } from '../diff/parse.js'

/**
 * 인라인 코멘트를 달 수 있는 줄인가 (ADR-0013).
 *
 * GitHub 은 **diff 안의 줄에만** 리뷰 코멘트를 받는다. 밖이면 422 로 거부하고,
 * 배치 리뷰는 **코멘트 하나가 틀리면 전부 실패한다** — 실측에서
 * `acme-infra#10` 의 정상 지적 3개가 잘못된 앵커 1개 때문에 통째로 사라졌다.
 *
 * 그래서 **보내기 전에 검사한다.** 서버가 거부하게 두면 무엇이 문제였는지도
 * 알 수 없다.
 *
 * 두 가지를 본다:
 * - 줄이 hunk 안에 있나
 * - 범위가 **한 hunk 안에** 들어가나 — 여러 hunk 를 가로지르면 GitHub 이 거부한다
 */

export type LineRange = { start: number; end: number }

/** 파일별로 코멘트 가능한 새 줄 번호 구간 */
export type AnchorIndex = Map<string, LineRange[]>

/**
 * diff 에서 앵커 가능한 구간을 뽑는다.
 *
 * **hunk 단위로 나눈다.** 파일 전체를 하나의 집합으로 접으면 hunk 사이 간격을
 * 가로지르는 범위를 걸러낼 수 없다.
 */
export function buildAnchorIndex(files: readonly FileDiff[]): AnchorIndex {
  const index: AnchorIndex = new Map()
  for (const f of files) {
    if (f.binary) continue
    const ranges: LineRange[] = []
    for (const h of f.hunks) {
      // 새 쪽에 줄 번호가 있는 것만 앵커할 수 있다 (삭제 줄은 RIGHT 에 없다).
      const lines = h.lines.map((l) => l.newLine).filter((n): n is number => n !== undefined)
      if (lines.length === 0) continue
      ranges.push({ start: Math.min(...lines), end: Math.max(...lines) })
    }
    if (ranges.length > 0) index.set(f.path, ranges)
  }
  return index
}

export type AnchorCheck =
  | { ok: true; line: number; startLine?: number }
  | { ok: false; reason: string }

/**
 * finding 의 범위를 앵커로 바꾼다.
 *
 * **고칠 수 있으면 고친다.** 범위가 hunk 를 넘치면 hunk 안으로 좁히고, 아예
 * 밖이면 거부한다. 좁히는 쪽이 버리는 쪽보다 낫다 — 지적 자체는 유효하고
 * 위치만 어긋난 경우가 대부분이다.
 */
export function resolveAnchor(
  index: AnchorIndex,
  file: string,
  lineStart: number,
  lineEnd: number,
): AnchorCheck {
  const ranges = index.get(file)
  if (ranges === undefined) {
    return { ok: false, reason: `${file} 가 diff 에 없다` }
  }

  // 끝 줄이 든 hunk 를 먼저 찾는다. 코멘트는 끝 줄에 달리기 때문이다.
  const host = ranges.find((r) => lineEnd >= r.start && lineEnd <= r.end)
  if (host === undefined) {
    // 끝 줄이 밖이다. 시작 줄이 든 hunk 가 있으면 거기로 옮긴다.
    const alt = ranges.find((r) => lineStart >= r.start && lineStart <= r.end)
    if (alt === undefined) {
      return {
        ok: false,
        reason: `${file}:${lineStart}-${lineEnd} 가 diff 밖이다 (diff 구간: ${describe(ranges)})`,
      }
    }
    // 시작 줄 hunk 안으로 좁힌다.
    return single(alt, lineStart)
  }

  if (lineStart === lineEnd) return { ok: true, line: lineEnd }

  // **같은 hunk 안이어야 한다.** 가로지르면 GitHub 이 거부한다.
  if (lineStart < host.start) {
    // 시작을 hunk 경계로 당긴다. 지적은 유효하고 위치만 넓었다.
    return lineEnd === host.start
      ? { ok: true, line: lineEnd }
      : { ok: true, line: lineEnd, startLine: host.start }
  }
  return { ok: true, line: lineEnd, startLine: lineStart }
}

function single(range: LineRange, line: number): AnchorCheck {
  const clamped = Math.min(Math.max(line, range.start), range.end)
  return { ok: true, line: clamped }
}

function describe(ranges: readonly LineRange[]): string {
  return ranges
    .slice(0, 4)
    .map((r) => `${r.start}-${r.end}`)
    .join(', ')
}
