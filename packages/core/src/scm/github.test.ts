import { chmod, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Finding } from '../finding.js'
import { decideCheck, GithubAdapter, parsePrUrl } from './github.js'
import { findingMarker, WALKTHROUGH_MARKER, walkthroughMarker } from './render.js'
import type { PrRef } from './types.js'

const PR: PrRef = { owner: 'acme', repo: 'app', number: 7 }

const finding = (over: Partial<Finding> = {}): Finding => ({
  id: 'f1',
  fingerprint: 'fp1',
  file: 'src/a.ts',
  lineStart: 10,
  lineEnd: 10,
  type: 'Potential issue',
  severity: 'major',
  category: 'functional correctness',
  effort: { effort: 'low', reward: 'high' },
  confidence: 0.9,
  verdict: 'CONFIRMED',
  shortSummary: 's',
  summary: 'summary',
  failureScenario: 'fs',
  agentPrompt: 'ap',
  provenance: { dimension: 'correctness' },
  ...over,
})

/**
 * 가짜 `gh`. 호출 인자를 파일에 기록하고, 요청 경로에 따라 정해진 JSON 을 낸다.
 * 실제 GitHub 에 아무것도 쓰지 않고 어댑터 동작을 검증한다.
 */
async function fakeGh(responses: {
  prView?: unknown
  reviewComments?: unknown
  issueComments?: unknown
}): Promise<{ exe: string; argsLog: string; inputs: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'veriqo-fakegh-'))
  const exe = join(dir, 'gh')
  const argsLog = join(dir, 'args.txt')
  const inputs = join(dir, 'inputs.txt')
  const prView = JSON.stringify(
    responses.prView ?? {
      number: 7,
      title: 'PR 제목',
      body: 'PR 본문',
      headRefOid: 'deadbeef',
      baseRefName: 'main',
      closingIssuesReferences: [],
    },
  )
  const reviewComments = JSON.stringify(responses.reviewComments ?? [])
  const issueComments = JSON.stringify(responses.issueComments ?? [])

  await writeFile(
    exe,
    [
      '#!/bin/sh',
      `echo "$@" >> ${argsLog}`,
      '# --input 파일 내용을 따로 기록한다',
      'prev=""',
      'for a in "$@"; do',
      `  if [ "$prev" = "--input" ]; then cat "$a" >> ${inputs}; fi`,
      '  prev="$a"',
      'done',
      'case "$*" in',
      `  *"pr view"*) cat <<'J1'`,
      prView,
      'J1',
      '    ;;',
      `  *pulls/7/comments*) cat <<'J2'`,
      reviewComments,
      'J2',
      '    ;;',
      `  *issues/7/comments*) cat <<'J3'`,
      issueComments,
      'J3',
      '    ;;',
      '  *) echo "{}" ;;',
      'esac',
      '',
    ].join('\n'),
  )
  await chmod(exe, 0o755)
  return { exe, argsLog, inputs }
}

const readLog = async (p: string): Promise<string> => await readFile(p, 'utf8').catch(() => '')

describe('PR URL 파싱', () => {
  it('웹 URL 에서 참조를 뽑는다', () => {
    expect(parsePrUrl('https://github.com/acme/app/pull/42')).toEqual({
      owner: 'acme',
      repo: 'app',
      number: 42,
    })
  })

  it('PR URL 이 아니면 undefined', () => {
    expect(parsePrUrl('https://github.com/acme/app/issues/42')).toBeUndefined()
    expect(parsePrUrl('아무 문자열')).toBeUndefined()
  })
})

