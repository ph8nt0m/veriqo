/**
 * @veriqo/cli — veriqo 커맨드
 *
 * 엔트리포인트는 `cli.ts` 다. 여기서는 다른 패키지(데몬·플러그인)가 같은 커맨드를
 * 호출할 수 있도록 라이브러리 형태로 내보낸다.
 */

export {
  type HookFlags,
  hookCommand,
  type TrustFlags,
  trustCommand,
  trustStateOf,
} from './admin-commands.js'
export {
  type DaemonFlags,
  type DelegateResult,
  daemonCommand,
  delegateReview,
} from './daemon-command.js'
export { ownerRepoFrom, type PostFlags, postCommand } from './post-command.js'
export {
  type CommandIo,
  formatError,
  type ReviewFlags,
  reviewCommand,
} from './review-command.js'
export {
  DEFAULT_POLL_SECONDS,
  type PrState,
  type WatchFlags,
  watchCommand,
  watchOnce,
} from './watch-command.js'

export const PACKAGE_NAME = '@veriqo/cli' as const
