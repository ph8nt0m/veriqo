/**
 * 동시 실행 제한 (ADR-0004 Stage 1→2 파이프라이닝).
 *
 * 차원 팬아웃과 적대적 검증이 **같은 예산을 나눠 쓴다.** 각각 따로 제한하면
 * 최악의 경우 두 배가 동시에 뜬다 — `claude` 프로세스 하나가 Opus 세션 하나이므로
 * 레이트 리밋에 바로 닿는다. 그래서 세마포어 하나를 공유한다.
 */

export class Semaphore {
  private active = 0
  private readonly waiting: Array<() => void> = []

  constructor(readonly limit: number) {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new Error(`동시 실행 한도는 1 이상의 정수여야 한다: ${limit}`)
    }
  }

  /** 현재 실행 중인 작업 수. 관측용 */
  get inFlight(): number {
    return this.active
  }

  /** 대기 중인 작업 수. 관측용 */
  get queued(): number {
    return this.waiting.length
  }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    await this.acquire()
    try {
      return await fn()
    } finally {
      this.release()
    }
  }

  private async acquire(): Promise<void> {
    if (this.active < this.limit) {
      this.active += 1
      return
    }
    await new Promise<void>((resolve) => this.waiting.push(resolve))
    // 슬롯을 **물려받았다**. `active` 는 이미 우리 몫으로 잡혀 있으므로 건드리지 않는다.
  }

  /**
   * 슬롯을 반납한다.
   *
   * 대기자가 있으면 `active` 를 줄이지 **않고** 슬롯을 그대로 넘긴다.
   * 줄였다가 대기자가 다시 올리는 방식은 그 사이에 틈이 생긴다: `next()` 는
   * 프라미스를 resolve 할 뿐이고 대기자의 후속 코드는 **다음 마이크로태스크**에
   * 실행되므로, 그 틈에 새 `acquire` 가 들어오면 같은 슬롯을 둘이 차지해
   * 한도를 넘긴다. (한 번에 다 넣고 기다리는 테스트로는 드러나지 않는다.)
   */
  private release(): void {
    const next = this.waiting.shift()
    if (next !== undefined) {
      next()
      return
    }
    this.active -= 1
  }
}

/**
 * 한도를 지키며 매핑한다. 입력 순서대로 결과를 돌려준다.
 *
 * 하나가 실패하면 **나머지를 기다린 뒤** 첫 실패를 던진다. `Promise.all` 처럼
 * 즉시 던지면 아직 도는 `claude` 프로세스가 고아로 남는다.
 */
export async function mapPool<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const sem = new Semaphore(limit)
  const settled = await Promise.allSettled(
    items.map((item, i) => sem.run(async () => await fn(item, i))),
  )
  const out: R[] = []
  let firstError: unknown
  for (const s of settled) {
    if (s.status === 'fulfilled') out.push(s.value)
    else if (firstError === undefined) firstError = s.reason
  }
  if (firstError !== undefined) throw firstError
  return out
}
