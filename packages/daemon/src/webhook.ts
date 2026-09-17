import { createHmac, timingSafeEqual } from 'node:crypto'

/**
 * GitHub 웹훅 수신 (ADR-0002).
 *
 * 데몬은 `127.0.0.1` 에 바인딩하고 cloudflared 가 공개 주소를 앞에 둔다.
 * 그 주소는 대시보드용으로 **Basic 인증**이 걸려 있는데, GitHub 의 웹훅 POST 는
 * Basic 인증을 하지 못한다. 그래서 이 경로만 예외이고, **대신 HMAC 서명을
 * 요구한다.**
 *
 * ADR-0002 가 적어 둔 그대로다: *"인증은 HMAC 검증. Cloudflare Access 는
 * 앞단에 두지 않는다 — GitHub 의 웹훅 POST 가 Access 로그인에 막힌다."*
 *
 * **시크릿이 없으면 전부 거절한다.** 서명 없는 요청을 받아 주면 이 경로가
 * 공개 인터넷에서 리뷰를 실행시키는 버튼이 된다.
 */

/** GitHub 이 보내는 서명 헤더 */
/**
 * PR 코멘트에서 우리를 부르는 이름.
 *
 * `@veriqo/commands` 의 `DEFAULT_HANDLE` 과 같아야 한다. 여기서 문자열로 두는
 * 이유는 데몬이 명령 파서를 통째로 끌어오지 않기 위해서다 — 어긋나면 명령이
 * 아예 전달되지 않으므로 테스트로 묶어 둔다.
 */
export const COMMAND_HANDLE = '@veriqo'

export const SIGNATURE_HEADER = 'x-hub-signature-256'
/** 배달 id. 같은 배달을 두 번 처리하지 않는 근거 */
export const DELIVERY_HEADER = 'x-github-delivery'
export const EVENT_HEADER = 'x-github-event'

/**
 * 서명 검증.
 *
 * **길이가 달라도 상수 시간으로 비교한다.** `timingSafeEqual` 은 길이가 다르면
 * 던지므로, 먼저 길이를 보고 다르면 **가짜 비교를 한 번 해서** 응답 시간이
 * 길이를 누설하지 않게 한다.
 */
export function verifySignature(
  rawBody: string,
  header: string | undefined,
  secret: string,
): boolean {
  if (secret === '') return false
  if (header === undefined || !header.startsWith('sha256=')) return false

  const expected = `sha256=${createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex')}`
  const a = Buffer.from(header, 'utf8')
  const b = Buffer.from(expected, 'utf8')
  if (a.length !== b.length) {
    // 길이가 다르면 결과는 false 로 정해져 있다. 그래도 같은 길이 비교를 한 번
    // 돌려 타이밍을 맞춘다.
    timingSafeEqual(b, b)
    return false
  }
  return timingSafeEqual(a, b)
}

/**
 * 배달 중복 제거.
 *
 * GitHub 은 응답이 늦거나 실패하면 **같은 배달을 다시 보낸다.** 그대로 두면
 * 같은 PR 을 두 번 리뷰해 돈을 두 배로 쓴다.
 *
 * 메모리에만 둔다 — 데몬이 재시작되면 폴링이 어차피 캐치업한다 (ADR-0002).
 */
export class DeliveryLog {
  private readonly seen = new Map<string, number>()

  constructor(private readonly max = 500) {}

  /** 처음 보는 배달이면 true. 두 번째부터는 false */
  accept(deliveryId: string | undefined, now = Date.now()): boolean {
    // id 가 없으면 중복을 판정할 수 없다. **막지 않는다** — GitHub 이 아닌
    // 무언가가 보냈다면 서명 검증이 이미 걸렀다.
    if (deliveryId === undefined || deliveryId === '') return true
    if (this.seen.has(deliveryId)) return false
    this.seen.set(deliveryId, now)
    if (this.seen.size > this.max) {
      // 가장 오래된 것부터 버린다. Map 은 삽입 순서를 지킨다.
      const oldest = this.seen.keys().next().value
      if (oldest !== undefined) this.seen.delete(oldest)
    }
    return true
  }

  get size(): number {
    return this.seen.size
  }
}

export type WebhookAction =
  | { kind: 'review'; owner: string; repo: string; number: number; why: string }
  | { kind: 'merge-queue'; owner: string; repo: string }
  | { kind: 'commands'; owner: string; repo: string; number: number }
  | { kind: 'ignore'; why: string }

