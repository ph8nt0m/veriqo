import { describe, expect, it } from 'vitest'
import { mapPool, Semaphore } from './pool.js'

const tick = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms))

describe('세마포어', () => {
  it('한도를 넘겨 실행하지 않는다', async () => {
    const sem = new Semaphore(2)
    let peak = 0
    let running = 0
    const task = async () => {
      running += 1
      peak = Math.max(peak, running)
      await tick(5)
      running -= 1
    }
    await Promise.all(Array.from({ length: 10 }, () => sem.run(task)))
    expect(peak).toBe(2)
  })

  it('작업이 던져도 슬롯을 돌려준다', async () => {
    // 슬롯이 새면 팬아웃이 영구 정지한다.
    const sem = new Semaphore(1)
    await expect(
      sem.run(async () => {
        throw new Error('실패')
      }),
    ).rejects.toThrow('실패')
    expect(sem.inFlight).toBe(0)
    await expect(sem.run(async () => 'ok')).resolves.toBe('ok')
  })

  it('대기·실행 수를 관측할 수 있다', async () => {
    const sem = new Semaphore(1)
    let release: () => void = () => {}
    const blocked = new Promise<void>((r) => {
      release = r
    })
    const first = sem.run(async () => {
      await blocked
    })
    await tick()
    const second = sem.run(async () => {})
    await tick()
    expect(sem.inFlight).toBe(1)
    expect(sem.queued).toBe(1)
    release()
    await Promise.all([first, second])
    expect(sem.inFlight).toBe(0)
    expect(sem.queued).toBe(0)
  })

  it('작업이 끝난 직후 새 작업이 들어와도 한도를 넘지 않는다', async () => {
    // 슬롯 반납과 대기자 재개 사이의 틈을 노린다. 한 번에 다 넣고 기다리는
    // 테스트로는 이 틈이 드러나지 않는다.
    const sem = new Semaphore(2)
    let running = 0
    let peak = 0
    const gates: Array<() => void> = []
    const spawn = () =>
      sem.run(async () => {
        running += 1
        peak = Math.max(peak, running)
        await new Promise<void>((r) => gates.push(r))
        running -= 1
      })

    const started = [spawn(), spawn()]
    await tick()
    const waiter = spawn() // 대기열에 들어간다
    await tick()
    expect(sem.queued).toBe(1)

    // 하나를 끝내고 **즉시** 새 작업을 넣는다.
    const release = gates.shift()
    release?.()
    const latecomer = spawn()
    await tick(5)

    expect(peak).toBeLessThanOrEqual(2)

    for (const g of [...gates]) g()
    await tick(5)
    for (const g of [...gates]) g()
    await Promise.all([...started, waiter, latecomer])
    expect(sem.inFlight).toBe(0)
  })

  it('우선순위가 작은 쪽이 먼저 자리를 받는다 — 같으면 들어온 순서다', async () => {
    const sem = new Semaphore(1)
    let open: () => void = () => {}
    const holder = sem.run(
      () =>
        new Promise<void>((r) => {
          open = r
        }),
    )
    await tick()
    const order: string[] = []
    const queued = [
      sem.run(async () => void order.push('늦게 온 PR'), 300),
      sem.run(async () => void order.push('먼저 온 PR-1'), 100),
      sem.run(async () => void order.push('중간 PR'), 200),
      sem.run(async () => void order.push('먼저 온 PR-2'), 100),
    ]
    await tick()
    expect(sem.queued).toBe(4)
    open()
    await Promise.all([holder, ...queued])
    expect(order).toEqual(['먼저 온 PR-1', '먼저 온 PR-2', '중간 PR', '늦게 온 PR'])
  })

  it('우선순위를 안 주면 들어온 순서 그대로다', async () => {
    const sem = new Semaphore(1)
    const order: number[] = []
    await Promise.all(
      [1, 2, 3, 4].map((n) =>
        sem.run(async () => {
          await tick(1)
          order.push(n)
        }),
      ),
    )
    expect(order).toEqual([1, 2, 3, 4])
  })

  it('한도를 늘리면 줄 선 것을 그만큼 바로 깨운다', async () => {
    const sem = new Semaphore(1)
    let running = 0
    let peak = 0
    const gates: Array<() => void> = []
    const spawn = () =>
      sem.run(async () => {
        running += 1
        peak = Math.max(peak, running)
        await new Promise<void>((r) => gates.push(r))
        running -= 1
      })
    const all = [spawn(), spawn(), spawn(), spawn()]
    await tick()
    expect(sem.inFlight).toBe(1)
    sem.setLimit(3)
    await tick()
    expect(sem.inFlight).toBe(3)
    expect(sem.queued).toBe(1)
    for (const g of [...gates]) g()
    await tick()
    for (const g of [...gates]) g()
    await Promise.all(all)
    expect(peak).toBe(3)
    expect(sem.inFlight).toBe(0)
  })

  it('한도를 줄이면 떠 있는 것은 끊지 않고 새 자리만 줄인다', async () => {
    const sem = new Semaphore(3)
    let running = 0
    let peak = 0
    const gates: Array<() => void> = []
    const spawn = () =>
      sem.run(async () => {
        running += 1
        peak = Math.max(peak, running)
        await new Promise<void>((r) => gates.push(r))
        running -= 1
      })
    const all = Array.from({ length: 6 }, spawn)
    await tick()
    expect(sem.inFlight).toBe(3)
    sem.setLimit(1)
    // 떠 있는 셋은 그대로 돈다.
    expect(sem.inFlight).toBe(3)
    for (const g of [...gates]) g()
    await tick(5)
    // 셋이 자리를 반납했지만 새로 뜨는 것은 하나뿐이다.
    expect(sem.inFlight).toBe(1)
    while (gates.length > 0) {
      for (const g of [...gates]) {
        gates.splice(gates.indexOf(g), 1)
        g()
      }
      await tick(5)
    }
    await Promise.all(all)
    expect(peak).toBe(3)
    expect(sem.inFlight).toBe(0)
  })

  it('잘못된 한도를 거부한다', () => {
    expect(() => new Semaphore(0)).toThrow(/1 이상/)
    expect(() => new Semaphore(-1)).toThrow(/1 이상/)
    expect(() => new Semaphore(1.5)).toThrow(/정수/)
    expect(() => new Semaphore(2).setLimit(0)).toThrow(/1 이상/)
  })
})