describe('PR 메타 조회', () => {
  it('제목·본문·headSha·링크된 이슈를 읽는다', async () => {
    const { exe } = await fakeGh({
      prView: {
        number: 7,
        title: '제목',
        body: '본문',
        headRefOid: 'abc123',
        baseRefName: 'main',
        closingIssuesReferences: [{ number: 3, title: '이슈', body: '이슈 본문' }],
      },
    })
    const gh = new GithubAdapter({ repoRoot: '/tmp', executable: exe })
    const meta = await gh.fetchPrMeta(PR)
    expect(meta.headSha).toBe('abc123')
    expect(meta.linkedIssues).toEqual([{ ref: '#3', title: '이슈', body: '이슈 본문' }])
  })

  it('head 커밋 시각을 함께 읽는다 — 사용자가 겪는 지연의 기준점이다', async () => {
    const { exe } = await fakeGh({
      prView: {
        number: 7,
        title: 't',
        body: 'b',
        headRefOid: 'abc123',
        baseRefName: 'main',
        state: 'OPEN',
        commits: [{ oid: 'abc123', committedDate: '2026-09-21T12:00:00Z' }],
      },
    })
    const gh = new GithubAdapter({ repoRoot: '/tmp', executable: exe })
    const meta = await gh.fetchPrMeta(PR)
    expect(meta.headPushedAt).toBe(Math.floor(Date.parse('2026-09-21T12:00:00Z') / 1000))
    expect(meta.state).toBe('OPEN')
  })

  it('마지막 커밋이 head 가 아니면 시각을 비운다 — 틀린 기준보다 없는 기준이 낫다', async () => {
    const { exe } = await fakeGh({
      prView: {
        number: 7,
        title: 't',
        body: 'b',
        headRefOid: 'abc123',
        baseRefName: 'main',
        commits: [{ oid: 'other', committedDate: '2026-09-21T12:00:00Z' }],
      },
    })
    const gh = new GithubAdapter({ repoRoot: '/tmp', executable: exe })
    expect((await gh.fetchPrMeta(PR)).headPushedAt).toBeUndefined()
  })

  it('본문이 null 이어도 빈 문자열로 다룬다', async () => {
    const { exe } = await fakeGh({
      prView: { number: 7, title: 't', body: null, headRefOid: 'x', baseRefName: 'main' },
    })
    const gh = new GithubAdapter({ repoRoot: '/tmp', executable: exe })
    expect((await gh.fetchPrMeta(PR)).body).toBe('')
  })
})

describe('기존 코멘트 조회', () => {
  it('인라인과 이슈 코멘트를 모두 모은다', async () => {
    const { exe } = await fakeGh({
      reviewComments: [{ id: 1, node_id: 'n1', path: 'a.ts', line: 5, body: '인라인' }],
      issueComments: [{ id: 2, node_id: 'n2', body: '워크스루' }],
    })
    const gh = new GithubAdapter({ repoRoot: '/tmp', executable: exe })
    const all = await gh.fetchExistingComments(PR)
    expect(all).toHaveLength(2)
    expect(all.find((c) => c.kind === 'review')?.path).toBe('a.ts')
    expect(all.find((c) => c.kind === 'issue')?.nodeId).toBe('n2')
  })

  it('line 이 null 이면 넣지 않는다', async () => {
    const { exe } = await fakeGh({
      reviewComments: [{ id: 1, path: 'a.ts', line: null, body: 'x' }],
    })
    const gh = new GithubAdapter({ repoRoot: '/tmp', executable: exe })
    expect((await gh.fetchExistingComments(PR))[0]).not.toHaveProperty('line')
  })
})

