/**
 * 키보드 단축키 전수 (ADR-0020 navigation).
 *
 * 문서화된 키를 그대로 쓴다. **팔레트가 단축키 레퍼런스를 겸한다** — 나열하는
 * 모든 명령에 실행 키를 표시하므로, 두 곳에 같은 목록을 두지 않는다.
 *
 * `primary view 전환에는 단축키도 팔레트 항목도 없다` — 좌측 레일의 역할이다.
 * 여기에 넣지 않는 것이 의도다.
 */

export type Command =
  | 'next'
  | 'prev'
  | 'open'
  | 'close'
  | 'refresh'
  | 'clearFilter'
  | 'nextLayer'
  | 'prevLayer'
  | 'nextFile'
  | 'prevFile'
  | 'nextContext'
  | 'prevContext'
  | 'comment'
  | 'filesTab'
  | 'diagramsTab'
  | 'toggleUnified'
  | 'toggleLeftRail'
  | 'toggleRightPanel'
  | 'focusMode'
  | 'openProvider'
  | 'search'
  | 'palette'

export type CommandSpec = {
  id: Command
  /** 표시용 키. 팔레트가 이것을 그대로 보여준다 */
  keys: string
  label: string
  /** 팔레트에 나오나. 이동 키는 너무 저수준이라 빼는 편이 읽기 쉽다 */
  inPalette: boolean
}

export const COMMANDS: readonly CommandSpec[] = [
  { id: 'next', keys: 'j', label: '다음 항목', inPalette: false },
  { id: 'prev', keys: 'k', label: '이전 항목', inPalette: false },
  { id: 'open', keys: '⏎', label: '상세 열기', inPalette: false },
  { id: 'close', keys: 'esc', label: '닫기 / 선택 해제', inPalette: false },
  { id: 'nextLayer', keys: 'J', label: '다음 레이어', inPalette: true },
  { id: 'prevLayer', keys: 'K', label: '이전 레이어', inPalette: true },
  { id: 'nextFile', keys: 'L', label: '다음 파일', inPalette: true },
  { id: 'prevFile', keys: 'H', label: '이전 파일', inPalette: true },
  { id: 'nextContext', keys: '⇧J', label: '리뷰 컨텍스트 다음 항목', inPalette: true },
  { id: 'prevContext', keys: '⇧K', label: '리뷰 컨텍스트 이전 항목', inPalette: true },
  { id: 'comment', keys: 'c', label: '현재 항목에 코멘트', inPalette: true },
  { id: 'filesTab', keys: 'f', label: 'Files 탭', inPalette: true },
  { id: 'diagramsTab', keys: 'd', label: 'Diagrams 탭', inPalette: true },
  { id: 'toggleUnified', keys: 'u', label: 'unified / split 전환', inPalette: true },
  { id: 'toggleLeftRail', keys: '[', label: '좌측 레일 접기', inPalette: true },
  { id: 'toggleRightPanel', keys: ']', label: '우측 패널 토글', inPalette: true },
  { id: 'focusMode', keys: 'z', label: '포커스 모드 (코드만)', inPalette: true },
  { id: 'openProvider', keys: 'o', label: 'GitHub 에서 PR 열기', inPalette: true },
  { id: 'search', keys: '/', label: '검색', inPalette: true },
  { id: 'refresh', keys: 'r', label: '새로고침', inPalette: true },
  { id: 'clearFilter', keys: '0', label: '필터 해제', inPalette: true },
  { id: 'palette', keys: '⌘K', label: '커맨드 팔레트', inPalette: false },
]

export type KeyInput = {
  key: string
  /** 입력 필드 안에서는 단축키가 동작하면 안 된다 */
  inEditable?: boolean
  metaKey?: boolean
  ctrlKey?: boolean
  altKey?: boolean
  shiftKey?: boolean
}

/**
 * 키 → 명령.
 *
 * 두 가지를 조심한다:
 * - **수정 키 조합은 통과시키지 않는다.** `⌘R` 을 가로채면 사용자가 브라우저를
 *   다시 로드할 수 없다. 예외는 `⌘K`(팔레트) 하나다 — 문서가 그렇게 정했다.
 * - **대문자와 소문자가 다른 명령이다.** `j` 는 항목 이동이고 `J` 는 레이어
 *   이동이다. `key` 를 소문자로 접으면 둘이 섞인다.
 */
export function resolveKey(e: KeyInput): Command | undefined {
  // ⌘K / Ctrl+K 는 팔레트다. 이것만 수정 키를 허용한다.
  if ((e.metaKey === true || e.ctrlKey === true) && (e.key === 'k' || e.key === 'K')) {
    return 'palette'
  }
  if (e.inEditable === true) {
    // 입력 중에도 Escape 는 살려 둔다 — 팔레트·컴포저를 닫을 방법이 필요하다.
    return e.key === 'Escape' ? 'close' : undefined
  }
  if (e.metaKey === true || e.ctrlKey === true || e.altKey === true) return undefined

  switch (e.key) {
    case 'j':
      return 'next'
    case 'ArrowDown':
      return 'next'
    case 'k':
      return 'prev'
    case 'ArrowUp':
      return 'prev'
    case 'J':
      return 'nextLayer'
    case 'K':
      return 'prevLayer'
    case 'L':
      return 'nextFile'
    case 'H':
      return 'prevFile'
    case 'Enter':
      return 'open'
    case 'Escape':
      return 'close'
    case 'c':
      return 'comment'
    case 'f':
      return 'filesTab'
    case 'd':
      return 'diagramsTab'
    case 'u':
      return 'toggleUnified'
    case '[':
      return 'toggleLeftRail'
    case ']':
      return 'toggleRightPanel'
    case 'z':
      return 'focusMode'
    case 'o':
      return 'openProvider'
    case '/':
      return 'search'
    case '?':
      return 'palette'
    case 'r':
      return 'refresh'
    case '0':
      return 'clearFilter'
    default:
      return undefined
  }
}

/**
 * `⇧J` / `⇧K` 는 리뷰 컨텍스트 패널을 순회한다.
 *
 * 브라우저는 `Shift+j` 를 `key: 'J'` 로 준다 — 그래서 `resolveKey` 는 이 둘을
 * 레이어 이동으로 읽는다. **컨텍스트 패널이 열려 있을 때만** 뜻이 바뀌므로
 * 판정을 분리한다: 상태를 모르는 순수 함수가 둘 중 하나를 고를 수는 없다.
 */
export function contextualize(cmd: Command, panelOpen: boolean): Command {
  if (!panelOpen) return cmd
  if (cmd === 'nextLayer') return 'nextContext'
  if (cmd === 'prevLayer') return 'prevContext'
  return cmd
}

export type PaletteItem = { id: Command; keys: string; label: string }

/**
 * 팔레트 항목을 거른다.
 *
 * **점수를 매기지 않는다.** 항목이 20개 남짓이라 순위가 필요 없고, 순서가
 * 흔들리면 근육 기억이 깨진다 — 같은 질의에 같은 순서가 나와야 한다.
 */
export function filterPalette(
  query: string,
  items: readonly CommandSpec[] = COMMANDS,
): PaletteItem[] {
  const q = query.trim().toLowerCase()
  return items
    .filter((c) => c.inPalette)
    .filter((c) => q === '' || c.label.toLowerCase().includes(q) || c.keys.toLowerCase() === q)
    .map((c) => ({ id: c.id, keys: c.keys, label: c.label }))
}