/** 리뷰를 다시 돌려야 하는 `pull_request` 액션 */
const REVIEW_ACTIONS = new Set(['opened', 'reopened', 'synchronize', 'ready_for_review'])

/**
 * 이벤트를 할 일로 바꾼다.
 *
 * **모르는 이벤트는 무시하되 이유를 남긴다.** 조용히 버리면 "웹훅이 오는데
 * 아무 일도 안 일어난다" 를 디버깅할 수 없다.
 */
export function planWebhook(event: string | undefined, payload: unknown): WebhookAction {
  const p = payload as Record<string, unknown> | null
  if (p === null || typeof p !== 'object') return { kind: 'ignore', why: '본문이 객체가 아니다' }

  const repo = p.repository as { name?: unknown; owner?: { login?: unknown } } | undefined
  const owner = typeof repo?.owner?.login === 'string' ? repo.owner.login : undefined
  const name = typeof repo?.name === 'string' ? repo.name : undefined

  if (event === 'ping') return { kind: 'ignore', why: 'ping — 웹훅 연결 확인용이다' }
  if (owner === undefined || name === undefined) {
    return { kind: 'ignore', why: '리포를 알 수 없다' }
  }

  if (event === 'merge_group') return { kind: 'merge-queue', owner, repo: name }

  if (event === 'pull_request') {
    const action = typeof p.action === 'string' ? p.action : ''
    const pr = p.pull_request as { number?: unknown; draft?: unknown } | undefined
    const number = typeof pr?.number === 'number' ? pr.number : undefined
    if (number === undefined) return { kind: 'ignore', why: 'PR 번호가 없다' }
    if (!REVIEW_ACTIONS.has(action)) return { kind: 'ignore', why: `pull_request.${action}` }
    // **draft 는 건너뛴다.** `ready_for_review` 가 오면 그때 본다 —
    // 초안에 리뷰를 달면 작성자가 아직 쓰는 중인 코드를 지적당한다.
    if (pr?.draft === true && action !== 'ready_for_review') {
      return { kind: 'ignore', why: 'draft PR' }
    }
    return { kind: 'review', owner, repo: name, number, why: `pull_request.${action}` }
  }

  if (event === 'issue_comment' || event === 'pull_request_review_comment') {
    const action = typeof p.action === 'string' ? p.action : ''
    if (action !== 'created') return { kind: 'ignore', why: `${event}.${action}` }
    const issue = p.issue as { number?: unknown; pull_request?: unknown } | undefined
    const prc = p.pull_request as { number?: unknown } | undefined
    const number =
      typeof prc?.number === 'number'
        ? prc.number
        : typeof issue?.number === 'number' && issue.pull_request !== undefined
          ? issue.number
          : undefined
    // PR 이 아닌 이슈 코멘트는 우리 일이 아니다.
    if (number === undefined) return { kind: 'ignore', why: 'PR 코멘트가 아니다' }

    const comment = p.comment as { body?: unknown; user?: { type?: unknown } } | undefined

    /**
     * **봇이 쓴 코멘트는 깨우지 않는다.**
     *
     * 우리가 워크스루를 올리면 GitHub 이 그것을 `issue_comment.created` 로
     * 되돌려 보내고, 그 웹훅이 다시 그 리포의 감시 사이클을 돌린다 — 리뷰가
     * 리뷰를 부르는 고리다. 실제로 그렇게 돌았고, 진행 중인 리뷰 위에 중복
     * 시도가 겹쳤다.
     *
     * 본문 멘션만 보는 것으로는 못 막는다. **우리 워크스루가 `@veriqo help`
     * 를 안내 문구로 담고 있어서** 스스로를 깨운다.
     *
     * 다른 봇(dependabot·linear)도 마찬가지로 우리에게 명령을 내리지 않는다.
     */
    if (comment?.user?.type === 'Bot') return { kind: 'ignore', why: '봇이 쓴 코멘트' }

    /**
     * 핸들을 부르지 않은 코멘트도 깨우지 않는다.
     *
     * 사람들이 PR 에서 나누는 평범한 대화까지 전부 감시 사이클을 돌리면,
     * 코멘트 하나가 리뷰 한 번($10 남짓)을 부를 수 있다.
     */
    const body = typeof comment?.body === 'string' ? comment.body : ''
    if (!body.includes(COMMAND_HANDLE)) {
      return { kind: 'ignore', why: `${COMMAND_HANDLE} 를 부르지 않은 코멘트` }
    }
    return { kind: 'commands', owner, repo: name, number }
  }

  return { kind: 'ignore', why: `다루지 않는 이벤트: ${event ?? '(없음)'}` }
}
