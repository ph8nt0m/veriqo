import { chmod, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { GH_RETRIES, GithubAdapter, isTransient } from './github.js'

/**
 * GitHub 호출의 일시적 실패는 다시 부른다.
 *
 * 실측 (2026-09-23 03시대): GitHub 로 가는 호출이 30분 사이에 7번 죽었고
 * (`i/o timeout` · `TLS handshake timeout` · `fetch failed`) 그중 둘이 **리뷰 전체를
 * 실패로 만들었다.** acme-handbook#277 은 5분을 돌아 `description violated` 까지
 * 판정해 놓고 워크스루 코멘트를 올리다 죽어서 그 판정이 통째로 사라졌다 — DB 에
 * 리뷰 행조차 남지 않았다.
 *
 * 큰 PR 은 25분을 돈다. 그 끝의 코멘트 POST 하나가 25분을 버릴 수 있다.
 */
describe('일시적 실패 판정', () => {
  it('실측된 네트워크 문구를 일시적으로 본다', () => {
    for (const m of [
      'dial tcp 20.200.245.245:443: i/o timeout',
      'net/http: TLS handshake timeout',
      'fetch failed',
      'ECONNRESET',
      'socket hang up',
    ]) {
      expect(isTransient({ stderr: `gh: ${m}` }), m).toBe(true)
    }
  })

  it('5xx 와 429 는 다시 부른다', () => {
    expect(isTransient({ stderr: 'HTTP 503: Service Unavailable' })).toBe(true)
    expect(isTransient({ stderr: 'HTTP 429: rate limit exceeded' })).toBe(true)
  })

  /**
   * 4xx 를 다시 부르면 같은 답이 온다. 재시도는 지연만 늘리고, 그 지연이 리뷰
   * 자리를 붙잡는다.
   */
  it('4xx 는 다시 부르지 않는다 — 다시 불러도 같다', () => {
    expect(isTransient({ stderr: 'HTTP 404: Not Found' })).toBe(false)
    expect(isTransient({ stderr: 'HTTP 403: Resource not accessible' })).toBe(false)
    expect(isTransient({ stderr: 'HTTP 422: Validation Failed' })).toBe(false)
  })

  it('모르는 문구는 다시 부르지 않는다 — 영구 실패를 세 번 두드리지 않는다', () => {
    expect(isTransient({ stderr: 'something we have never seen' })).toBe(false)
    expect(isTransient({})).toBe(false)
  })
})

/** 호출 횟수를 세고, 처음 `failTimes` 번은 주어진 문구로 죽는 가짜 `gh` */
async function fakeGh(dir: string, failTimes: number, stderr: string): Promise<string> {
  const exe = join(dir, 'gh')
  await writeFile(
    exe,
    [
      '#!/bin/sh',
      `echo call >> '${dir}/calls'`,
      `n=$(wc -l < '${dir}/calls' | tr -d ' ')`,
      `if [ "$n" -le ${failTimes} ]; then`,
      `  echo '${stderr}' >&2`,
      '  exit 1',
      'fi',
      `echo '{"ok":true}'`,
      '',
    ].join('\n'),
  )
  await chmod(exe, 0o755)
  return exe
}

const calls = async (dir: string): Promise<number> =>
  (await readFile(join(dir, 'calls'), 'utf8')).trim().split('\n').filter(Boolean).length

describe('다시 부르기', () => {
  it('일시적 실패 뒤 성공하면 리뷰를 잃지 않는다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-gh-retry-'))
    const gh = await fakeGh(dir, 1, 'net/http: TLS handshake timeout')
    const logs: string[] = []
    const adapter = new GithubAdapter({
      repoRoot: dir,
      executable: gh,
      onLog: (l) => logs.push(l),
    })
    await expect(
      adapter.setStatusCheck({ owner: 'o', repo: 'r', number: 1 }, 'sha', {
        state: 'success',
        description: 'ok',
      }),
    ).resolves.not.toThrow()
    expect(await calls(dir)).toBe(2)
    // 조용히 넘기지 않는다 — 네트워크가 나쁘다는 것이 보여야 한다.
    expect(logs.join(' ')).toContain('다시 부른다')
  }, 30_000)

  it('계속 실패하면 상한에서 포기한다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-gh-retry-'))
    const gh = await fakeGh(dir, 99, 'dial tcp: i/o timeout')
    const adapter = new GithubAdapter({ repoRoot: dir, executable: gh })
    await expect(
      adapter.setStatusCheck({ owner: 'o', repo: 'r', number: 1 }, 'sha', {
        state: 'success',
        description: 'ok',
      }),
    ).rejects.toThrow()
    expect(await calls(dir)).toBe(GH_RETRIES)
  }, 30_000)

  it('4xx 는 한 번만 부른다 — 재시도가 자리를 붙잡지 않게', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-gh-retry-'))
    const gh = await fakeGh(dir, 99, 'HTTP 404: Not Found')
    const adapter = new GithubAdapter({ repoRoot: dir, executable: gh })
    await expect(
      adapter.setStatusCheck({ owner: 'o', repo: 'r', number: 1 }, 'sha', {
        state: 'success',
        description: 'ok',
      }),
    ).rejects.toThrow()
    expect(await calls(dir)).toBe(1)
  }, 30_000)
})