describe('mapPool', () => {
  it('입력 순서대로 결과를 돌려준다', async () => {
    // 늦게 끝나는 것이 앞에 있어도 순서가 유지되어야 한다.
    const out = await mapPool([30, 5, 15], 3, async (ms) => {
      await tick(ms)
      return ms
    })
    expect(out).toEqual([30, 5, 15])
  })

  it('한도를 지킨다', async () => {
    let peak = 0
    let running = 0
    await mapPool(
      Array.from({ length: 12 }, (_, i) => i),
      3,
      async () => {
        running += 1
        peak = Math.max(peak, running)
        await tick(3)
        running -= 1
      },
    )
    expect(peak).toBe(3)
  })

  it('실패하면 나머지를 기다린 뒤 던진다', async () => {
    // 즉시 던지면 아직 도는 claude 프로세스가 고아로 남는다.
    let finished = 0
    await expect(
      mapPool([1, 2, 3], 3, async (n) => {
        if (n === 1) throw new Error('첫째 실패')
        await tick(10)
        finished += 1
        return n
      }),
    ).rejects.toThrow('첫째 실패')
    expect(finished).toBe(2)
  })

  it('첫 실패를 던진다', async () => {
    await expect(
      mapPool([1, 2], 1, async (n) => {
        throw new Error(`실패 ${n}`)
      }),
    ).rejects.toThrow('실패 1')
  })

  it('빈 입력은 빈 결과다', async () => {
    expect(await mapPool([], 2, async () => 1)).toEqual([])
  })

  it('인덱스를 넘긴다', async () => {
    expect(await mapPool(['a', 'b'], 2, async (_, i) => i)).toEqual([0, 1])
  })
})
