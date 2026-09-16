import { createSign } from 'node:crypto'
import { readFile } from 'node:fs/promises'

/**
 * GitHub App 설치 토큰 (ADR-0013 개정).
 *
 * ADR-0013 은 "사용자 토큰만" 이었고, 봇 명의를 **Revisit if** 에 적어 뒀다:
 * *"사용자 토큰 명의 코멘트가 실사용에서 문제로 드러나는 경우 → 선택적 봇
 * 명의 경로 설계(권한 트레이드오프 명시)"*. 조직 감시를 켜자 그 조건이
 * 발동했다 — 워크스루와 인라인 코멘트가 전부 사용자 계정으로 올라가서
 * 동료가 사람이 쓴 지적으로 읽는다.
 *
 * ## 무엇을 지키고 무엇을 포기하나
 *
 * 포기: Veriqo 가 **쓰기 권한이 있는 토큰을 만진다.** 이전에는 안 만졌다.
 *
 * 지키는 것 — **`contents` 권한을 요구하지 않는다.** 코드는 로컬 클론에서
 * 읽으므로 API 로 읽을 이유가 없다. 그래서 이 토큰으로는 **리포 코드를 읽을
 * 수 없고**, ADR-0013 의 핵심 주장("Veriqo 가 사용자 코드에 접근할 수 있는
 * 토큰을 갖지 않는다")이 남는다.
 *
 * ## 자격증명 취급
 *
 * - 개인키는 **사용자가 지정한 경로에서 읽기만** 한다. 복사하지 않는다
 * - 설치 토큰은 **메모리에만** 둔다. 디스크에 쓰지 않는다
 * - 둘 다 **로그에 넣지 않는다.** 오류 문자열에 섞여 나가지 않도록 마스킹한다
 * - 토큰은 GitHub 말고 **어디에도 보내지 않는다**
 */

export type AppCredentials = {
  /** GitHub App ID (숫자 문자열) */
  appId: string
  /** 이 조직/계정에 설치된 installation ID */
  installationId: string
  /** 개인키 `.pem` 경로. **내용을 설정에 적지 않는다** */
  privateKeyPath: string
}

export type AppToken = {
  token: string
  /** ISO 8601. GitHub 은 1시간을 준다 */
  expiresAt: string
}

/** 만료 이 시간 전에 미리 갈아 끼운다 — 리뷰 도중에 만료되면 게시가 반쯤 되다 만다 */
const RENEW_BEFORE_MS = 5 * 60 * 1000

/**
 * App JWT.
 *
 * RS256 은 node 내장 `crypto` 로 만든다 — **의존성을 더하지 않는다.**
 * `iat` 를 60초 뒤로 당기는 것은 GitHub 권장이다 (시계 차이).
 */
export function appJwt(appId: string, privateKeyPem: string, now = Date.now()): string {
  const iat = Math.floor(now / 1000) - 60
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const payload = b64url(
    JSON.stringify({
      iat,
      // GitHub 은 10분을 상한으로 둔다. 9분으로 둬서 시계 차이에 여유를 준다.
      exp: iat + 9 * 60,
      iss: appId,
    }),
  )
  const signer = createSign('RSA-SHA256')
  signer.update(`${header}.${payload}`)
  const sig = signer.sign(privateKeyPem).toString('base64url')
  return `${header}.${payload}.${sig}`
}

function b64url(s: string): string {
  return Buffer.from(s, 'utf8').toString('base64url')
}

export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string> },
) => Promise<{
  ok: boolean
  status: number
  json: () => Promise<unknown>
  text: () => Promise<string>
}>

/**
 * 설치 토큰을 받아 온다.
 *
 * **실패를 성공으로 만들지 않는다.** 토큰을 못 받으면 호출자가 사용자 토큰으로
 * 조용히 떨어지는 대신 그 사실을 알아야 한다 — 봇 명의로 올라간다고 믿고 있는데
 * 사용자 명의로 올라가면 그것이 이 기능을 넣은 이유를 무효로 만든다.
 */
export async function fetchInstallationToken(
  creds: AppCredentials,
  deps: { fetch?: FetchLike; readKey?: (path: string) => Promise<string>; now?: number } = {},
): Promise<AppToken> {
  const read = deps.readKey ?? ((p: string) => readFile(p, 'utf8'))
  let pem: string
  try {
    pem = await read(creds.privateKeyPath)
  } catch {
    // **경로만 말한다.** 키 내용은 어떤 경우에도 오류 문자열에 넣지 않는다.
    throw new Error(`GitHub App 개인키를 읽지 못했다: ${creds.privateKeyPath}`)
  }

  const jwt = appJwt(creds.appId, pem, deps.now)
  const doFetch = deps.fetch ?? (globalThis.fetch as unknown as FetchLike)
  const res = await doFetch(
    `https://api.github.com/app/installations/${creds.installationId}/access_tokens`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${jwt}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
    },
  )
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new Error(
      `GitHub App 설치 토큰을 받지 못했다 (HTTP ${res.status}): ${maskCredentials(body).slice(0, 200)}`,
    )
  }
  const raw = (await res.json()) as { token?: unknown; expires_at?: unknown }
  if (typeof raw.token !== 'string' || typeof raw.expires_at !== 'string') {
    throw new Error('GitHub App 설치 토큰 응답 형식이 예상과 다르다')
  }
  return { token: raw.token, expiresAt: raw.expires_at }
}

/**
 * 토큰이 섞여 나가지 않게 가린다.
 *
 * GitHub 토큰은 접두사가 정해져 있다. 오류 본문을 그대로 로그에 실으면
 * 토큰이 로그 파일에 남는다 — **한 번 새면 회수할 수 없다.**
 */
export function maskCredentials(text: string): string {
  return text
    .replace(/\bgh[pousr]_[A-Za-z0-9]{20,}/g, 'gh*_***')
    .replace(/\bv1\.[0-9a-f]{40,}/g, 'v1.***')
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '***')
}

/**
 * 토큰을 메모리에 들고 갱신한다.
 *
 * **디스크에 쓰지 않는다.** 캐시 파일이 생기면 그 파일이 새 공격면이 되고,
 * 1시간짜리 토큰을 굳이 영속화할 이유가 없다.
 */
export class AppTokenSource {
  private cached: AppToken | undefined
  private inFlight: Promise<AppToken> | undefined

  constructor(
    private readonly creds: AppCredentials,
    private readonly deps: { fetch?: FetchLike; readKey?: (p: string) => Promise<string> } = {},
  ) {}

  async token(now = Date.now()): Promise<string> {
    const c = this.cached
    if (c !== undefined && Date.parse(c.expiresAt) - now > RENEW_BEFORE_MS) return c.token
    // 동시에 여러 요청이 들어와도 **한 번만** 받아 온다.
    this.inFlight ??= fetchInstallationToken(this.creds, this.deps).finally(() => {
      this.inFlight = undefined
    })
    const fresh = await this.inFlight
    this.cached = fresh
    return fresh.token
  }
}

/** 설정에서 자격증명을 읽는다. 셋 다 있어야 쓴다 — 반만 설정된 상태로 돌지 않는다 */
export function appCredentialsFrom(
  env: Record<string, string | undefined>,
): AppCredentials | undefined {
  const appId = env.VERIQO_APP_ID?.trim()
  const installationId = env.VERIQO_APP_INSTALLATION_ID?.trim()
  const privateKeyPath = env.VERIQO_APP_PRIVATE_KEY?.trim()
  if (!appId || !installationId || !privateKeyPath) return undefined
  return { appId, installationId, privateKeyPath }
}
