import { readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * 자격증명을 **재시작에도 살아남게** 둔다.
 *
 * 웹훅 시크릿과 GitHub App 자격증명은 `process.env` 에서만 읽고 있었다. 그래서
 * 데몬을 띄울 때 env 를 빼먹으면:
 *
 * - 웹훅은 **올바른 서명까지 401 로 막는다.** 실제로 한 번 그렇게 됐다 —
 *   fail-closed 자체는 맞지만, 설정을 깜빡한 것이 곧 기능 정지가 된다
 * - App 자격증명이 없으면 `post-command` 가 **조용히 사용자 토큰으로 떨어진다.**
 *   리뷰가 봇이 아니라 사람 명의로 올라가고, 아무도 그 사실을 모른다
 *
 * 둘째가 특히 나쁘다. 실패가 눈에 보이지 않고, 눈에 보일 때쯤이면 이미 동료가
 * 사람이 쓴 지적으로 읽은 뒤다.
 *
 * ## 파일을 읽지만 값을 옮겨 적지 않는다
 *
 * 개인키는 여전히 **경로만** 담는다. 이 파일에 키 내용을 넣지 않는다 —
 * 사본이 늘면 지워야 할 곳도 늘어난다 (ADR-0013).
 */

export type StoredCredentials = {
  webhookSecret?: string
  appId?: string
  installationId?: string
  privateKeyPath?: string
  /**
   * OpenRouter API 키.
   *
   * **이 키가 있다고 OpenRouter 로 돌지 않는다.** 프로바이더는 따로 고른다 —
   * 키만 넣어 뒀는데 리뷰 대상 코드가 밖으로 나가기 시작하면 안 된다.
   */
  openrouterApiKey?: string
  /** OpenRouter 모델 id. 예: `stealth/union-alpha` */
  openrouterModel?: string
}

export function defaultCredentialsPath(home = homedir()): string {
  return join(home, '.config', 'veriqo', 'credentials.json')
}

export class CredentialsError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CredentialsError'
  }
}

/**
 * 자격증명 파일을 읽는다.
 *
 * **없으면 `undefined` 다** — 설정하지 않은 것은 오류가 아니다. 하지만 있는데
 * 읽을 수 없으면 **던진다.** 깨진 파일을 조용히 무시하면 "설정했는데 왜 안
 * 되지"를 디버깅할 수 없고, 그 상태로 도는 데몬은 사용자 명의로 리뷰를 올린다.
 */
export function loadCredentialsFile(
  path = defaultCredentialsPath(),
): StoredCredentials | undefined {
  let stat: ReturnType<typeof statSync>
  try {
    stat = statSync(path)
  } catch {
    return undefined
  }

  /**
   * **다른 사용자가 읽을 수 있으면 거부한다.**
   *
   * 웹훅 시크릿이 새면 공개 인터넷에서 리뷰를 실행시킬 수 있다. `ssh` 가
   * 개인키에 같은 검사를 하는 이유와 같다 — 경고만 하고 읽으면 아무도 안 고친다.
   */
  const mode = stat.mode & 0o777
  if ((mode & 0o077) !== 0) {
    throw new CredentialsError(
      `${path} 의 권한이 ${mode.toString(8).padStart(3, '0')} 이다 — 다른 사용자가 읽을 수 있다. \`chmod 600 ${path}\` 로 고쳐라`,
    )
  }

  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'))
  } catch (e) {
    // **내용을 오류에 싣지 않는다.** 깨진 JSON 조각에 시크릿이 들어 있을 수 있다.
    throw new CredentialsError(
      `${path} 를 읽지 못했다: ${e instanceof Error ? e.name : 'JSON 파싱 실패'}`,
    )
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new CredentialsError(`${path} 는 JSON 객체여야 한다`)
  }

  const out: StoredCredentials = {}
  for (const key of [
    'webhookSecret',
    'appId',
    'installationId',
    'privateKeyPath',
    'openrouterApiKey',
    'openrouterModel',
  ] as const) {
    const v = (raw as Record<string, unknown>)[key]
    if (v === undefined || v === null) continue
    // 숫자로 적힌 appId 를 받아 준다 — JSON 에서 따옴표를 빠뜨리기 쉽다.
    if (typeof v === 'number' && Number.isInteger(v)) {
      out[key] = String(v)
      continue
    }
    if (typeof v !== 'string') {
      throw new CredentialsError(`${path} 의 \`${key}\` 는 문자열이어야 한다`)
    }
    const t = v.trim()
    if (t !== '') out[key] = t
  }
  return out
}

/**
 * 파일 값을 `env` 에 **없는 것만** 채운다.
 *
 * **env 가 이긴다.** 명시적으로 준 값이 파일에 적힌 값에 덮이면, 한 번만
 * 다르게 띄워 보려는 것이 불가능해진다.
 *
 * 무엇을 채웠는지 **이름만** 돌려준다 — 값은 로그에 넣지 않는다.
 */
export function applyCredentials(
  env: Record<string, string | undefined>,
  stored: StoredCredentials | undefined,
): string[] {
  if (stored === undefined) return []
  const map: ReadonlyArray<[keyof StoredCredentials, string]> = [
    ['webhookSecret', 'VERIQO_WEBHOOK_SECRET'],
    ['appId', 'VERIQO_APP_ID'],
    ['installationId', 'VERIQO_APP_INSTALLATION_ID'],
    ['privateKeyPath', 'VERIQO_APP_PRIVATE_KEY'],
    ['openrouterApiKey', 'VERIQO_OPENROUTER_API_KEY'],
    ['openrouterModel', 'VERIQO_OPENROUTER_MODEL'],
  ]
  const filled: string[] = []
  for (const [key, envName] of map) {
    const value = stored[key]
    if (value === undefined) continue
    if ((env[envName]?.trim() ?? '') !== '') continue
    env[envName] = value
    filled.push(envName)
  }
  return filled
}
