import type { Triaged, TriageSection, ViewableFinding } from './types'
import { TRIAGE_ORDER } from './vocab'

/**
 * 선택 · 키보드 이동.
 *
 * 순서는 **triage 순서**다. severity 로 다시 정렬하지 않는다 — 섹션 자체가
 * 읽는 순서를 정하고, 그 안의 정렬은 데몬이 이미 했다.
 */

export type FlatEntry = {
  section: TriageSection
  finding: ViewableFinding
}

/** 4섹션을 triage 순서로 평탄화한다. 키보드 이동의 유일한 순서 정의다 */
export function flatten(triaged: Triaged): FlatEntry[] {
  const out: FlatEntry[] = []
  for (const section of TRIAGE_ORDER) {
    for (const finding of triaged[section] as ViewableFinding[]) {
      out.push({ section, finding })
    }
  }
  return out
}

export function totalCount(triaged: Triaged): number {
  return TRIAGE_ORDER.reduce((n, s) => n + triaged[s].length, 0)
}

/**
 * 다음 선택. **끝에서 멈춘다** — 순환하면 j 를 누르고 있던 사용자가 어디로
 * 갔는지 모른다.
 *
 * 선택이 없으면 방향과 무관하게 첫 항목을 고른다. 빈 목록이면 undefined.
 */
export function move(
  ids: readonly string[],
  current: string | undefined,
  delta: number,
): string | undefined {
  if (ids.length === 0) return undefined
  if (current === undefined) return ids[0]
  const i = ids.indexOf(current)
  // 선택했던 finding 이 필터로 사라졌다. 목록 처음으로 돌아간다.
  if (i < 0) return ids[0]
  const next = Math.max(0, Math.min(ids.length - 1, i + delta))
  return ids[next]
}

export type KeyAction =
  | { kind: 'next' }
  | { kind: 'prev' }
  | { kind: 'open' }
  | { kind: 'close' }
  | { kind: 'refresh' }
  | { kind: 'clearFilter' }

export type KeyInput = {
  key: string
  /** 입력 필드 안에서는 단축키가 동작하면 안 된다 */
  inEditable?: boolean
  metaKey?: boolean
  ctrlKey?: boolean
  altKey?: boolean
}

/**
 * 키 → 동작. **수정 키가 눌린 조합은 무시한다** — `⌘R` 을 가로채면 사용자가
 * 브라우저를 다시 로드할 수 없다.
 */
export function keyAction(e: KeyInput): KeyAction | undefined {
  if (e.inEditable === true) return undefined
  if (e.metaKey === true || e.ctrlKey === true || e.altKey === true) return undefined
  switch (e.key) {
    case 'j':
    case 'ArrowDown':
      return { kind: 'next' }
    case 'k':
    case 'ArrowUp':
      return { kind: 'prev' }
    case 'Enter':
      return { kind: 'open' }
    case 'Escape':
      return { kind: 'close' }
    case 'r':
      return { kind: 'refresh' }
    case '0':
      return { kind: 'clearFilter' }
    default:
      return undefined
  }
}

/**
 * 단축키 안내. 화면 아래에 그대로 렌더한다.
 *
 * **전수를 여기 두지 않는다** — 커맨드 팔레트(`⌘K`)가 레퍼런스를 겸하므로
 * 여기는 가장 자주 쓰는 것만 둔다 (`keys.ts` 의 `COMMANDS` 가 정본).
 */
export const KEY_HINTS: ReadonlyArray<{ keys: string; label: string }> = [
  { keys: 'j / k', label: '이동' },
  { keys: '⏎', label: '상세' },
  { keys: 'esc', label: '닫기' },
  { keys: 'r', label: '새로고침' },
  { keys: '0', label: '필터 해제' },
]
