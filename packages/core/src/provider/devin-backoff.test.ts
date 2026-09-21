import { chmod, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  DEVIN_MAX_SESSIONS,
  devinSlots,
  noteDevinRateLimit,
  restoreDevinSession,
  runDevin,
} from './devin.js'

/**
 * 계정 한도에 걸렸을 때 자리를 스스로 줄인다.
 *
 * 자리를 6으로 올린 근거는 실측 요청량(5분당 51~71회, 걸린 적 있는 수치는 114)인데
 * 여유가 크지 않다. 걸린 수로 계속 두드리면 15분 정지가 반복되므로, 걸리면 줄이고
 * 시간을 두고 하나씩 되돌린다.
 *
 * 자리 수가 모듈 전역이라 파일을 따로 둔다.
 */

/** 떠 있는 동안 표식을 남기고, 끝나기 직전에 동시에 떠 있던 수를 적는다 */
async function fakeDevin(dir: string): Promise<string> {
  const exe = join(dir, 'devin')
  await writeFile(
    exe,
    [
      '#!/bin/sh',
      `mkdir '${dir}/run.'$$`,
      `echo started >> '${dir}/starts'`,
      'sleep 0.3',
      `ls -d '${dir}'/run.* | wc -l >> '${dir}/peaks'`,
      `rmdir '${dir}/run.'$$`,
      `echo '{"findings":[]}'`,
      '',
    ].join('\n'),
  )
  await chmod(exe, 0o755)
  return exe
}

const drain = async (h: ReturnType<typeof runDevin>): Promise<void> => {
  for await (const _ of h.events) {
    // 소진만 한다
  }
}

const peaks = async (dir: string): Promise<number[]> =>
  (await readFile(join(dir, 'peaks'), 'utf8'))
    .trim()
    .split('\n')
    .map((l) => Number(l.trim()))

describe('한도에 걸리면 자리를 줄인다', () => {
  it('절반으로 줄이고, 최소 2 아래로는 내려가지 않는다', () => {
    expect(devinSlots().limit).toBe(DEVIN_MAX_SESSIONS)
    noteDevinRateLimit()
    expect(devinSlots().limit).toBe(Math.floor(DEVIN_MAX_SESSIONS / 2))
    noteDevinRateLimit()
    expect(devinSlots().limit).toBe(2)
    // 더 걸려도 0 이 되지 않는다 — 그러면 리뷰가 영영 시작하지 못한다.
    noteDevinRateLimit()
    expect(devinSlots().limit).toBe(2)
  })

  it('한 번에 다 되돌리지 않는다 — 같은 자리에서 다시 걸린다', () => {
    restoreDevinSession()
    expect(devinSlots().limit).toBe(3)

    // 하나씩만 올라간다.
    for (let i = 0; i < DEVIN_MAX_SESSIONS; i++) restoreDevinSession()
    expect(devinSlots().limit).toBe(DEVIN_MAX_SESSIONS)
    // 설정값을 넘지 않는다.
    restoreDevinSession()
    expect(devinSlots().limit).toBe(DEVIN_MAX_SESSIONS)
  })

  it('줄일 때 떠 있는 세션을 끊지 않는다 — 끊으면 그 일이 통째로 버려진다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-devin-backoff-'))
    const exe = await fakeDevin(dir)
    const handles = Array.from({ length: DEVIN_MAX_SESSIONS }, () =>
      runDevin('x', { cwd: dir, model: 'm', executable: exe }),
    )
    const all = handles.map(drain)
    for (let i = 0; i < 200 && devinSlots().inFlight < DEVIN_MAX_SESSIONS; i++) {
      await new Promise((r) => setTimeout(r, 10))
    }
    noteDevinRateLimit()
    expect(devinSlots().limit).toBe(Math.floor(DEVIN_MAX_SESSIONS / 2))
    await Promise.all(all)
    // 여섯 다 끝까지 돌았다.
    expect(await peaks(dir)).toHaveLength(DEVIN_MAX_SESSIONS)
    expect(devinSlots().inFlight).toBe(0)
  }, 30_000)

  it('줄인 뒤에는 줄어든 수만큼만 띄운다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-devin-backoff-'))
    const exe = await fakeDevin(dir)
    // 앞 테스트를 위해 다시 줄인다.
    noteDevinRateLimit()
    const limit = devinSlots().limit
    expect(limit).toBeLessThan(DEVIN_MAX_SESSIONS)
    await Promise.all(
      Array.from({ length: 8 }, () =>
        drain(runDevin('x', { cwd: dir, model: 'm', executable: exe })),
      ),
    )
    const p = await peaks(dir)
    expect(p).toHaveLength(8)
    expect(Math.max(...p)).toBeLessThanOrEqual(limit)
    // 되돌려 놓는다 — 뒤 테스트가 영향을 받지 않게.
    for (let i = 0; i < DEVIN_MAX_SESSIONS; i++) restoreDevinSession()
    expect(devinSlots().limit).toBe(DEVIN_MAX_SESSIONS)
    // 가짜 세션 8개를 띄운다. 전체 병렬 실행의 부하에서 기본 5초를 넘긴다.
  }, 30_000)
})
