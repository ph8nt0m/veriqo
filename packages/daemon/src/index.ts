/**
 * @veriqo/daemon — Hono 서버 + SSE + 정적 자산 (ADR-0012).
 *
 * 단일 프로세스가 API·진행률 스트림·대시보드를 모두 제공한다.
 * `127.0.0.1` 에만 바인딩하고, 인증 없이 바인딩을 넓히는 것은 거부한다.
 */

export {
  baseUrl,
  clearDaemonInfo,
  configDir,
  type DaemonInfo,
  DEFAULT_PORT,
  daemonFilePath,
  discoverDaemon,
  findFreePort,
  HOST,
  isPortFree,
  PORT_SCAN_RANGE,
  processAlive,
  writeDaemonInfo,
} from './discovery.js'
export {
  AuthThrottle,
  type BlameLine,
  bundledDashboardDir,
  checkBasicAuth,
  checkHost,
  checkOrigin,
  DaemonError,
  type DaemonHandle,
  hostNameOf,
  insideRepo,
  isPublicHost,
  MIN_PASSWORD_LENGTH,
  omitNullish,
  PURGE_CONFIRM,
  parseBlame,
  parsePublicUrl,
  prUrlOf,
  type ReviewRequestBody,
  type ServerOptions,
  startDaemon,
} from './server.js'
export { rowToFindingView } from './views.js'
export {
  DEFAULT_TICK_MS,
  type PollFn,
  startWatcher,
  type WatcherHandle,
  type WatcherOptions,
} from './watcher.js'

export const PACKAGE_NAME = '@veriqo/daemon' as const
