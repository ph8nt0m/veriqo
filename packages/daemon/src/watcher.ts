import { isDraining } from '@veriqo/core'
import type { Db } from '@veriqo/store'
import { activeWatchedOrgs, recordPoll } from '@veriqo/store'

/**
 * 데몬이 소유하는 조직 감시 루프 (ADR-0012).
 *
 * **감시를 별도 프로세스로 두지 않는다.** 데몬이 이미 떠서 대시보드를 서브하고
 * DB 를 쥐고 있는데 감시만 터미널에 있으면 사용자가 프로세스를 둘 관리해야
 * 하고, "데몬 존재 여부가 보이지 않아야 한다"는 원칙과도 어긋난다.
 *
 * 조직마다 자기 간격으로 돈다. 한 조직의 실패가 다른 조직을 멈추지 않는다.
 */

export type PollFn = (
  org: string,
  opts: { maxPerCycle: number; commands: boolean; failOn?: 'critical' | 'major' | 'minor' },
) => Promise<void>

export type WatcherOptions = {
  db: Db
  /** 한 조직을 한 번 폴링한다. CLI 의 조직 감시와 같은 구현을 주입받는다 */
  poll: PollFn
  onLog?: (line: string) => void
  /** 루프 점검 주기(ms). 조직별 간격과 별개로 목록 변화를 본다 */
  tickMs?: number
}

/** 목록 변화를 얼마나 자주 보나. 대시보드에서 켠 직후 반응해야 한다 */
export const DEFAULT_TICK_MS = 5_000

export type WatcherHandle = {
  stop: () => void
  /** 지금 돌고 있는 조직 */
  running: () => string[]
}

export function startWatcher(opts: WatcherOptions): WatcherHandle {
  const tick = opts.tickMs ?? DEFAULT_TICK_MS
  /** 조직별 마지막 폴링 시각(ms) */
  const lastRun = new Map<string, number>()
  /** 지금 돌고 있는 조직. **같은 조직을 겹쳐 돌리지 않는다** */
  const inFlight = new Set<string>()
  let stopped = false

  const loop = async (): Promise<void> => {
    while (!stopped) {
      try {
        for (const row of activeWatchedOrgs(opts.db)) {
          // 재시작을 기다리는 중이면 새 회차를 돌리지 않는다.
          if (stopped || isDraining()) break
          // 이전 회차가 아직 돌고 있다. 겹쳐 돌리면 같은 PR 을 두 번 리뷰한다.
          if (inFlight.has(row.org)) continue
          const due = (lastRun.get(row.org) ?? 0) + row.intervalSeconds * 1000
          if (Date.now() < due) continue

          lastRun.set(row.org, Date.now())
          inFlight.add(row.org)
          // **기다리지 않는다.** 조직 하나가 오래 걸려도 다른 조직이 돌아야 한다.
          void runOne(row.org, {
            maxPerCycle: row.maxPerCycle,
            commands: row.commands,
            // `null` 은 "막지 않는다"다. 그대로 넘기면 타입이 맞지 않는다.
            ...(row.failOn !== null ? { failOn: row.failOn } : {}),
          })
        }
      } catch (e) {
        // 목록 조회 실패로 루프가 죽으면 안 된다.
        opts.onLog?.(`감시 루프 오류: ${e instanceof Error ? e.message : String(e)}`)
      }
      await sleep(tick)
    }
  }

  const runOne = async (
    org: string,
    cfg: { maxPerCycle: number; commands: boolean; failOn?: 'critical' | 'major' | 'minor' },
  ): Promise<void> => {
    try {
      await opts.poll(org, cfg)
      recordPoll(opts.db, org)
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      opts.onLog?.(`${org} 폴링 실패: ${message}`)
      // **실패를 기록한다.** 화면이 "돌고 있는데 안 되는 중"을 보여줘야 한다.
      try {
        recordPoll(opts.db, org, message)
      } catch {
        // DB 가 닫혔다. 종료 중이므로 무시한다.
      }
    } finally {
      inFlight.delete(org)
    }
  }

  void loop()
  return {
    stop: () => {
      stopped = true
    },
    running: () => [...inFlight],
  }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
