import { chmod, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { activeFindings, type Db, openDb } from '@veriqo/store'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { git } from '../git/run.js'
import { runReview } from './run.js'
import type { CandidateFinding } from './schema.js'

/**
 * 파이프라인 통합 테스트.
 *
 * 가짜 `claude` 를 써서 쿼터를 쓰지 않고 전체 경로를 돈다:
 * git diff → 경로 필터 → patchId → reviewKey → 프로바이더 → 스키마 검증 → DB.
 */

const CANDIDATE: CandidateFinding = {
  file: 'src/a.ts',
  lineStart: 3,
  lineEnd: 3,
  snippet: 'total += xs[i]',
  type: 'Potential issue',
  severity: 'major',
  category: 'functional correctness',
  effort: { effort: 'low', reward: 'high' },
  confidence: 0.9,
  shortSummary: 'off-by-one',
  summary: '루프가 배열 끝을 넘어간다',
  failureScenario: 'sum([1,2,3]) 이 6 대신 NaN 을 반환한다',
  agentPrompt: '조건을 i < xs.length 로 되돌려라',
}

/** 가짜 claude. init + result 를 내고 끝난다 */
async function fakeClaude(findings: CandidateFinding[]): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'veriqo-fake-claude-'))
  const exe = join(dir, 'claude')
  const init = JSON.stringify({
    type: 'system',
    subtype: 'init',
    session_id: 's1',
    tools: ['Read', 'Grep', 'Glob', 'StructuredOutput'],
    mcp_servers: [],
  })
  const result = JSON.stringify({
    type: 'result',
    subtype: 'success',
    is_error: false,
    num_turns: 1,
    total_cost_usd: 0.01,
    usage: { input_tokens: 5, output_tokens: 50, cache_read_input_tokens: 100 },
    structured_output: { findings },
  })
  // 단일 인용부호가 섞이지 않도록 heredoc 을 쓴다.
  await writeFile(exe, `#!/bin/sh\ncat <<'JSON'\n${init}\n${result}\nJSON\n`)
  await chmod(exe, 0o755)
  return exe
}

/** 변경이 있는 임시 git 리포 */
async function repoWithChange(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'veriqo-repo-'))
  await git(['init', '-q', '.'], { cwd: dir })
  await git(['config', 'user.email', 't@t.t'], { cwd: dir })
  await git(['config', 'user.name', 't'], { cwd: dir })
  await writeFile(join(dir, 'a.ts'), 'export const n = 1\n')
  await git(['add', '-A'], { cwd: dir })
  await git(['commit', '-qm', 'base'], { cwd: dir })
  await writeFile(join(dir, 'a.ts'), 'export const n = 2\n')
  return dir
}