describe('워크스루 upsert', () => {
  it('마커가 있는 코멘트를 PATCH 한다 (새로 달지 않는다)', async () => {
    const { exe, argsLog } = await fakeGh({
      issueComments: [{ id: 555, body: `기존 내용\n${walkthroughMarker('old-key')}` }],
    })
    const gh = new GithubAdapter({ repoRoot: '/tmp', executable: exe })
    await gh.upsertWalkthrough(PR, 'new-key', `새 본문\n${walkthroughMarker('new-key')}`)
    const log = await readLog(argsLog)
    expect(log).toContain('PATCH')
    expect(log).toContain('issues/comments/555')
    expect(log).not.toContain('POST repos/acme/app/issues/7/comments')
  })

  it('마커가 없으면 새로 POST 한다', async () => {
    const { exe, argsLog } = await fakeGh({ issueComments: [{ id: 1, body: '남의 코멘트' }] })
    const gh = new GithubAdapter({ repoRoot: '/tmp', executable: exe })
    await gh.upsertWalkthrough(PR, 'k', `본문\n${walkthroughMarker('k')}`)
    const log = await readLog(argsLog)
    expect(log).toContain('POST')
    expect(log).toContain('issues/7/comments')
  })

  it('reviewKey 가 달라도 같은 코멘트를 갱신한다 (PR 당 워크스루는 하나)', async () => {
    const { exe, argsLog } = await fakeGh({
      issueComments: [{ id: 99, body: walkthroughMarker('완전히-다른-키') }],
    })
    const gh = new GithubAdapter({ repoRoot: '/tmp', executable: exe })
    await gh.upsertWalkthrough(PR, 'k', `본문\n${walkthroughMarker('k')}`)
    expect(await readLog(argsLog)).toContain('issues/comments/99')
  })

  /**
   * 인자 로그를 `{메서드, 경로}` 로 쪼갠다.
   *
   * **`toContain('issues/7/comments')` 로는 못 가른다** — 그 경로는 기존
   * 코멘트를 **조회**할 때도 쓰인다. 메서드를 안 보면 새로 달았는지 읽기만
   * 했는지 구별되지 않아서, 옛 동작으로 되돌려도 통과하는 테스트가 된다.
   */
  const calls = (log: string): Array<{ method: string; path: string }> =>
    log
      .split('\n')
      .filter((l) => l.startsWith('api '))
      .map((l) => {
        const parts = l.split(' ')
        const mi = parts.indexOf('--method')
        return {
          method: mi >= 0 ? (parts[mi + 1] ?? 'GET') : 'GET',
          path: parts.find((x) => x.startsWith('repos/')) ?? '',
        }
      })

  const humanWalkthrough = (id: number) => ({
    id,
    body: `옛 워크스루\n${walkthroughMarker('old')}`,
    user: { login: 'ph8nt0m', type: 'User' },
  })
  const botWalkthrough = (id: number) => ({
    id,
    body: `봇 워크스루\n${walkthroughMarker('old')}`,
    user: { login: 'veriqo-acme[bot]', type: 'Bot' },
  })

  it('App 명의일 때 사람이 쓴 워크스루를 이어받지 않는다', async () => {
    // GitHub 은 코멘트를 **최초 작성자**에게 귀속시킨다. 수정해도 이름이
    // 안 바뀌므로, 사용자 토큰 시절 코멘트를 App 이 고치면 요약만 영원히
    // 사람 이름으로 남는다. 실제로 그렇게 됐다.
    const { exe, argsLog } = await fakeGh({ issueComments: [humanWalkthrough(555)] })
    const gh = new GithubAdapter({
      repoRoot: '/tmp',
      executable: exe,
      appToken: async () => 'tok',
    })
    // **한 줄짜리 본문을 쓴다.** 가짜 `gh` 가 `echo "$@"` 로 기록하므로 본문에
    // 개행이 있으면 로그 한 줄에 마커가 안 잡힌다 — 마커가 빠진 것과 구별되지 않는다.
    await gh.upsertWalkthrough(PR, 'k', `새 본문 ${walkthroughMarker('k')}`)
    const log = await readLog(argsLog)
    expect(calls(log), '새 코멘트를 만들어야 한다').toContainEqual({
      method: 'POST',
      path: 'repos/acme/app/issues/7/comments',
    })
    // **새 본문이 어디로 갔는지**가 핵심이다. 555 에도 PATCH 가 가지만 그건
    // 비석이고, 워크스루 내용이 거기 들어가면 이름이 사람으로 남는다.
    const lines = log.split('\n')
    const posted = lines.find((l) => l.includes('--method POST'))
    const patched = lines.find((l) => l.includes('issues/comments/555'))
    expect(posted).toContain(walkthroughMarker('k'))
    expect(patched, '옛 코멘트에 새 워크스루를 넣으면 안 된다').not.toContain(
      walkthroughMarker('k'),
    )
  })

  it('App 명의일 때 봇이 쓴 워크스루는 이어받는다', async () => {
    const { exe, argsLog } = await fakeGh({ issueComments: [botWalkthrough(777)] })
    const gh = new GithubAdapter({
      repoRoot: '/tmp',
      executable: exe,
      appToken: async () => 'tok',
    })
    await gh.upsertWalkthrough(PR, 'k', `새 본문\n${walkthroughMarker('k')}`)
    const c = calls(await readLog(argsLog))
    expect(c).toContainEqual({ method: 'PATCH', path: 'repos/acme/app/issues/comments/777' })
    expect(c, '중복을 만들면 안 된다').not.toContainEqual({
      method: 'POST',
      path: 'repos/acme/app/issues/7/comments',
    })
  })

  it('사용자 명의일 때 봇이 쓴 워크스루를 이어받지 않는다', async () => {
    // 반대 방향도 같다 — 사용자 토큰으로 봇 코멘트를 고쳐도 이름은 봇이다.
    const { exe, argsLog } = await fakeGh({ issueComments: [botWalkthrough(888)] })
    const gh = new GithubAdapter({ repoRoot: '/tmp', executable: exe })
    await gh.upsertWalkthrough(PR, 'k', `새 본문\n${walkthroughMarker('k')}`)
    expect(calls(await readLog(argsLog))).toContainEqual({
      method: 'POST',
      path: 'repos/acme/app/issues/7/comments',
    })
  })

  it('버려진 워크스루를 비석으로 바꾸되 마커는 남기지 않는다', async () => {
    // 마커를 남기면 다음 리뷰가 이 코멘트를 다시 워크스루 후보로 집는다.
    const { exe, argsLog } = await fakeGh({ issueComments: [humanWalkthrough(555)] })
    const gh = new GithubAdapter({
      repoRoot: '/tmp',
      executable: exe,
      appToken: async () => 'tok',
    })
    await gh.upsertWalkthrough(PR, 'k', `새 본문\n${walkthroughMarker('k')}`)
    const line = (await readLog(argsLog)).split('\n').find((l) => l.includes('issues/comments/555'))
    expect(line, '옛 코멘트를 정리해야 한다').toBeDefined()
    expect(line).toContain('PATCH')
    expect(line, '비석에 마커가 있으면 안 된다').not.toContain(WALKTHROUGH_MARKER)
  })

  it('본문에 마커가 없으면 거부한다', async () => {
    // 마커 없는 코멘트는 다음 리뷰가 찾지 못해 중복을 만든다.
    const { exe } = await fakeGh({})
    const gh = new GithubAdapter({ repoRoot: '/tmp', executable: exe })
    await expect(gh.upsertWalkthrough(PR, 'k', '마커 없는 본문')).rejects.toThrow(/마커가 없다/)
  })

  it('본문 마커와 reviewKey 가 다르면 거부한다', async () => {
    const { exe } = await fakeGh({})
    const gh = new GithubAdapter({ repoRoot: '/tmp', executable: exe })
    await expect(gh.upsertWalkthrough(PR, 'k', walkthroughMarker('다른-키'))).rejects.toThrow(
      /어긋났다/,
    )
  })

  it('dry-run 은 아무것도 쓰지 않는다', async () => {
    const { exe, argsLog } = await fakeGh({})
    const logs: string[] = []
    const gh = new GithubAdapter({
      repoRoot: '/tmp',
      executable: exe,
      dryRun: true,
      onLog: (l) => logs.push(l),
    })
    await gh.upsertWalkthrough(PR, 'k', `본문\n${walkthroughMarker('k')}`)
    // 읽기는 했지만 쓰기 호출은 없다
    expect(await readLog(argsLog)).not.toContain('POST')
    expect(logs.some((l) => l.startsWith('[dry-run]'))).toBe(true)
  })
})

