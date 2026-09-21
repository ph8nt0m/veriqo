import { chmod, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { beginShutdown, interruptAllChildren, waitForChildren } from './children.js'
import { runClaude } from './claude.js'
import { DEVIN_MAX_SESSIONS, devinSlots, runDevin } from './devin.js'

/**
 * 종료 중의 경쟁.
 *
 * 종료는 떠 있는 세션에 SIGINT 를 보낸다. 그 세션이 끝나며 비운 자리를 줄 서
 * 있던 호출이 잡으면 데몬이 막 내려가는 순간 새 세션이 떠서 고아가 된다 —
 * 실측으로 재시작 한 번에 3개가 ppid 1 로 남았다.
 *
 * 종료 플래그가 모듈 전역이라 파일을 따로 둔다.
 */
describe('종료가 시작되면 새 세션을 띄우지 않는다', () => {
  it('줄 서 있던 호출이 비운 자리를 잡아도 띄우지 않는다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-shutdown-race-'))
    const exe = join(dir, 'devin')
    const starts = join(dir, 'starts')
    await writeFile(exe, ['#!/bin/sh', `echo x >> '${starts}'`, 'sleep 30', ''].join('\n'))
    await chmod(exe, 0o755)

    // 자리를 다 채우고 하나를 줄 세운다.
    const handles = Array.from({ length: DEVIN_MAX_SESSIONS + 1 }, () =>
      runDevin('x', { cwd: dir, model: 'm', executable: exe }),
    )
    const outcomes = handles.map(async (h) => {
      try {
        for await (const _ of h.events) {
          // 소진만 한다
        }
        return 'done'
      } catch (e) {
        return e instanceof Error ? e.message : String(e)
      }
    })
    for (let i = 0; i < 200 && devinSlots().queued === 0; i++) {
      await new Promise((r) => setTimeout(r, 20))
    }
    expect(devinSlots()).toMatchObject({ inFlight: DEVIN_MAX_SESSIONS, queued: 1 })
    // 넷이 **실제로 떴을 때까지** 기다린다 — 뜨기 전에 끊으면 시작 표식이 없다.
    const started = async (): Promise<number> =>
      (await readFile(starts, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).length
    for (let i = 0; i < 200 && (await started()) < DEVIN_MAX_SESSIONS; i++) {
      await new Promise((r) => setTimeout(r, 20))
    }

    beginShutdown()
    expect(interruptAllChildren()).toBe(DEVIN_MAX_SESSIONS)
    expect(await waitForChildren(10_000)).toBe(true)
    const results = await Promise.all(outcomes)

    // 뜬 것은 처음 넷뿐이다 — 다섯 번째는 자리를 잡고도 띄우지 않았다.
    expect((await readFile(starts, 'utf8')).trim().split('\n')).toHaveLength(DEVIN_MAX_SESSIONS)
    expect(results.filter((r) => r.includes('데몬 종료 중'))).toHaveLength(1)
    expect(devinSlots()).toMatchObject({ inFlight: 0, queued: 0 })
  }, 20_000)

  it('claude 도 띄우지 않는다', () => {
    // 위 테스트가 이미 종료를 표시했다.
    expect(() => runClaude('x', { cwd: tmpdir(), executable: '/bin/true' })).toThrow(/데몬 종료 중/)
  })
})
