import { REVIEW_DISALLOWED } from '@veriqo/core'

/**
 * Finishing Touches 쓰기 세션 정책 (ADR-0018 Part 5 · ADR-0010).
 *
 * 리뷰는 읽기 전용 하드 락을 유지한다. 수정은 **별도 세션**이고, 그 세션에만
 * `Write`·`Edit`·`Bash` 가 열린다. 두 세션을 섞지 않는 것이 이 파일의 전부다.
 *
 * 문을 열면서 닫아 두는 것들:
 * - **네트워크**(`WebFetch`·`WebSearch`)와 MCP — 수정하라고 연 문이 유출
 *   경로가 되면 안 된다
 * - **간접 실행**(`Task`·`Workflow`·`Skill`) — 하위 에이전트는 별도 정책을
 *   가질 수 있어 우리 락을 우회한다
 * - **영속 스케줄**(`Cron*`·`ScheduleWakeup`·`Monitor`) — 세션이 끝난 뒤에도 남는다
 * - `safeMode` 로 **리포의 훅·스킬·플러그인** — 수정 대상 리포가 우리 세션에서
 *   코드를 실행하게 두면 공급망 경로가 된다
 *
 * `bypassPermissions` 는 어떤 경로에서도 쓰지 않는다.
 *
 * `--restricted` 가 `Bash` 를 지우지 않는다는 것은 실측으로 확인했다 —
 * `--tools` 에 넣으면 `init` 이벤트에 그대로 나타나고 호출도 성공한다.
 */

/** 쓰기 세션이 쓰는 툴. 리뷰의 셋에 수정·실행을 더한 것이다 */
export const WRITE_TOOLS: readonly string[] = ['Read', 'Grep', 'Glob', 'Bash', 'Write', 'Edit']

export const WRITE_SESSION_POLICY = {
  tools: WRITE_TOOLS,
  allowedTools: WRITE_TOOLS,
  // 열어 준 것만 빼고 리뷰의 금지 목록을 그대로 쓴다.
  disallowedTools: REVIEW_DISALLOWED.filter((t) => !WRITE_TOOLS.includes(t)),
  strictMcpConfig: true,
  // 수정 대상 리포의 훅·스킬·플러그인이 우리 세션에서 실행되지 않게 한다.
  safeMode: true,
  restricted: true,
  // 프롬프트가 필요한 호출은 거부한다. 무인 실행이므로 물어볼 사람이 없다.
  permissionMode: 'dontAsk',
} as const

/**
 * 쓰기 세션을 열 수 있는가 (ADR-0018 Part 5).
 *
 * 네 관문을 **전부** 통과해야 한다. 하나라도 빠지면 자동 리뷰가 수정을
 * 유발하거나, 신뢰하지 않는 코드가 우리 권한으로 실행된다.
 */
export type WriteGateInput = {
  /** 사용자가 명시적으로 요청했나. **자동 리뷰는 수정을 유발하지 않는다** */
  explicitTrigger: boolean
  /** 리포가 신뢰 목록에 있나 (ADR-0010) */
  trusted: boolean
  /** 이 액션이 설정에서 켜져 있나 */
  actionEnabled: boolean
  /** 같은 브랜치에 이미 몇 번 커밋했나. 루프 방지 */
  commitsThisBranch?: number
}

/** 같은 브랜치에 직접 커밋할 수 있는 최대 횟수 (ADR-0018 Part 3) */
export const MAX_DIRECT_COMMITS = 3

export type WriteGateDecision = { allow: true } | { allow: false; reason: string }

export function canOpenWriteSession(input: WriteGateInput): WriteGateDecision {
  // **명시적 트리거가 먼저다.** 나머지가 다 통과해도 이것이 없으면 안 된다 —
  // 자동 리뷰가 코드를 고치기 시작하면 되돌릴 방법이 사용자에게 없다.
  if (!input.explicitTrigger) {
    return {
      allow: false,
      reason: '명시적 요청이 없다 — 자동 리뷰는 코드를 고치지 않는다',
    }
  }
  if (!input.trusted) {
    return {
      allow: false,
      reason: '신뢰하지 않는 리포다 — `veriqo trust` 로 등록해야 수정할 수 있다',
    }
  }
  if (!input.actionEnabled) {
    return { allow: false, reason: '이 액션이 설정에서 꺼져 있다' }
  }
  const commits = input.commitsThisBranch ?? 0
  if (commits >= MAX_DIRECT_COMMITS) {
    // 루프 방지. 우리 커밋이 새 리뷰를 부르고 그 리뷰가 또 수정을 부르는 고리를 끊는다.
    return {
      allow: false,
      reason: `이 브랜치에 이미 ${commits}번 커밋했다 (상한 ${MAX_DIRECT_COMMITS}) — 무한 반복을 막는다`,
    }
  }
  return { allow: true }
}

/**
 * 정책이 새지 않았는지 확인한다.
 *
 * 툴 목록을 손으로 고치다 `WebFetch` 하나를 빠뜨리는 것을 막는다. 테스트가
 * 아니라 **런타임 단정**인 이유: 정책은 설정으로 바뀔 수 있고, 그때 조용히
 * 열리면 안 된다.
 */
export function assertWritePolicySane(): void {
  const denied = new Set(WRITE_SESSION_POLICY.disallowedTools)
  const mustDeny = [
    'WebFetch',
    'WebSearch',
    'mcp__*',
    'Task',
    'Workflow',
    'Skill',
    'CronCreate',
    'ScheduleWakeup',
    'SendMessage',
  ]
  for (const t of mustDeny) {
    if (!denied.has(t)) {
      throw new Error(`쓰기 세션 정책에 ${t} 금지가 빠졌다 — 유출·우회 경로가 열린다`)
    }
  }
  if ((WRITE_SESSION_POLICY.permissionMode as string) === 'bypassPermissions') {
    throw new Error('쓰기 세션이 bypassPermissions 를 쓰려 한다 (ADR-0010 위반)')
  }
}
