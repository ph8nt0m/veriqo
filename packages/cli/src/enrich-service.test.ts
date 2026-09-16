import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { autoApplyLabels, autoEnrichEnabled, enrichIssue } from './enrich-service.js'

let repo: string

const issue = (number: number, title: string, body = '') => ({
  number,
  title,
  body,
  url: `https://x/${number}`,
  state: 'open' as const,
  labels: [] as string[],
})

const gh = (over: Record<string, unknown> = {}) =>
  ({
    listIssues: vi.fn(async () => [
      issue(1, '세션 토큰 비교가 상수 시간이 아니다', '타이밍 공격이 가능하다'),
      issue(2, '세션 토큰 비교 타이밍 문제', '상수 시간 비교로 바꿔야 한다'),
      issue(3, '문서 오탈자 수정', 'README 의 오타'),
    ]),
    issueComments: vi.fn(async () => []),
    commentOnIssue: vi.fn(async () => {}),
    updateIssueComment: vi.fn(async () => {}),
    ...over,
    // biome-ignore lint/suspicious/noExplicitAny: 테스트용 부분 구현이다
  }) as any

const deps = (over: Record<string, unknown> = {}) => ({
  gh: gh(),
  owner: 'acme',
  repo: 'app',
  repoRoot: repo,
  ...over,
})

beforeEach(async () => {
  repo = await mkdtemp(join(tmpdir(), 'veriqo-enrich-'))
  await writeFile(
    join(repo, '.coderabbit.yaml'),
    'issue_enrichment:\n  auto_enrich:\n    enabled: true\n',
  )
})
afterEach(async () => {
  await rm(repo, { recursive: true, force: true })
})

describe('설정 판정', () => {
  it('기본은 꺼짐이다 — 이슈마다 코멘트가 달리는 것은 명시적 선택이어야 한다', () => {
    expect(autoEnrichEnabled({})).toBe(false)
    expect(autoApplyLabels({})).toBe(false)
  })

  it('켜면 켜진다', () => {
    expect(autoEnrichEnabled({ issue_enrichment: { auto_enrich: { enabled: true } } })).toBe(true)
  })
})

describe('enrichment 실행', () => {
  it('유사한 이슈를 찾는다', async () => {
    const d = deps()
    const r = await enrichIssue(d, 1)
    expect(r.action).toBe('created')
    expect(r.similar).toBeGreaterThan(0)
    const body = (d.gh.commentOnIssue.mock.calls[0] as unknown[])[3] as string
    expect(body).toContain('#2')
  })

  it('자기 자신을 유사 이슈로 내지 않는다', async () => {
    const d = deps()
    await enrichIssue(d, 1)
    const body = (d.gh.commentOnIssue.mock.calls[0] as unknown[])[3] as string
    expect(body).not.toContain('](https://x/1)')
  })

  it('안 비슷한 이슈는 안 낸다', async () => {
    const d = deps()
    await enrichIssue(d, 1)
    const body = (d.gh.commentOnIssue.mock.calls[0] as unknown[])[3] as string
    // 3번은 문서 오탈자라 어휘가 안 겹친다.
    expect(body).not.toContain('문서 오탈자')
  })

  it('꺼져 있으면 아무것도 안 한다', async () => {
    await writeFile(
      join(repo, '.coderabbit.yaml'),
      'issue_enrichment:\n  auto_enrich:\n    enabled: false\n',
    )
    const d = deps()
    const r = await enrichIssue(d, 1)
    expect(r.action).toBe('skipped')
    expect(d.gh.commentOnIssue).not.toHaveBeenCalled()
  })

  it('없는 이슈를 조용히 넘기지 않는다', async () => {
    const r = await enrichIssue(deps(), 999)
    expect(r.action).toBe('skipped')
    expect(r.why).toContain('#999')
  })

  it('이슈 조회를 지원하지 않으면 그렇게 말한다', async () => {
    const r = await enrichIssue(deps({ gh: gh({ listIssues: undefined }) }), 1)
    expect(r.action).toBe('skipped')
    expect(r.why).toContain('조회할 수 없다')
  })

  it('이미 있는 코멘트를 갱신한다', async () => {
    const d = deps({
      gh: gh({
        issueComments: vi.fn(async () => [
          { id: 9, kind: 'issue', body: '<!-- veriqo:enrich:v1 -->' },
        ]),
      }),
    })
    const r = await enrichIssue(d, 1)
    expect(r.action).toBe('updated')
    expect(d.gh.updateIssueComment).toHaveBeenCalled()
  })

  it('내용이 같으면 갱신하지 않는다 — 알림만 가면 안 된다', async () => {
    const d = deps()
    await enrichIssue(d, 1)
    const body = (d.gh.commentOnIssue.mock.calls[0] as unknown[])[3] as string

    const d2 = deps({
      gh: gh({ issueComments: vi.fn(async () => [{ id: 9, kind: 'issue', body }]) }),
    })
    const r = await enrichIssue(d2, 1)
    expect(r.action).toBe('skipped')
    expect(r.why).toContain('내용이 같다')
  })

  it('낼 것이 없으면 빈 코멘트를 달지 않는다', async () => {
    const d = deps({ gh: gh({ listIssues: vi.fn(async () => [issue(1, '혼자 있는 이슈')]) }) })
    const r = await enrichIssue(d, 1)
    expect(r.action).toBe('skipped')
    expect(d.gh.commentOnIssue).not.toHaveBeenCalled()
  })
})
