import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/**
 * 데몬 발견 + 포트 자동 할당 (ADR-0012).
 *
 * `127.0.0.1` 에만 바인딩한다. 기본 포트 7391, 점유되어 있으면 증가시키고
 * 실제 포트를 `~/.config/veriqo/daemon.json` 에 기록한다 — CLI 가 이 파일로
 * 데몬을 찾는다. **사용자에게 데몬 존재 여부가 보이지 않아야 한다.**
 */

export const DEFAULT_PORT = 7391
export const HOST = '127.0.0.1'
/** 이 개수만큼 올려 보고 실패하면 포기한다 */
export const PORT_SCAN_RANGE = 20

export function configDir(): string {
  const xdg = process.env.XDG_CONFIG_HOME
  if (xdg !== undefined && xdg !== '') return join(xdg, 'veriqo')
  return join(homedir(), '.config', 'veriqo')
}

export function daemonFilePath(): string {
  return join(configDir(), 'daemon.json')
}

export type DaemonInfo = {
  pid: number
  port: number
  /** 이 데몬이 쓰는 CSRF 토큰. 대시보드가 헤더로 보낸다 */
  token: string
  startedAt: string
  version: string
}

/** 이 포트가 비어 있는지. 바인딩해 보고 바로 닫는다 */
export async function isPortFree(port: number, host = HOST): Promise<boolean> {
  return await new Promise((resolve) => {
    const srv = createServer()
    srv.once('error', () => resolve(false))
    srv.once('listening', () => {
      srv.close(() => resolve(true))
    })
    srv.listen(port, host)
  })
}

/** 비어 있는 포트를 찾는다. 없으면 undefined */
export async function findFreePort(
  start = DEFAULT_PORT,
  range = PORT_SCAN_RANGE,
): Promise<number | undefined> {
  for (let p = start; p < start + range; p += 1) {
    if (await isPortFree(p)) return p
  }
  return undefined
}

export async function writeDaemonInfo(info: DaemonInfo): Promise<string> {
  const path = daemonFilePath()
  await mkdir(dirname(path), { recursive: true })
  // 토큰이 들어 있으므로 소유자만 읽게 한다.
  await writeFile(path, `${JSON.stringify(info, null, 2)}\n`, { mode: 0o600 })
  return path
}

export async function clearDaemonInfo(): Promise<void> {
  await rm(daemonFilePath(), { force: true }).catch(() => {})
}

/** 프로세스가 살아 있나. 신호 0 은 존재 확인만 한다 */
export function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    // EPERM 은 "있지만 내 것이 아니다" — 살아 있는 것으로 본다.
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
 * 떠 있는 데몬을 찾는다.
 *
 * **죽은 데몬의 기록을 믿지 않는다.** pid 가 살아 있는지 확인하고, 죽었으면
 * 기록을 지운다 — 안 지우면 CLI 가 매번 없는 데몬에 붙으려 한다.
 */
export async function discoverDaemon(): Promise<DaemonInfo | undefined> {
  let raw: string
  try {
    raw = await readFile(daemonFilePath(), 'utf8')
  } catch {
    return undefined
  }
  let info: DaemonInfo
  try {
    info = JSON.parse(raw) as DaemonInfo
  } catch {
    // 깨진 기록은 없는 것으로 본다.
    await clearDaemonInfo()
    return undefined
  }
  if (typeof info.port !== 'number' || typeof info.pid !== 'number') {
    await clearDaemonInfo()
    return undefined
  }
  if (!processAlive(info.pid)) {
    await clearDaemonInfo()
    return undefined
  }
  return info
}

export function baseUrl(info: Pick<DaemonInfo, 'port'>): string {
  return `http://${HOST}:${info.port}`
}