describe('인라인 코멘트 게시', () => {
  it('리뷰 하나로 묶어 보낸다', async () => {
    // 코멘트마다 API 를 때리면 레이트리밋에 닿고 절반만 게시된 상태가 남는다.
    const { exe, argsLog, inputs } = await fakeGh({})
    const gh = new GithubAdapter({ repoRoot: '/tmp', executable: exe })
    const r = await gh.postInlineComments(PR, [finding({ id: 'a' }), finding({ id: 'b' })])
    expect(r.created).toBe(2)
    const log = await readLog(argsLog)
    expect(log).toContain('pulls/7/reviews')
    // 리뷰 API 호출은 한 번뿐이다
    expect(log.split('\n').filter((l) => l.includes('pulls/7/reviews'))).toHaveLength(1)

    const payload = JSON.parse(await readLog(inputs)) as {
      commit_id: string
      event: string
      comments: Array<{ path: string; side: string; line: number }>
    }
    expect(payload.commit_id).toBe('deadbeef')
    expect(payload.event).toBe('COMMENT')
    expect(payload.comments).toHaveLength(2)
  })

  it('new 쪽(RIGHT)에 앵커한다', async () => {
    // LEFT 면 삭제된 줄에 달려 제안이 무의미해진다.
    const { exe, inputs } = await fakeGh({})
    const gh = new GithubAdapter({ repoRoot: '/tmp', executable: exe })
    await gh.postInlineComments(PR, [finding()])
    const payload = JSON.parse(await readLog(inputs)) as {
      comments: Array<{ side: string; line: number; start_line?: number }>
    }
    expect(payload.comments[0]?.side).toBe('RIGHT')
    expect(payload.comments[0]?.line).toBe(10)
    // 한 줄이면 start_line 을 주지 않는다 (API 가 거부한다)
    expect(payload.comments[0]).not.toHaveProperty('start_line')
  })

  it('여러 줄이면 start_line 을 준다', async () => {
    const { exe, inputs } = await fakeGh({})
    const gh = new GithubAdapter({ repoRoot: '/tmp', executable: exe })
    await gh.postInlineComments(PR, [finding({ lineStart: 10, lineEnd: 14 })])
    const payload = JSON.parse(await readLog(inputs)) as {
      comments: Array<{ start_line?: number; start_side?: string; line: number }>
    }
    expect(payload.comments[0]?.start_line).toBe(10)
    expect(payload.comments[0]?.start_side).toBe('RIGHT')
    expect(payload.comments[0]?.line).toBe(14)
  })

  it('이미 달린 finding 은 건너뛴다', async () => {
    // 재리뷰에서 같은 지적을 두 번 달지 않는다 (ADR-0009).
    const { exe } = await fakeGh({
      reviewComments: [{ id: 1, path: 'src/a.ts', line: 10, body: findingMarker('a') }],
    })
    const gh = new GithubAdapter({ repoRoot: '/tmp', executable: exe })
    const r = await gh.postInlineComments(PR, [finding({ id: 'a' }), finding({ id: 'b' })])
    expect(r.created).toBe(1)
    expect(r.skipped).toBe(1)
  })

  it('전부 이미 달려 있으면 API 를 호출하지 않는다', async () => {
    const { exe, argsLog } = await fakeGh({
      reviewComments: [{ id: 1, path: 'src/a.ts', line: 10, body: findingMarker('a') }],
    })
    const gh = new GithubAdapter({ repoRoot: '/tmp', executable: exe })
    const r = await gh.postInlineComments(PR, [finding({ id: 'a' })])
    expect(r.created).toBe(0)
    expect(await readLog(argsLog)).not.toContain('pulls/7/reviews')
  })

  it('finding 이 없으면 아무것도 하지 않는다', async () => {
    const { exe, argsLog } = await fakeGh({})
    const gh = new GithubAdapter({ repoRoot: '/tmp', executable: exe })
    expect(await gh.postInlineComments(PR, [])).toEqual({
      created: 0,
      skipped: 0,
      suggestionsSkipped: [],
      anchorSkipped: [],
    })
    expect(await readLog(argsLog)).toBe('')
  })

  it('제안 패치가 관문을 통과하지 못하면 사유를 남긴다', async () => {
    const { exe } = await fakeGh({})
    const gh = new GithubAdapter({ repoRoot: '/tmp', executable: exe })
    const r = await gh.postInlineComments(PR, [
      finding({ suggestedPatch: '적용되지 않는 쓰레기 패치' }),
    ])
    expect(r.suggestionsSkipped).toHaveLength(1)
    expect(r.suggestionsSkipped[0]?.findingId).toBe('f1')
  })

  it('제안 패치가 없으면 사유를 남기지 않는다', async () => {
    const { exe } = await fakeGh({})
    const gh = new GithubAdapter({ repoRoot: '/tmp', executable: exe })
    expect((await gh.postInlineComments(PR, [finding()])).suggestionsSkipped).toEqual([])
  })

  it('dry-run 은 리뷰를 보내지 않는다', async () => {
    const { exe, argsLog } = await fakeGh({})
    const gh = new GithubAdapter({ repoRoot: '/tmp', executable: exe, dryRun: true })
    await gh.postInlineComments(PR, [finding()])
    expect(await readLog(argsLog)).not.toContain('POST')
  })
})

