import { execFile } from 'node:child_process'
import { realpath } from 'node:fs/promises'
import { basename, sep } from 'node:path'
import { promisify } from 'node:util'

/**
 * 끝난 모델 세션이 **남기고 간 프로세스**를 정리한다.
 *
 * Devin 경로는 셸(`exec`)이 열려 있다. 모델이 서버를 `&` 로 띄워 놓고 확인한 뒤
 * 끄지 않으면 세션이 끝나도 그 프로세스는 남는다 — 세션의 프로세스 그룹을 끊어도
 * 소용없다. 셸 명령마다 자기 그룹을 만들고, 셸이 먼저 끝나면 부모가 launchd 로
 * 바뀌어 세션과의 연결이 사라진다.
 *
 * 실측 (2026-09-18): 리뷰 대상 API 서버가 `*:8082` 로 4시간 반 떠 있었고,
 * `node --watch` 와 `head -5` 도 몇 시간씩 남아 있었다. 리뷰 대상 코드가
 * 모든 인터페이스에 열린 채로 돈 것이다.
 *
 * ## 무엇을 끝내나
 *
 * 네 조건을 **모두** 만족하는 프로세스다.
 *
 * - 현재 디렉터리가 세션이 일한 디렉터리 안이다
 * - 그 디렉터리의 첫 세션이 뜬 **뒤에** 시작했다
 * - **이 프로세스의 자손이 아니다.** 우리가 띄운 git·린터·다른 세션은 자손이고,
 *   버려진 것은 부모가 사라져 launchd 밑으로 가 있다
 * - 그 디렉터리에서 일하는 우리 세션이 **하나도 남지 않았다** — 같은 PR 의 본 리뷰와
 *   체크 세션이 한 디렉터리를 같이 쓴다. 한쪽이 끝났다고 다른 쪽이 띄워 둔 것을 끄면 안 된다
 *
 * ## 어디서만 하나
 *
 * **관리 클론 아래에서만** 한다(`sweepLeftoversUnder`). `veriqo review` 는 사용자의
 * 작업 디렉터리에서 돌고, 사용자가 그 사이 띄운 개발 서버를 우리가 끄면 안 된다.
 */

const run = promisify(execFile)

export type ProcessInfo = { pid: number; ppid: number; elapsed: number; name: string }

export type LeftoverDeps = {
  /** 프로세스마다 현재 디렉터리 */
  listCwds: () => Promise<Array<{ pid: number; cwd: string }>>
  /** 모든 프로세스의 부모·경과 시간(초)·이름 */
  listProcesses: () => Promise<ProcessInfo[]>
  kill: (pid: number, signal: NodeJS.Signals) => void
  now: () => number
  /** 이 프로세스. 테스트가 바꾼다 */
  self: number
}

export type SweptProcess = { pid: number; name: string }

const roots = new Set<string>()
const inUse = new Map<string, { count: number; since: number }>()

/**
 * 이 루트 아래에서 일한 세션의 잔여 프로세스를 정리하게 한다.
 *
 * 데몬의 조직 감시가 관리 클론 루트로 부른다. 부르지 않으면 아무것도 끄지 않는다.
 */
export async function sweepLeftoversUnder(root: string): Promise<void> {
  roots.add(await canonical(root))
}

/**
 * 세션이 `dir` 에서 일하기 시작했다. 끝나면 돌려받은 함수를 부른다.
 *
 * 그 디렉터리의 마지막 세션이 끝날 때 정리한다. 관리 루트 밖이면 아무 일도 하지 않는다.
 */
export async function enterSessionDir(
  dir: string,
  onSwept?: (dir: string, killed: readonly SweptProcess[]) => void,
  deps: LeftoverDeps = systemDeps,
): Promise<() => Promise<void>> {
  const key = await canonical(dir)
  if (![...roots].some((r) => inside(key, r))) return async () => {}

  const cur = inUse.get(key)
  if (cur === undefined) inUse.set(key, { count: 1, since: deps.now() })
  else cur.count += 1

  let left = false
  return async () => {
    if (left) return
    left = true
    const u = inUse.get(key)
    if (u === undefined) return
    u.count -= 1
    if (u.count > 0) return
    inUse.delete(key)
    try {
      const killed = await sweepLeftovers(key, u.since, deps)
      if (killed.length > 0) onSwept?.(key, killed)
    } catch {
      // 정리 실패가 리뷰를 실패시키면 안 된다. 다음 세션이 끝날 때 다시 본다.
    }
  }
}

