import { chmod, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { withQueuePriority } from '../review/priority.js'
import { DEVIN_MAX_SESSIONS, devinSlots, parseMaxSessions, runDevin } from './devin.js'

/**
 * 계정 전체의 Devin 동시 세션 한도.
 *
 * 무료 모델은 짧은 창의 요청량 제한이 있다. 리뷰 안의 동시 실행을 6으로
 * 올리자 15분 만에 걸렸다. PR 이 여럿 몰려도 **합쳐서** 넘지 않아야 한다.
 *
 * 세마포어가 모듈 전역이라 파일을 따로 둔다.
 */

/** 떠 있는 동안 자기 표식을 남기고, 끝나기 직전에 동시에 떠 있던 수를 적는다 */
async function fakeDevin(dir: string): Promise<string> {
  const exe = join(dir, 'devin')
  await writeFile(
    exe,
    [
      '#!/bin/sh',
      `mkdir '${dir}/run.'$$`,
      'sleep 0.4',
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

describe('Devin 동시 세션 한도', () => {
  it('기본은 8이다 — 6 도 병목이었다 (몰릴 때 47분 대기, 그 사이 머지됨)', () => {
    expect(DEVIN_MAX_SESSIONS).toBe(8)
  })

  it('PR 이 몰려도 합쳐서 한도를 넘지 않는다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-devin-slots-'))
    const exe = await fakeDevin(dir)

    // 리뷰 두 개가 각자 동시 실행 6 으로 한꺼번에 부른 것과 같다.
    const handles = Array.from({ length: DEVIN_MAX_SESSIONS * 2 }, () =>
      runDevin('리뷰하라', { cwd: dir, model: 'm', executable: exe }),
    )
    let maxInFlight = 0
    let maxQueued = 0
    const sampler = setInterval(() => {
      const s = devinSlots()
      maxInFlight = Math.max(maxInFlight, s.inFlight)
      maxQueued = Math.max(maxQueued, s.queued)
    }, 20)
    await Promise.all(handles.map(drain))
    clearInterval(sampler)

    // **프로세스 수로** 확인한다 — 세마포어의 셈만 믿지 않는다.
    const peaks = (await readFile(join(dir, 'peaks'), 'utf8'))
      .trim()
      .split('\n')
      .map((l) => Number(l.trim()))
    expect(peaks).toHaveLength(DEVIN_MAX_SESSIONS * 2)
    expect(Math.max(...peaks)).toBeLessThanOrEqual(DEVIN_MAX_SESSIONS)
    expect(maxInFlight).toBe(DEVIN_MAX_SESSIONS)
    // 넘친 것은 버리지 않고 줄을 세운다.
    expect(maxQueued).toBeGreaterThan(0)
    expect(devinSlots()).toMatchObject({ inFlight: 0, queued: 0 })
  })

  it('줄 서 있다가 취소되면 띄우지 않고 자리도 새지 않는다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-devin-slots-'))
    const exe = await fakeDevin(dir)

    const running = Array.from({ length: DEVIN_MAX_SESSIONS }, () =>
      runDevin('x', { cwd: dir, model: 'm', executable: exe }),
    )
    const queued = runDevin('x', { cwd: dir, model: 'm', executable: exe })
    const all = [...running.map(drain), drain(queued)]
    // 다섯 번째가 줄에 설 때까지 기다린다.
    for (let i = 0; i < 100 && devinSlots().queued === 0; i++) {
      await new Promise((r) => setTimeout(r, 10))
    }
    expect(devinSlots().queued).toBe(1)
    await queued.cancel()
    await Promise.all(all)

    const peaks = (await readFile(join(dir, 'peaks'), 'utf8')).trim().split('\n')
    expect(peaks).toHaveLength(DEVIN_MAX_SESSIONS)
    expect(devinSlots()).toMatchObject({ inFlight: 0, queued: 0 })
  })
})

describe('Devin 세션 자리의 줄 순서', () => {
  /**
   * 자리가 꽉 찼을 때 **먼저 줄 선 PR 의 세션**이 먼저 뜬다.
   *
   * 부른 순서대로 주면, 거의 끝난 PR 의 검증 세션이 방금 들어온 PR 의 본 리뷰
   * (25~35분) 뒤에 선다 — 먼저 온 PR 이 뒤에 온 PR 을 기다린다.
   */
  it('나중에 불렀어도 먼저 줄 선 PR 의 세션이 먼저 뜬다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-devin-order-'))
    const exe = join(dir, 'devin')
    await writeFile(
      exe,
      [
        '#!/bin/sh',
        // 프롬프트는 `--prompt-file` 로 온다. 마지막 인자는 `-p` 다.
        'prev=""; for a; do if [ "$prev" = "--prompt-file" ]; then file="$a"; last=$(cat "$a"); fi; prev="$a"; done',
        // 프롬프트 끝의 표식을 시작 순서대로 적는다.
        `echo "$last" | tail -1 >> '${dir}/order'`,
        // 자리 하나만 먼저 비운다 — 둘이 한꺼번에 비면 뜨는 순서가 경합한다.
        'case "$last" in *fill-0*) sleep 0.2 ;; *) sleep 0.8 ;; esac',
        `echo '{"findings":[]}'`,
        '',
      ].join('\n'),
    )
    await chmod(exe, 0o755)

    // 자리 4개를 먼저 채운다.
    const fill = Array.from({ length: DEVIN_MAX_SESSIONS }, (_, i) =>
      runDevin(`fill-${i}`, { cwd: dir, model: 'm', executable: exe }),
    )
    const filling = fill.map(drain)
    for (let i = 0; i < 100 && devinSlots().inFlight < DEVIN_MAX_SESSIONS; i++) {
      await new Promise((r) => setTimeout(r, 10))
    }

    // 늦게 온 PR 이 먼저 부르고, 먼저 온 PR 이 나중에 부른다.
    const late = withQueuePriority(2_000, async () => {
      await drain(runDevin('late', { cwd: dir, model: 'm', executable: exe }))
    })
    for (let i = 0; i < 100 && devinSlots().queued < 1; i++) {
      await new Promise((r) => setTimeout(r, 10))
    }
    const early = withQueuePriority(1_000, async () => {
      await drain(runDevin('early', { cwd: dir, model: 'm', executable: exe }))
    })
    for (let i = 0; i < 100 && devinSlots().queued < 2; i++) {
      await new Promise((r) => setTimeout(r, 10))
    }
    await Promise.all([...filling, late, early])

    const order = (await readFile(join(dir, 'order'), 'utf8')).trim().split('\n')
    // 첫 빈자리는 먼저 줄 선 PR 이 받는다.
    expect(order.slice(DEVIN_MAX_SESSIONS)).toEqual(['early', 'late'])
  })
})

describe('한도 설정 읽기', () => {
  it('양의 정수만 받는다 — 나머지는 기본값', () => {
    expect(parseMaxSessions('8')).toBe(8)
    expect(parseMaxSessions(' 2 ')).toBe(2)
    for (const bad of [undefined, '', '0', '-1', '2.5', 'abc']) {
      expect(parseMaxSessions(bad), String(bad)).toBe(8)
    }
  })
})