describe('PR 설명·제목 갱신', () => {
  it('설명을 PATCH 한다', async () => {
    const { exe, argsLog } = await fakeGh({})
    const gh = new GithubAdapter({ repoRoot: '/tmp', executable: exe })
    await gh.updatePrBody(PR, '새 설명')
    const log = await readLog(argsLog)
    expect(log).toContain('PATCH')
    expect(log).toContain('pulls/7')
    expect(log).toContain('새 설명')
  })

  it('제목을 PATCH 한다', async () => {
    const { exe, argsLog } = await fakeGh({})
    const gh = new GithubAdapter({ repoRoot: '/tmp', executable: exe })
    await gh.updatePrTitle(PR, '새 제목')
    expect(await readLog(argsLog)).toContain('새 제목')
  })

  it('dry-run 은 설명을 쓰지 않는다', async () => {
    const { exe, argsLog } = await fakeGh({})
    const gh = new GithubAdapter({ repoRoot: '/tmp', executable: exe, dryRun: true })
    await gh.updatePrBody(PR, '새 설명')
    expect(await readLog(argsLog)).not.toContain('PATCH')
  })
})

describe('상태 체크', () => {
  it('neutral 을 success 로 보낸다 (GitHub commit status 에 neutral 이 없다)', async () => {
    const { exe, argsLog } = await fakeGh({})
    const gh = new GithubAdapter({ repoRoot: '/tmp', executable: exe })
    await gh.setStatusCheck(PR, 'sha1', { state: 'neutral', description: 'finding 3개' })
    const log = await readLog(argsLog)
    expect(log).toContain('state=success')
    expect(log).toContain('context=veriqo/review')
  })

  it('pending 은 그대로 보낸다 — 리뷰가 도는 중이라는 뜻이다', async () => {
    // `neutral` 과 달리 GitHub commit status 에 `pending` 이 있다. success 로
    // 바꿔 보내면 리뷰가 끝나기도 전에 초록이 되어 머지를 부른다.
    const { exe, argsLog } = await fakeGh({})
    const gh = new GithubAdapter({ repoRoot: '/tmp', executable: exe })
    await gh.setStatusCheck(PR, 'sha1', { state: 'pending', description: '리뷰 중…' })
    const log = await readLog(argsLog)
    expect(log).toContain('state=pending')
    expect(log, 'success 로 둔갑하면 안 된다').not.toContain('state=success')
  })

  it('failure 는 그대로 보낸다', async () => {
    const { exe, argsLog } = await fakeGh({})
    const gh = new GithubAdapter({ repoRoot: '/tmp', executable: exe })
    await gh.setStatusCheck(PR, 'sha1', { state: 'failure', description: 'critical' })
    expect(await readLog(argsLog)).toContain('state=failure')
  })

  it('설명을 140자로 자른다', async () => {
    const { exe, argsLog } = await fakeGh({})
    const gh = new GithubAdapter({ repoRoot: '/tmp', executable: exe })
    await gh.setStatusCheck(PR, 'sha1', { state: 'success', description: 'x'.repeat(300) })
    const log = await readLog(argsLog)
    expect(log).toContain('x'.repeat(140))
    expect(log).not.toContain('x'.repeat(141))
  })
})