/** `dir` 안에서 `sinceMs` 뒤에 시작한, 우리 자손이 아닌 프로세스를 끝낸다 */
export async function sweepLeftovers(
  dir: string,
  sinceMs: number,
  deps: LeftoverDeps = systemDeps,
): Promise<SweptProcess[]> {
  const inDir = new Set((await deps.listCwds()).filter((p) => inside(p.cwd, dir)).map((p) => p.pid))
  inDir.delete(deps.self)
  if (inDir.size === 0) return []

  const procs = await deps.listProcesses()
  const ours = descendants(procs, deps.self)
  const now = deps.now()
  const targets = procs.flatMap((p) => {
    if (!inDir.has(p.pid) || ours.has(p.pid)) return []
    // `etime` 은 초 단위라 1초 넘게 어긋날 수 있다. 세션보다 **먼저** 있던 것을
    // 잘못 끄는 쪽이 더 나쁘므로 여유는 한쪽으로만 준다.
    if (now - p.elapsed * 1000 < sinceMs - 1000) return []
    return [{ pid: p.pid, name: basename(p.name) }]
  })

  for (const t of targets) {
    try {
      // 모델 세션이 아니라 세션이 버리고 간 프로세스다 — 턴을 끝낼 일이 없으므로
      // SIGINT(ADR-0010)가 아니라 SIGTERM 으로 끝낸다.
      deps.kill(t.pid, 'SIGTERM')
    } catch {
      // 이미 끝났다
    }
  }
  return targets
}

/** `root` 와 그 자손 전부 */
function descendants(procs: readonly ProcessInfo[], root: number): Set<number> {
  const children = new Map<number, number[]>()
  for (const p of procs) children.set(p.ppid, [...(children.get(p.ppid) ?? []), p.pid])
  const out = new Set<number>([root])
  const stack = [root]
  for (let cur = stack.pop(); cur !== undefined; cur = stack.pop()) {
    for (const c of children.get(cur) ?? []) {
      if (out.has(c)) continue
      out.add(c)
      stack.push(c)
    }
  }
  return out
}

function inside(path: string, dir: string): boolean {
  return path === dir || path.startsWith(dir.endsWith(sep) ? dir : dir + sep)
}

/** macOS 의 `/var` → `/private/var` 처럼 lsof 가 보여 주는 경로에 맞춘다 */
async function canonical(path: string): Promise<string> {
  try {
    return await realpath(path)
  } catch {
    return path
  }
}

/** `ps` 의 `etime` — `[[dd-]hh:]mm:ss` — 을 초로 */
export function parseEtime(raw: string): number | undefined {
  const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/.exec(raw.trim())
  if (m === null) return undefined
  const [, d, h, mm, ss] = m
  return Number(d ?? 0) * 86_400 + Number(h ?? 0) * 3600 + Number(mm) * 60 + Number(ss)
}

/** 끝난 코드가 0 이 아니어도 출력은 쓴다 — 읽지 못한 프로세스가 섞이면 그렇게 끝난다 */
async function stdoutOf(cmd: string, args: readonly string[]): Promise<string> {
  try {
    return (await run(cmd, [...args], { maxBuffer: 16 * 1024 * 1024 })).stdout
  } catch (e) {
    return (e as { stdout?: string }).stdout ?? ''
  }
}

const systemDeps: LeftoverDeps = {
  listCwds: async () => {
    const rows: Array<{ pid: number; cwd: string }> = []
    let pid: number | undefined
    for (const line of (await stdoutOf('lsof', ['-d', 'cwd', '-Fpn'])).split('\n')) {
      if (line.startsWith('p')) pid = Number(line.slice(1))
      else if (line.startsWith('n') && pid !== undefined) rows.push({ pid, cwd: line.slice(1) })
    }
    return rows
  },
  listProcesses: async () => {
    const rows: ProcessInfo[] = []
    for (const line of (await stdoutOf('ps', ['-A', '-o', 'pid=,ppid=,etime=,comm='])).split(
      '\n',
    )) {
      const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line)
      if (m === null) continue
      const elapsed = parseEtime(m[3] ?? '')
      if (elapsed === undefined) continue
      rows.push({ pid: Number(m[1]), ppid: Number(m[2]), elapsed, name: (m[4] ?? '').trim() })
    }
    return rows
  },
  kill: (pid, signal) => process.kill(pid, signal),
  now: () => Date.now(),
  self: process.pid,
}
