/**
 * 동시 실행 제한 (ADR-0004 Stage 1→2 파이프라이닝).
 *
 * 차원 팬아웃과 적대적 검증이 **같은 예산을 나눠 쓴다.** 각각 따로 제한하면
 * 최악의 경우 두 배가 동시에 뜬다 — `claude` 프로세스 하나가 Opus 세션 하나이므로
 * 레이트 리밋에 바로 닿는다. 그래서 세마포어 하나를 공유한다.
 */

export class Semaphore {
  private active = 0
  private max: number
  /** 우선순위 오름차순, 같으면 들어온 순서. 앞이 먼저 자리를 받는다 */
  private readonly waiting: Array<{ priority: number; seq: number; wake: () => void }> = []
  private seq = 0

  constructor(limit: number) {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new Error(`동시 실행 한도는 1 이상의 정수여야 한다: ${limit}`)
    }
    this.max = limit
  }

  get limit(): number {
    return this.max
  }

  /**
   * 한도를 바꾼다 — 계정 한도에 걸렸을 때 줄이고, 풀리면 되돌리기 위해.
   *
   * **줄일 때 이미 떠 있는 것을 끊지 않는다.** 모델 세션은 끊으면 그 일이 통째로
   * 버려진다. 끝나면서 자리를 반납하고, 새 자리는 줄어든 한도만큼만 나간다.
   * 늘릴 때는 늘어난 만큼 줄 선 것을 바로 깨운다.
   */
  setLimit(limit: number): void {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new Error(`동시 실행 한도는 1 이상의 정수여야 한다: ${limit}`)
    }
    const grew = limit - this.max
    this.max = limit
    for (let i = 0; i < grew; i += 1) {
      if (this.active >= this.max) break
      const next = this.waiting.shift()
      if (next === undefined) break
      this.active += 1
      next.wake()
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

  /**
   * 자리를 잡고 `fn` 을 돌린다.
   *
   * `priority` 가 작을수록 **줄의 앞**에 선다. 주지 않으면 전부 0 이라 들어온
   * 순서 그대로다. 이미 떠 있는 작업을 밀어내지는 않는다 — 다음 자리의 주인만 바꾼다.
   */
  async run<T>(fn: () => Promise<T>, priority = 0): Promise<T> {
    await this.acquire(priority)
    try {
      return await fn()
    } finally {
      this.release()
    }
  }

  private async acquire(priority: number): Promise<void> {
    if (this.active < this.max) {
      this.active += 1
      return
    }
    await new Promise<void>((wake) => {
      const entry = { priority, seq: this.seq++, wake }
      const at = this.waiting.findIndex(
        (w) => w.priority > entry.priority || (w.priority === entry.priority && w.seq > entry.seq),
      )
      if (at === -1) this.waiting.push(entry)
      else this.waiting.splice(at, 0, entry)
    })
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
    // 한도가 줄었으면 자리를 넘기지 않고 없앤다.
    const next = this.active <= this.max ? this.waiting.shift() : undefined
    if (next !== undefined) {
      next.wake()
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
