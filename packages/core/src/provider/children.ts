/**
 * 이 프로세스가 띄운 모델 세션들.
 *
 * 세션은 `detached: true` 로 **자기 프로세스 그룹**을 만든다 — 툴 실행·
 * 서브에이전트까지 한 번에 끊으려면 그래야 한다. 그 대가로 부모가 죽어도
 * 함께 죽지 않는다.
 *
 * 실측으로 데몬을 재시작하자 Devin 세션 4개가 ppid 1 로 남아 리뷰 대상 클론
 * 안에서 계속 돌았다. 결과를 받을 쪽이 없으니 하는 일은 전부 버려지고, 그
 * 리뷰 행은 `running` 으로 남아 재리뷰를 막았다.
 *
 * 그래서 띄운 그룹을 여기 적어 두고, 종료할 때 전부 끊는다.
 */

const live = new Set<number>()
let shuttingDown = false

/** 세션을 기록한다. 끝나면 돌려받은 함수를 부른다 */
export function trackChild(pgid: number | undefined): () => void {
  if (pgid === undefined) return () => {}
  live.add(pgid)
  return () => {
    live.delete(pgid)
  }
}

/** 지금 살아 있는 세션 수 */
export function liveChildCount(): number {
  return live.size
}

/**
 * 살아 있는 세션 전부에 SIGINT 를 보낸다. 보낸 수를 돌려준다.
 *
 * **SIGINT 다.** SIGTERM 은 쓰지 않는다 (ADR-0010) — SIGINT 가 턴을 끝낸다.
 */
export function interruptAllChildren(): number {
  let sent = 0
  for (const pgid of live) {
    try {
      process.kill(-pgid, 'SIGINT')
      sent += 1
    } catch {
      // 이미 사라졌다
      live.delete(pgid)
    }
  }
  return sent
}

/** 세션이 전부 끝나기를 기다린다. 시간 안에 끝났으면 true */
export async function waitForChildren(timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (live.size > 0 && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 100))
  }
  return live.size === 0
}

/**
 * 종료가 시작됐다고 표시한다.
 *
 * 세션을 끊으면 진행 중인 리뷰가 실패로 끝난다. 그것을 **리뷰 실패로 기록하거나
 * PR 에 failure 를 올리면 안 된다** — 코드에는 아무 문제가 없고, 다음 실행이
 * 다시 리뷰한다.
 */
export function beginShutdown(): void {
  shuttingDown = true
}

export function isShuttingDown(): boolean {
  return shuttingDown
}
