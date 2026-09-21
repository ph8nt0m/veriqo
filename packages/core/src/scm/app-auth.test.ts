import { generateKeyPairSync } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  AppTokenSource,
  AppTokens,
  appCredentialsFrom,
  appJwt,
  fetchInstallationToken,
  maskCredentials,
} from './app-auth.js'

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const pem = privateKey.export({ type: 'pkcs1', format: 'pem' }).toString()

const creds = { appId: '123', installationId: '456', privateKeyPath: '/tmp/key.pem' }
const readKey = async () => pem

const okFetch = (body: unknown, status = 200) =>
  (async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  })) as never

describe('App JWT', () => {
  it('세 부분으로 나뉜다', () => {
    expect(appJwt('123', pem).split('.')).toHaveLength(3)
  })

  it('`iss` 에 App ID 를 넣는다', () => {
    const [, payload] = appJwt('123', pem).split('.')
    const decoded = JSON.parse(Buffer.from(payload ?? '', 'base64url').toString())
    expect(decoded.iss).toBe('123')
  })

  it('`iat` 를 60초 당긴다 — 시계 차이로 거절되지 않게', () => {
    const now = 1_700_000_000_000
    const [, payload] = appJwt('123', pem, now).split('.')
    const d = JSON.parse(Buffer.from(payload ?? '', 'base64url').toString())
    expect(d.iat).toBe(Math.floor(now / 1000) - 60)
  })

  it('만료를 10분 상한 안에 둔다', () => {
    const [, payload] = appJwt('123', pem).split('.')
    const d = JSON.parse(Buffer.from(payload ?? '', 'base64url').toString())
    expect(d.exp - d.iat).toBeLessThanOrEqual(600)
  })
})

describe('설치 토큰', () => {
  it('토큰과 만료를 돌려준다', async () => {
    const t = await fetchInstallationToken(creds, {
      readKey,
      fetch: okFetch({ token: 'ghs_abc', expires_at: '2026-01-01T00:00:00Z' }),
    })
    expect(t.token).toBe('ghs_abc')
  })

  it('**키를 못 읽으면 경로만 말한다** — 키 내용이 오류에 새면 안 된다', async () => {
    await expect(
      fetchInstallationToken(creds, {
        readKey: async () => {
          throw new Error('nope')
        },
      }),
    ).rejects.toThrow('/tmp/key.pem')
  })

  it('실패를 성공으로 만들지 않는다', async () => {
    await expect(
      fetchInstallationToken(creds, {
        readKey,
        fetch: okFetch({ message: 'Bad credentials' }, 401),
      }),
    ).rejects.toThrow('401')
  })

  it('오류 본문의 토큰을 가린다', async () => {
    await expect(
      fetchInstallationToken(creds, {
        readKey,
        fetch: okFetch({ message: 'ghs_SHOULDNOTLEAK0123456789abcdef' }, 403),
      }),
    ).rejects.toThrow(/gh\*_\*\*\*/)
  })

  it('응답 형식이 다르면 거절한다', async () => {
    await expect(
      fetchInstallationToken(creds, { readKey, fetch: okFetch({ nope: 1 }) }),
    ).rejects.toThrow('형식')
  })
})

describe('토큰 캐시', () => {
  it('만료 전에는 다시 받지 않는다', async () => {
    let calls = 0
    const src = new AppTokenSource(creds, {
      readKey,
      fetch: (async () => {
        calls += 1
        return {
          ok: true,
          status: 200,
          json: async () => ({ token: 'ghs_a', expires_at: '2026-01-01T01:00:00Z' }),
          text: async () => '',
        }
      }) as never,
    })
    const at = Date.parse('2026-01-01T00:00:00Z')
    await src.token(at)
    await src.token(at)
    expect(calls).toBe(1)
  })

  it('만료가 가까우면 갈아 끼운다 — 리뷰 도중에 끊기면 게시가 반쯤 되다 만다', async () => {
    let calls = 0
    const src = new AppTokenSource(creds, {
      readKey,
      fetch: (async () => {
        calls += 1
        return {
          ok: true,
          status: 200,
          json: async () => ({ token: `ghs_${calls}`, expires_at: '2026-01-01T01:00:00Z' }),
          text: async () => '',
        }
      }) as never,
    })
    await src.token(Date.parse('2026-01-01T00:00:00Z'))
    // 만료 2분 전 — 갱신 임계(5분) 안이다.
    await src.token(Date.parse('2026-01-01T00:58:00Z'))
    expect(calls).toBe(2)
  })

  it('동시에 불러도 한 번만 받아 온다', async () => {
    let calls = 0
    const src = new AppTokenSource(creds, {
      readKey,
      fetch: (async () => {
        calls += 1
        await new Promise((r) => setTimeout(r, 10))
        return {
          ok: true,
          status: 200,
          json: async () => ({ token: 'ghs_a', expires_at: '2026-01-01T01:00:00Z' }),
          text: async () => '',
        }
      }) as never,
    })
    const at = Date.parse('2026-01-01T00:00:00Z')
    await Promise.all([src.token(at), src.token(at), src.token(at)])
    expect(calls).toBe(1)
  })
})