describe('체크 상태 결정', () => {
  it('finding 이 없으면 success', () => {
    expect(decideCheck([]).state).toBe('success')
  })

  it('finding 이 있으면 기본은 neutral (머지를 막지 않는다)', () => {
    // 리뷰 도구가 기본으로 머지를 막으면 사람들이 도구를 끈다.
    expect(decideCheck([finding({ severity: 'critical' })]).state).toBe('neutral')
  })

  it('failOn 을 넘기면 그 이상에서 failure', () => {
    const fs = [finding({ severity: 'critical' })]
    expect(decideCheck(fs, { failOnSeverity: 'critical' }).state).toBe('failure')
    expect(decideCheck(fs, { failOnSeverity: 'major' }).state).toBe('failure')
  })

  it('임계값보다 낮으면 neutral 이다', () => {
    const fs = [finding({ severity: 'minor' })]
    expect(decideCheck(fs, { failOnSeverity: 'critical' }).state).toBe('neutral')
  })

  it('미해결 이전 코멘트가 있으면 success 가 아니다', () => {
    expect(decideCheck([], { unresolvedCount: 2 }).state).toBe('neutral')
    expect(decideCheck([], { unresolvedCount: 2 }).description).toContain('미해결 2개')
  })
})

describe('gh 부재 처리', () => {
  it('설치·로그인을 안내하고 대리 인증을 시도하지 않는다', async () => {
    const gh = new GithubAdapter({ repoRoot: '/tmp', executable: '/nonexistent/gh-xyz' })
    await expect(gh.fetchPrMeta(PR)).rejects.toThrow(/설치하고 로그인/)
  })
})