describe('리뷰 파이프라인', () => {
  let db: Db
  beforeEach(() => {
    db = openDb({ path: ':memory:' })
  })
  afterEach(() => {
    db.$client.close()
  })

  const run = async (exe: string, cwd: string, over: Record<string, unknown> = {}) =>
    await runReview(db, {
      cwd,
      repoId: 'test/repo',
      scope: { uncommitted: true },
      config: {},
      executable: exe,
      ...over,
    })

  it('finding 을 저장하고 돌려준다', async () => {
    const [exe, cwd] = await Promise.all([fakeClaude([CANDIDATE]), repoWithChange()])
    const r = await run(exe, cwd)
    expect(r.fromCache).toBe(false)
    expect(r.findings).toHaveLength(1)
    expect(r.findings[0]?.failureScenario).toContain('NaN')
    expect(activeFindings(db, r.reviewId)).toHaveLength(1)
    expect(r.usage.costUsd).toBeCloseTo(0.01)
  })

  it('두 번째 실행은 캐시를 쓴다 (reviewKey 멱등성)', async () => {
    const [exe, cwd] = await Promise.all([fakeClaude([CANDIDATE]), repoWithChange()])
    const first = await run(exe, cwd)
    const second = await run(exe, cwd)
    expect(second.fromCache).toBe(true)
    expect(second.reviewId).toBe(first.reviewId)
    expect(second.findings).toHaveLength(1)
  })

  it('force 는 이전 리뷰를 지우고 새로 만든다', async () => {
    const [exe, cwd] = await Promise.all([fakeClaude([CANDIDATE]), repoWithChange()])
    const first = await run(exe, cwd)
    const forced = await run(exe, cwd, { force: true })
    expect(forced.fromCache).toBe(false)
    // 같은 행에 덮어쓰면 옛 finding 이 남는다. 새 행이어야 한다.
    expect(forced.reviewId).not.toBe(first.reviewId)
    expect(activeFindings(db, first.reviewId)).toHaveLength(0)
  })

  it('force 재리뷰에서 사라진 finding 이 부활하지 않는다', async () => {
    const cwd = await repoWithChange()
    const two = await fakeClaude([CANDIDATE, { ...CANDIDATE, snippet: '두 번째 결함' }])
    const one = await fakeClaude([CANDIDATE])

    const first = await run(two, cwd)
    expect(first.findings).toHaveLength(2)

    // 이번엔 하나만 보고한다 → 사라진 하나가 남아 있으면 안 된다.
    const forced = await run(one, cwd, { force: true })
    expect(forced.findings).toHaveLength(1)

    // 캐시 경로로 다시 읽어도 1개여야 한다 (부활 금지).
    const cached = await run(one, cwd)
    expect(cached.fromCache).toBe(true)
    expect(cached.findings).toHaveLength(1)
  })

  it('같은 id 의 후보를 중복 저장하지 않는다', async () => {
    // 스니펫·파일·category 가 같으면 id 가 같다 (라인 번호를 쓰지 않으므로).
    const exe = await fakeClaude([CANDIDATE, { ...CANDIDATE, lineStart: 90, lineEnd: 90 }])
    const cwd = await repoWithChange()
    const r = await run(exe, cwd)
    // 출력과 DB 개수가 갈리면 안 된다.
    expect(r.findings).toHaveLength(1)
    expect(activeFindings(db, r.reviewId)).toHaveLength(1)
  })

  it('스키마를 어긴 후보를 버리고 개수를 보고한다', async () => {
    const bad = { ...CANDIDATE } as Record<string, unknown>
    delete bad.failureScenario
    const exe = await fakeClaude([CANDIDATE, bad as unknown as CandidateFinding])
    const cwd = await repoWithChange()
    const r = await run(exe, cwd)
    expect(r.findings).toHaveLength(1)
    expect(r.rejectedCount).toBe(1)
  })

  it('dry-run 은 DB 를 쓰지 않고 프롬프트만 낸다', async () => {
    const cwd = await repoWithChange()
    const r = await runReview(undefined, {
      cwd,
      repoId: 'test/repo',
      scope: { uncommitted: true },
      config: {},
      dryRun: true,
    })
    expect(r.prompts).toHaveLength(1)
    expect(r.prompts?.[0]?.full).toContain('export const n = 2')
    expect(r.findings).toEqual([])
  })

  it('dry-run 이 아니면 DB 핸들을 요구한다', async () => {
    const cwd = await repoWithChange()
    await expect(
      runReview(undefined, {
        cwd,
        repoId: 'test/repo',
        scope: { uncommitted: true },
        config: {},
      }),
    ).rejects.toThrow(/DB 핸들/)
  })

  it('경로 필터에 전부 걸리면 그 사실을 말한다', async () => {
    const exe = await fakeClaude([])
    const cwd = await repoWithChange()
    await expect(
      run(exe, cwd, { config: { reviews: { path_filters: ['!**/*.ts'] } } }),
    ).rejects.toThrow(/경로 필터/)
  })

  it('실패한 리뷰는 캐시되지 않고 지출이 기록된다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-fake-bad-'))
    const exe = join(dir, 'claude')
    // 스키마 위반이 아니라 무작업 결과 — exit 0 인데 토큰이 0 이다.
    const init = JSON.stringify({
      type: 'system',
      subtype: 'init',
      session_id: 's',
      tools: ['Read', 'Grep', 'Glob', 'StructuredOutput'],
      mcp_servers: [],
    })
    const result = JSON.stringify({
      type: 'result',
      subtype: 'success',
      is_error: false,
      num_turns: 0,
      total_cost_usd: 0,
      usage: { input_tokens: 0, output_tokens: 0 },
    })
    await writeFile(exe, `#!/bin/sh\ncat <<'JSON'\n${init}\n${result}\nJSON\n`)
    await chmod(exe, 0o755)

    const cwd = await repoWithChange()
    await expect(run(exe, cwd)).rejects.toThrow(/아무 작업도 하지 않았다/)

    // 실패 행은 남지만 재사용되지 않는다 → 다음 실행은 다시 돌린다.
    const good = await fakeClaude([CANDIDATE])
    const r = await run(good, cwd)
    expect(r.fromCache).toBe(false)
    expect(r.findings).toHaveLength(1)
  })

  it('오류로 끝나도 그때까지 쓴 지출을 기록한다', async () => {
    // 실패 전에 완료된 차원은 실제로 돈을 썼다. 비우면 비용 집계가 0 으로 본다.
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-fake-err-'))
    const exe = join(dir, 'claude')
    const init = JSON.stringify({
      type: 'system',
      subtype: 'init',
      session_id: 's',
      tools: ['Read', 'Grep', 'Glob', 'StructuredOutput'],
      mcp_servers: [],
    })
    const result = JSON.stringify({
      type: 'result',
      subtype: 'error_during_execution',
      is_error: true,
      num_turns: 3,
      total_cost_usd: 0.42,
      usage: { input_tokens: 7, output_tokens: 900, cache_read_input_tokens: 5000 },
    })
    await writeFile(exe, `#!/bin/sh\ncat <<'JSON'\n${init}\n${result}\nJSON\n`)
    await chmod(exe, 0o755)

    const cwd = await repoWithChange()
    await expect(run(exe, cwd)).rejects.toThrow(/오류로 끝났다/)

    const row = db.$client
      .prepare(
        'select status, cost_usd_micros, output_tokens from reviews order by id desc limit 1',
      )
      .get() as {
      status: string
      cost_usd_micros: number | null
      output_tokens: number | null
    }
    expect(row.status).toBe('error')
    expect(row.cost_usd_micros).toBe(420_000)
    expect(row.output_tokens).toBe(900)
  })

  it('툴 락이 깨지면 리뷰를 중단한다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-fake-leak-'))
    const exe = join(dir, 'claude')
    const init = JSON.stringify({
      type: 'system',
      subtype: 'init',
      session_id: 's',
      // 쓰기 툴이 살아 있는 세션
      tools: ['Read', 'Write', 'Bash'],
      mcp_servers: [],
    })
    await writeFile(exe, `#!/bin/sh\ncat <<'JSON'\n${init}\nJSON\n`)
    await chmod(exe, 0o755)
    const cwd = await repoWithChange()
    await expect(run(exe, cwd)).rejects.toThrow(/툴 락이 깨졌다/)
  })
})