describe('마스킹', () => {
  it('GitHub 토큰 접두사를 가린다', () => {
    for (const t of ['ghp_0123456789abcdefghijklmn', 'ghs_0123456789abcdefghijklmn']) {
      expect(maskCredentials(`err ${t} end`)).not.toContain(t)
    }
  })

  it('개인키 블록을 통째로 가린다', () => {
    // 끝의 줄바꿈까지 지우지는 않는다. **키 본문이 남지 않는 것**이 요점이다.
    const masked = maskCredentials(`앞 ${pem} 뒤`)
    expect(masked).toContain('***')
    expect(masked).not.toContain('PRIVATE KEY')
    // base64 덩어리가 한 줄도 남으면 안 된다.
    expect(masked).not.toMatch(/[A-Za-z0-9+/]{40,}/)
  })

  it('평범한 문자열은 건드리지 않는다', () => {
    expect(maskCredentials('gh pr view 실패: not found')).toBe('gh pr view 실패: not found')
  })
})

describe('설정 읽기', () => {
  it('App ID 와 개인키는 있어야 쓴다 — 반만 설정된 상태로 돌지 않는다', () => {
    expect(appCredentialsFrom({})).toBeUndefined()
    expect(appCredentialsFrom({ VERIQO_APP_ID: '1' })).toBeUndefined()
    expect(
      appCredentialsFrom({ VERIQO_APP_ID: '1', VERIQO_APP_INSTALLATION_ID: '2' }),
    ).toBeUndefined()
    expect(
      appCredentialsFrom({
        VERIQO_APP_ID: '1',
        VERIQO_APP_INSTALLATION_ID: '2',
        VERIQO_APP_PRIVATE_KEY: '/k.pem',
      }),
    ).toEqual({ appId: '1', installationId: '2', privateKeyPath: '/k.pem' })
  })

  it('설치 id 는 선택이다 — 없으면 조직마다 찾는다', () => {
    expect(appCredentialsFrom({ VERIQO_APP_ID: '1', VERIQO_APP_PRIVATE_KEY: '/k.pem' })).toEqual({
      appId: '1',
      privateKeyPath: '/k.pem',
    })
  })
})

/**
 * 조직마다 설치가 따로다. 한쪽 설치의 토큰으로 다른 쪽에 쓰면 GitHub 이 404 를 준다 —
 * 조직을 하나 더 감시하려면 소유자마다 설치를 찾아야 한다.
 */
describe('조직마다 다른 설치', () => {
  const unpinned = { appId: '123', privateKeyPath: '/tmp/key.pem' }

  /** 설치 조회와 토큰 발급을 구분해 각각 맞는 응답을 낸다 */
  const routed = (installs: Record<string, number>, calls: string[] = []) =>
    (async (url: string) => {
      calls.push(url)
      const org = /orgs\/([^/]+)\/installation$/.exec(url)?.[1]
      if (org !== undefined) {
        // GitHub 은 조직 이름의 대소문자를 구별하지 않는다.
        const id = installs[org.toLowerCase()]
        return id === undefined
          ? { ok: false, status: 404, json: async () => ({}), text: async () => 'not found' }
          : { ok: true, status: 200, json: async () => ({ id }), text: async () => '' }
      }
      if (url.includes('/users/')) {
        return { ok: false, status: 404, json: async () => ({}), text: async () => 'not found' }
      }
      const found = /installations\/(\d+)\/access_tokens/.exec(url)?.[1]
      return {
        ok: true,
        status: 200,
        json: async () => ({ token: `ghs_${found}`, expires_at: '2099-01-01T00:00:00Z' }),
        text: async () => '',
      }
    }) as never

  it('소유자에 설치된 것으로 토큰을 받는다', async () => {
    const t = await fetchInstallationToken(
      unpinned,
      { readKey, fetch: routed({ 'acme-labs': 777 }) },
      'acme-labs',
    )
    expect(t.token).toBe('ghs_777')
  })

  it('설치가 없으면 던진다 — 조용히 사용자 계정으로 떨어지지 않는다', async () => {
    await expect(
      fetchInstallationToken(unpinned, { readKey, fetch: routed({}) }, 'somewhere-else'),
    ).rejects.toThrow(/설치되어 있지 않다/)
  })

  it('소유자를 모르고 고정도 없으면 던진다', async () => {
    await expect(fetchInstallationToken(unpinned, { readKey, fetch: routed({}) })).rejects.toThrow(
      /어느 설치를 쓸지 알 수 없다/,
    )
  })

  it('고정해 두면 그것만 쓴다 — 설치를 찾지 않는다', async () => {
    const calls: string[] = []
    const t = await fetchInstallationToken(
      { ...unpinned, installationId: '456' },
      { readKey, fetch: routed({}, calls) },
      'acme-labs',
    )
    expect(t.token).toBe('ghs_456')
    expect(calls.filter((u) => u.includes('/installation'))).toHaveLength(1)
  })

  it('소유자마다 다른 토큰을 주고, 같은 소유자는 한 번만 찾는다', async () => {
    const calls: string[] = []
    const tokens = new AppTokens(unpinned, {
      readKey,
      fetch: routed({ 'acme': 111, 'acme-labs': 777 }, calls),
    })
    expect(await tokens.for('acme').token()).toBe('ghs_111')
    expect(await tokens.for('Acme-Labs').token()).toBe('ghs_777')
    // 대소문자가 달라도 같은 소유자다. 캐시가 살아 있으면 다시 찾지 않는다.
    expect(await tokens.for('acme-labs').token()).toBe('ghs_777')
    expect(calls.filter((u) => u.endsWith('/installation'))).toHaveLength(2)
  })
})