describe('커밋의 설정 파일', () => {
  /** GraphQL 응답 하나를 그대로 내는 가짜 `gh` */
  async function fakeGraphql(response: unknown): Promise<{ exe: string; argsLog: string }> {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-fakegql-'))
    const exe = join(dir, 'gh')
    const argsLog = join(dir, 'args.txt')
    await writeFile(
      exe,
      [
        '#!/bin/sh',
        `printf '%s\\n' "$@" >> ${argsLog}`,
        `cat <<'J'`,
        JSON.stringify(response),
        'J',
        '',
      ].join('\n'),
    )
    await chmod(exe, 0o755)
    return { exe, argsLog }
  }

  const blob = (text: string) => ({ text, isTruncated: false })

  it('워킹 트리에서 찾을 때와 같은 순서로 첫 번째를 고른다', async () => {
    // `.veriqo.*` 가 없으면 `.coderabbit.yaml` 이다 — `.coderabbit.yml` 보다 먼저다.
    const { exe, argsLog } = await fakeGraphql({
      data: {
        repository: {
          f0: null,
          f1: null,
          f2: blob('reviews:\n  profile: chill\n'),
          f3: blob('reviews:\n  profile: assertive\n'),
        },
      },
    })
    const gh = new GithubAdapter({ repoRoot: '/tmp', executable: exe })
    const got = await gh.fetchConfigFileAt('acme', 'app', 'abc123')
    expect(got).toEqual({ name: '.coderabbit.yaml', source: 'reviews:\n  profile: chill\n' })
    // **그 커밋의** 파일을 묻는다 — 기본 브랜치의 것을 읽으면 PR 이 바꾼 설정을 못 본다.
    const log = await readLog(argsLog)
    expect(log).toContain('e0=abc123:.veriqo.yaml')
    expect(log).toContain('e3=abc123:.coderabbit.yml')
  })

  it('설정 파일이 없으면 null 이다', async () => {
    const { exe } = await fakeGraphql({
      data: { repository: { f0: null, f1: null, f2: null, f3: null } },
    })
    const gh = new GithubAdapter({ repoRoot: '/tmp', executable: exe })
    expect(await gh.fetchConfigFileAt('acme', 'app', 'abc123')).toBeNull()
  })

  it('잘린 파일을 "설정 없음"으로 읽지 않는다 — 차단 체크를 못 보고 통과시킨다', async () => {
    const { exe } = await fakeGraphql({
      data: { repository: { f0: { text: 'reviews:', isTruncated: true }, f1: null } },
    })
    const gh = new GithubAdapter({ repoRoot: '/tmp', executable: exe })
    await expect(gh.fetchConfigFileAt('acme', 'app', 'abc123')).rejects.toThrow(/온전히/)
  })

  it('바이너리(text 가 null)도 모르는 것으로 본다', async () => {
    const { exe } = await fakeGraphql({
      data: { repository: { f0: { text: null, isTruncated: false } } },
    })
    const gh = new GithubAdapter({ repoRoot: '/tmp', executable: exe })
    await expect(gh.fetchConfigFileAt('acme', 'app', 'abc123')).rejects.toThrow(/온전히/)
  })

  it('리포를 못 읽으면 던진다 — "설정 없음"과 구별한다', async () => {
    const { exe } = await fakeGraphql({ data: { repository: null } })
    const gh = new GithubAdapter({ repoRoot: '/tmp', executable: exe })
    await expect(gh.fetchConfigFileAt('acme', 'app', 'abc123')).rejects.toThrow(/읽지 못했다/)
  })
})
