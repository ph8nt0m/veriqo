import type { Learning } from './record.js'

/**
 * `.veriqo/learned.md` — 사람이 읽는 사본 (ADR-0008).
 *
 * **SQLite 가 정본이고 이 파일은 사본이다.** 원안에서는 파일이 정본이었으나,
 * 대시보드에서 관리하는 쪽으로 바뀌면서 역할이 뒤집혔다. 그래도 파일을
 * 유지하는 이유는 하나다 — **불투명한 DB 상태가 리뷰 결과를 바꾸면 안 된다.**
 * 내가 읽고, git 에 넣고, PR 로 리뷰할 수 있어야 한다.
 *
 * 사본이라는 사실을 파일 안에 적는다. 안 적으면 누군가 여기를 고치고 왜
 * 반영되지 않는지 찾게 된다.
 */

export const LEARNED_FILE = '.veriqo/learned.md'

const HEADER = [
  '<!-- veriqo:learned:v1 — 이 파일은 생성물이다. 고쳐도 리뷰에 반영되지 않는다. -->',
  '# Veriqo Learnings',
  '',
  '대시보드나 `@veriqo` 명령으로 모은 리포 규약이다.',
  '**정본은 Veriqo 의 DB 이고 이 파일은 사람이 읽는 사본이다** — 여기를 고치지 말고',
  '대시보드에서 고치라. 내용을 되돌리고 싶으면 대시보드에서 지우면 된다.',
  '',
]

export type RenderOptions = {
  /** 언제 만들어졌는지. **기본으로 넣지 않는다** — 매번 diff 가 생긴다 */
  generatedAt?: string
}

/**
 * 승인된 learning 만 파일로 쓴다.
 *
 * 대기·거부를 넣지 않는 이유: 이 파일은 git 에 들어가 팀이 읽는다. 아직
 * 승인되지 않은 제안이 섞이면 무엇이 실제 규약인지 알 수 없다.
 *
 * **타임스탬프를 기본으로 넣지 않는다.** 넣으면 내용이 같아도 매 실행마다
 * diff 가 생겨 커밋이 의미를 잃는다.
 */
export function renderLearnedFile(
  learnings: readonly Learning[],
  opts: RenderOptions = {},
): string {
  const approved = learnings.filter((l) => l.status === 'approved')
  const lines = [...HEADER]
  if (opts.generatedAt !== undefined) lines.push(`_생성: ${opts.generatedAt}_`, '')

  if (approved.length === 0) {
    lines.push('_아직 승인된 규약이 없다._', '')
    return lines.join('\n')
  }

  // 파일 패턴이 있는 것과 없는 것을 나눈다. 섞으면 "이게 어디에 걸리지"를
  // 줄마다 확인해야 한다.
  const global = approved.filter((l) => (l.filePattern ?? '') === '')
  const scoped = approved.filter((l) => (l.filePattern ?? '') !== '')

  if (global.length > 0) {
    lines.push('## 리포 전체', '')
    // **id 로 정렬한다.** 정렬이 없으면 DB 순회 순서에 따라 줄이 뒤섞여
    // 내용이 같아도 diff 가 생긴다.
    for (const l of [...global].sort((a, b) => a.id - b.id)) lines.push(`- ${l.text}`)
    lines.push('')
  }

  if (scoped.length > 0) {
    lines.push('## 경로별', '')
    const byPattern = new Map<string, Learning[]>()
    for (const l of scoped) {
      const key = l.filePattern ?? ''
      byPattern.set(key, [...(byPattern.get(key) ?? []), l])
    }
    for (const key of [...byPattern.keys()].sort()) {
      lines.push(`### \`${key}\``, '')
      for (const l of (byPattern.get(key) ?? []).sort((a, b) => a.id - b.id)) {
        lines.push(`- ${l.text}`)
      }
      lines.push('')
    }
  }

  return lines.join('\n')
}

/**
 * 내용이 바뀌었나.
 *
 * **같으면 쓰지 않는다.** 매 리뷰마다 파일을 건드리면 워킹 트리가 더러워지고,
 * Finishing Touches 가 "커밋되지 않은 변경이 있다"며 거부한다.
 */
export function needsWrite(current: string | undefined, next: string): boolean {
  return current?.trimEnd() !== next.trimEnd()
}
