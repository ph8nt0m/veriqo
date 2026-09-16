import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { DeliveryLog, planWebhook, verifySignature } from './webhook.js'

const SECRET = 'shhh-this-is-the-secret'
const sign = (body: string, secret = SECRET) =>
  `sha256=${createHmac('sha256', secret).update(body, 'utf8').digest('hex')}`

describe('서명 검증', () => {
  const body = '{"action":"opened"}'

  it('올바른 서명을 통과시킨다', () => {
    expect(verifySignature(body, sign(body), SECRET)).toBe(true)
  })

  it('본문이 한 글자만 달라도 거절한다', () => {
    expect(verifySignature(`${body} `, sign(body), SECRET)).toBe(false)
  })

  it('다른 시크릿으로 서명한 것을 거절한다', () => {
    expect(verifySignature(body, sign(body, 'wrong'), SECRET)).toBe(false)
  })

  it('**시크릿이 없으면 전부 거절한다**', () => {
    // 서명 없는 요청을 받아 주면 이 경로가 공개 인터넷에서 리뷰를 실행시키는
    // 버튼이 된다. 설정을 깜빡한 것이 곧 구멍이 되면 안 된다.
    expect(verifySignature(body, sign(body, ''), '')).toBe(false)
    expect(verifySignature(body, sign(body), '')).toBe(false)
  })

  it('서명 헤더가 없으면 거절한다', () => {
    expect(verifySignature(body, undefined, SECRET)).toBe(false)
  })

  it('접두사가 다르면 거절한다 — sha1 은 받지 않는다', () => {
    expect(verifySignature(body, `sha1=${'a'.repeat(40)}`, SECRET)).toBe(false)
  })

  it('길이가 달라도 던지지 않는다', () => {
    // `timingSafeEqual` 은 길이가 다르면 던진다. 그대로 두면 잘못된 서명 하나로
    // 요청 처리가 500 이 된다.
    expect(() => verifySignature(body, 'sha256=short', SECRET)).not.toThrow()
    expect(verifySignature(body, 'sha256=short', SECRET)).toBe(false)
  })

  it('빈 본문도 검증한다', () => {
    expect(verifySignature('', sign(''), SECRET)).toBe(true)
  })
})

describe('배달 중복 제거', () => {
  it('같은 배달을 두 번 처리하지 않는다 — 리뷰를 두 번 돌면 돈이 두 배다', () => {
    const log = new DeliveryLog()
    expect(log.accept('d1')).toBe(true)
    expect(log.accept('d1')).toBe(false)
  })

  it('다른 배달은 통과시킨다', () => {
    const log = new DeliveryLog()
    expect(log.accept('d1')).toBe(true)
    expect(log.accept('d2')).toBe(true)
  })

  it('id 가 없으면 막지 않는다 — 중복을 판정할 수 없다', () => {
    const log = new DeliveryLog()
    expect(log.accept(undefined)).toBe(true)
    expect(log.accept(undefined)).toBe(true)
  })

  it('상한을 넘으면 오래된 것부터 버린다', () => {
    const log = new DeliveryLog(3)
    for (const id of ['a', 'b', 'c', 'd']) log.accept(id)
    expect(log.size).toBeLessThanOrEqual(3)
    // `a` 는 밀려났으므로 다시 받아들인다.
    expect(log.accept('a')).toBe(true)
  })
})

describe('이벤트 → 할 일', () => {
  const repo = { name: 'web', owner: { login: 'acme' } }

  it('PR 이 열리면 리뷰한다', () => {
    const r = planWebhook('pull_request', {
      action: 'opened',
      repository: repo,
      pull_request: { number: 7 },
    })
    expect(r).toEqual({
      kind: 'review',
      owner: 'acme',
      repo: 'web',
      number: 7,
      why: 'pull_request.opened',
    })
  })

  it('푸시(synchronize)에도 다시 리뷰한다', () => {
    const r = planWebhook('pull_request', {
      action: 'synchronize',
      repository: repo,
      pull_request: { number: 7 },
    })
    expect(r.kind).toBe('review')
  })

  it('**draft 는 건너뛴다** — 아직 쓰는 중인 코드를 지적하지 않는다', () => {
    const r = planWebhook('pull_request', {
      action: 'opened',
      repository: repo,
      pull_request: { number: 7, draft: true },
    })
    expect(r).toEqual({ kind: 'ignore', why: 'draft PR' })
  })

  it('draft 가 ready 로 바뀌면 그때 본다', () => {
    const r = planWebhook('pull_request', {
      action: 'ready_for_review',
      repository: repo,
      pull_request: { number: 7, draft: true },
    })
    expect(r.kind).toBe('review')
  })

  it('닫힘·라벨 같은 액션은 무시하되 이유를 남긴다', () => {
    const r = planWebhook('pull_request', {
      action: 'closed',
      repository: repo,
      pull_request: { number: 7 },
    })
    expect(r).toEqual({ kind: 'ignore', why: 'pull_request.closed' })
  })

  it('merge_group 은 큐 처리로 보낸다', () => {
    expect(planWebhook('merge_group', { repository: repo })).toEqual({
      kind: 'merge-queue',
      owner: 'acme',
      repo: 'web',
    })
  })

  it('PR 코멘트는 명령 처리로 보낸다', () => {
    const r = planWebhook('issue_comment', {
      action: 'created',
      repository: repo,
      issue: { number: 7, pull_request: { url: 'x' } },
    })
    expect(r).toEqual({ kind: 'commands', owner: 'acme', repo: 'web', number: 7 })
  })

  it('**이슈 코멘트는 우리 일이 아니다** — PR 이 아닌 것을 리뷰하지 않는다', () => {
    const r = planWebhook('issue_comment', {
      action: 'created',
      repository: repo,
      issue: { number: 7 },
    })
    expect(r.kind).toBe('ignore')
  })

  it('ping 은 연결 확인용이다', () => {
    const r = planWebhook('ping', { repository: repo })
    expect(r.kind).toBe('ignore')
    if (r.kind === 'ignore') expect(r.why).toContain('ping')
  })

  it('리포를 모르면 아무것도 하지 않는다', () => {
    expect(planWebhook('pull_request', { action: 'opened' }).kind).toBe('ignore')
  })

  it('모르는 이벤트도 이유를 남긴다 — 조용히 버리면 디버깅할 수 없다', () => {
    const r = planWebhook('deployment', { repository: repo })
    expect(r.kind).toBe('ignore')
    if (r.kind === 'ignore') expect(r.why).toContain('deployment')
  })

  it('본문이 객체가 아니면 거절한다', () => {
    expect(planWebhook('pull_request', 'nope').kind).toBe('ignore')
    expect(planWebhook('pull_request', null).kind).toBe('ignore')
  })
})
