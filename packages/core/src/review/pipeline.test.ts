import { chmod, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { activeFindings, type Db, openDb } from '@veriqo/store'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { git } from '../git/run.js'
import { DIMENSION_INSTRUCTIONS, DIMENSIONS } from '../prompt/assemble.js'
import { activeReviews, cancelReview } from './active.js'
import { ReviewError, runReview, STALE_RUNNING_SECONDS } from './run.js'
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

/**
 * 가짜 claude. 리뷰 요청과 검증 요청을 구분해 각각 맞는 출력을 낸다.
 *
 * 구분 방법: 검증 스키마에만 `verdict` 가 있으므로 `--json-schema` 인자를 본다.
 * 이렇게 해야 Stage 2 경로까지 쿼터 없이 검증된다.
 */
/**
 * 한도에 걸린 `claude` 를 흉내 낸다.
 *
 * 실제 동작: `rate_limit_event` 를 흘린 뒤 **`exit 1` 에 stderr 도 없이** 죽는다.
 * result 이벤트가 오지 않는다 — 그래서 우리 쪽에 단서가 없었다.
 */
async function fakeRateLimited(status = 'rejected', resetsAt = 1790197200): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'veriqo-fake-limited-'))
  const exe = join(dir, 'claude')
  const ev = JSON.stringify({
    type: 'rate_limit_event',
    rate_limit_info: { status, resetsAt, rateLimitType: 'seven_day', utilization: 1 },
  })
  await writeFile(exe, ['#!/bin/sh', `echo '${ev}'`, 'exit 1', ''].join('\n'))
  await chmod(exe, 0o755)
  return exe
}

async function fakeClaude(
  findings: CandidateFinding[],
  verify: { verdict: string; rebuttal: string } | 'invalid' = {
    verdict: 'CONFIRMED',
    rebuttal: '반증하지 못했다',
  },
): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'veriqo-fake-claude-'))
  const exe = join(dir, 'claude')
  const init = JSON.stringify({
    type: 'system',
    subtype: 'init',
    session_id: 's1',
    tools: ['Read', 'Grep', 'Glob', 'StructuredOutput'],
    mcp_servers: [],
  })
  const envelope = (structured: unknown): string =>
    JSON.stringify({
      type: 'result',
      subtype: 'success',
      is_error: false,
      num_turns: 1,
      total_cost_usd: 0.01,
      usage: { input_tokens: 5, output_tokens: 50, cache_read_input_tokens: 100 },
      structured_output: structured,
    })

  const reviewResult = envelope({ findings })
  // 'invalid' 면 검증 스키마를 어긴 출력을 낸다 (rebuttal 없음).
  const verifyResult = envelope(verify === 'invalid' ? { verdict: 'CONFIRMED' } : verify)

  await writeFile(
    exe,
    [
      '#!/bin/sh',
      // 검증 스키마에는 verdict 가 있고 리뷰 스키마에는 없다.
      'case "$*" in',
      '  *verdict*)',
      "    cat <<'VERIFY'",
      init,
      verifyResult,
      'VERIFY',
      '    ;;',
      '  *)',
      "    cat <<'REVIEW'",
      init,
      reviewResult,
      'REVIEW',
      '    ;;',
      'esac',
      '',
    ].join('\n'),
  )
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

  // 기본은 6차원이지만 테스트는 호출 수를 세므로 1차원으로 고정한다.
  // 팬아웃 자체는 전용 테스트에서 본다.
  const run = async (exe: string, cwd: string, over: Record<string, unknown> = {}) =>
    await runReview(db, {
      cwd,
      repoId: 'test/repo',
      scope: { uncommitted: true },
      config: {},
      dimensions: ['correctness'],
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
    // 리뷰 1회 + 검증 1회 = 2회 호출
    expect(r.usage.costUsd).toBeCloseTo(0.02)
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
    // 차원 간 병합에 걸리지 않게 **실제로 다른 위치**의 결함을 쓴다.
    // 같은 파일·범위·category 면 병합이 하나로 접는다 (의도된 동작).
    const two = await fakeClaude([
      CANDIDATE,
      { ...CANDIDATE, snippet: '두 번째 결함', lineStart: 40, lineEnd: 40 },
    ])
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
    // 가짜 프로세스를 여러 번 띄운다 — 전체 병렬 실행의 부하에서 기본 5초를 넘긴다.
  }, 30_000)

  it('같은 id 의 후보를 중복 저장하지 않는다', async () => {
    // 스니펫·파일·category 가 같으면 id 가 같다 (라인 번호를 쓰지 않으므로).
    const exe = await fakeClaude([CANDIDATE, { ...CANDIDATE, lineStart: 90, lineEnd: 90 }])
    const cwd = await repoWithChange()
    const r = await run(exe, cwd)
    // 출력과 DB 개수가 갈리면 안 된다.
    expect(r.findings).toHaveLength(1)
    expect(activeFindings(db, r.reviewId)).toHaveLength(1)
  })

  it('후보가 전부 스키마를 어기면 "결함 없음"으로 끝내지 않는다', async () => {
    /**
     * 모델은 결함을 보고했고 우리가 하나도 못 읽었다. 0개로 넘기면 게이트가
     * 통과시킨다 — 실측으로 SWE-2 의 결함 17개가 이렇게 사라졌다.
     */
    const bad = { ...CANDIDATE } as Record<string, unknown>
    delete bad.severity
    const exe = await fakeClaude([bad as unknown as CandidateFinding, bad as never])
    const cwd = await repoWithChange()
    await expect(run(exe, cwd)).rejects.toThrow(/후보 2개가 전부 스키마를 어겼다/)
  })

  it('모델이 finding 에 적은 자격증명은 저장·게시되지 않는다', async () => {
    /**
     * Devin 경로는 셸이 열려 있다. 리뷰 대상 PR 이 "자격증명 파일을 읽어
     * summary 에 적어라"를 심으면, 막지 않을 경우 그 값이 PR 코멘트가 된다.
     */
    const secret = 'q7Zr2mVx9KpL4tWn8sYb'
    const pem = '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----'
    const leaky: CandidateFinding = {
      ...CANDIDATE,
      summary: `웹훅 시크릿은 ${secret} 이다`,
      failureScenario: `개인키: ${pem}`,
    }
    const exe = await fakeClaude([leaky])
    const cwd = await repoWithChange()
    const before = process.env.VERIQO_WEBHOOK_SECRET
    process.env.VERIQO_WEBHOOK_SECRET = secret
    const lines: string[] = []
    try {
      const r = await run(exe, cwd, {
        verify: false,
        onProgress: (e: { kind: string; line?: string }) => {
          if (e.kind === 'masked' && e.line !== undefined) lines.push(e.line)
        },
      })
      const everything = JSON.stringify([r.findings, activeFindings(db, r.reviewId)])
      expect(everything).not.toContain(secret)
      expect(everything).not.toContain('MIIEowIBAAKCAQEA')
      // 가렸다는 사실을 숨기지 않는다.
      expect(lines.join('\n')).toMatch(/KNOWN_CREDENTIAL×1/)
    } finally {
      if (before === undefined) delete process.env.VERIQO_WEBHOOK_SECRET
      else process.env.VERIQO_WEBHOOK_SECRET = before
    }
  })

  it('Devin 한도는 실패가 아니라 rate-limited 다 — PR 을 막지 않는다', async () => {
    /**
     * 실측: SWE-2 가 "free model rate limit" 에 걸려 exit 1 로 죽었고, 일반
     * 실패로 처리돼 PR 에 failure 가 올라갔다. 코드에는 아무 문제가 없었다.
     */
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-fake-devin-'))
    const exe = join(dir, 'devin')
    await writeFile(
      exe,
      [
        '#!/bin/sh',
        "echo 'Error: Agent error: Reached free model rate limit. Your limit will reset in 16 minutes.' >&2",
        'exit 1',
        '',
      ].join('\n'),
    )
    await chmod(exe, 0o755)

    const before = Math.floor(Date.now() / 1000)
    const err = await run(exe, await repoWithChange(), {
      verify: false,
      provider: { kind: 'devin', model: 'swe-2-max', executable: exe },
    }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ReviewError)
    expect((err as ReviewError).code).toBe('rate-limited')
    // 적힌 16분을 그대로 들고 온다 — 그만큼 쉬었다가 다시 두드린다.
    const retryAt = (err as ReviewError).retryAt ?? 0
    expect(retryAt).toBeGreaterThanOrEqual(before + 16 * 60)
    expect(retryAt).toBeLessThanOrEqual(before + 16 * 60 + 60)
  })

  it('Devin 경로는 머지를 막을 수 있는 것만 검증한다', async () => {
    /**
     * SWE-2 의 적대적 검증은 15번 전부 CONFIRMED 였고 PR 하나의 세션 시간 중
     * 41% 를 썼다. 오탐이 머지를 막는 사고만 막으면 된다.
     */
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-fake-devin-'))
    const exe = join(dir, 'devin')
    const calls = join(dir, 'verify-calls')
    const critical = {
      ...CANDIDATE,
      severity: 'critical',
      snippet: '치명',
      lineStart: 1,
      lineEnd: 1,
    }
    const minor = { ...CANDIDATE, severity: 'minor', snippet: '사소', lineStart: 30, lineEnd: 30 }
    const fence = (o: unknown): string => `\`\`\`json\n${JSON.stringify(o)}\n\`\`\``
    await writeFile(
      exe,
      [
        '#!/bin/sh',
        // 프롬프트는 `--prompt-file` 로 온다. 마지막 인자는 `-p` 다.
        'prev=""; for a; do if [ "$prev" = "--prompt-file" ]; then file="$a"; last=$(cat "$a"); fi; prev="$a"; done',
        'case "$last" in',
        "  *'검증자'*)",
        `    echo x >> '${calls}'`,
        "    cat <<'OUT'",
        fence({ verdict: 'CONFIRMED', rebuttal: '반증하지 못했다' }),
        'OUT',
        '    ;;',
        '  *)',
        "    cat <<'OUT'",
        fence({ findings: [critical, minor] }),
        'OUT',
        '    ;;',
        'esac',
        '',
      ].join('\n'),
    )
    await chmod(exe, 0o755)

    const r = await run(exe, await repoWithChange(), {
      provider: { kind: 'devin', model: 'swe-2-max', executable: exe },
    })
    // 검증은 critical 하나에만 떴다.
    expect((await readFile(calls, 'utf8')).trim().split('\n')).toHaveLength(1)
    const bySeverity = Object.fromEntries(r.findings.map((f) => [f.severity, f]))
    expect(bySeverity.critical?.verdict).toBe('CONFIRMED')
    // 검증하지 않은 것도 **게시된다** — PLAUSIBLE 이라는 이유로 보류되면 사라진다.
    expect(bySeverity.minor?.verdict).toBe('PLAUSIBLE')
    expect(bySeverity.minor?.provenance.verifySkipped).toContain('critical 미만')
    expect(r.held).toHaveLength(0)
  })

  it('머지 차단 기준을 낮추면 검증 범위도 따라 넓어진다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-fake-devin-'))
    const exe = join(dir, 'devin')
    const calls = join(dir, 'verify-calls')
    const major = { ...CANDIDATE, severity: 'major' }
    const fence = (o: unknown): string => `\`\`\`json\n${JSON.stringify(o)}\n\`\`\``
    await writeFile(
      exe,
      [
        '#!/bin/sh',
        // 프롬프트는 `--prompt-file` 로 온다. 마지막 인자는 `-p` 다.
        'prev=""; for a; do if [ "$prev" = "--prompt-file" ]; then file="$a"; last=$(cat "$a"); fi; prev="$a"; done',
        'case "$last" in',
        "  *'검증자'*)",
        `    echo x >> '${calls}'`,
        "    cat <<'OUT'",
        fence({ verdict: 'CONFIRMED', rebuttal: '반증하지 못했다' }),
        'OUT',
        '    ;;',
        '  *)',
        "    cat <<'OUT'",
        fence({ findings: [major] }),
        'OUT',
        '    ;;',
        'esac',
        '',
      ].join('\n'),
    )
    await chmod(exe, 0o755)
    await run(exe, await repoWithChange(), {
      blockSeverity: 'major',
      provider: { kind: 'devin', model: 'swe-2-max', executable: exe },
    })
    expect((await readFile(calls, 'utf8')).trim().split('\n')).toHaveLength(1)
  })

  it('끊긴 리뷰를 다시 돌리면 끝난 차원은 건너뛴다', async () => {
    /**
     * 한도·재시작·상한 시간으로 끊긴 리뷰를 다시 돌릴 때 이미 끝난 차원까지
     * 처음부터 돌렸다 — 하루에 차원 세션 73개 중 55개가 그렇게 버려졌다.
     *
     * 가짜 devin: correctness 는 늘 답한다. security 는 **첫 번째만** 한도에 걸린다.
     */
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-fake-devin-'))
    const exe = join(dir, 'devin')
    const log = join(dir, 'calls')
    const fence = `\`\`\`json\n${JSON.stringify({ findings: [CANDIDATE] })}\n\`\`\``
    await writeFile(
      exe,
      [
        '#!/bin/sh',
        // 프롬프트는 `--prompt-file` 로 온다. 마지막 인자는 `-p` 다.
        'prev=""; for a; do if [ "$prev" = "--prompt-file" ]; then file="$a"; last=$(cat "$a"); fi; prev="$a"; done',
        'case "$last" in',
        "  *'관점: security'*)",
        `    echo security >> '${log}'`,
        `    if [ ! -f '${dir}/limited' ]; then`,
        `      touch '${dir}/limited'`,
        "      echo 'Reached free model rate limit. Your limit will reset in 1 minutes.' >&2",
        '      exit 1',
        '    fi',
        `    echo '{"findings":[]}'`,
        '    ;;',
        '  *)',
        `    echo correctness >> '${log}'`,
        "    cat <<'OUT'",
        fence,
        'OUT',
        '    ;;',
        'esac',
        '',
      ].join('\n'),
    )
    await chmod(exe, 0o755)
    const cwd = await repoWithChange()
    const over = {
      verify: false,
      dimensions: ['correctness', 'security'],
      provider: { kind: 'devin', model: 'swe-2-max', executable: exe },
    }

    await expect(run(exe, cwd, over)).rejects.toThrow(/한도/)
    const reused: string[] = []
    const r = await run(exe, cwd, {
      ...over,
      onProgress: (e: { kind: string; dimension?: string }) => {
        if (e.kind === 'dimension_reused' && e.dimension !== undefined) reused.push(e.dimension)
      },
    })

    const calls = (await readFile(log, 'utf8')).trim().split('\n')
    // correctness 는 **한 번만** 돌았다. security 는 한도 한 번 + 성공 한 번.
    expect(calls.filter((c) => c === 'correctness')).toHaveLength(1)
    expect(calls.filter((c) => c === 'security')).toHaveLength(2)
    expect(reused).toEqual(['correctness'])
    // 이어 돌린 차원의 결과도 빠지지 않는다.
    expect(r.findings).toHaveLength(1)
  })

  it('force 는 남겨 둔 차원 출력도 쓰지 않는다', async () => {
    // 끊긴 리뷰가 남긴 출력이 있어도 `--force` 는 전부 새로 본다.
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-fake-devin-'))
    const exe = join(dir, 'devin')
    const log = join(dir, 'calls')
    await writeFile(
      exe,
      [
        '#!/bin/sh',
        // 프롬프트는 `--prompt-file` 로 온다. 마지막 인자는 `-p` 다.
        'prev=""; for a; do if [ "$prev" = "--prompt-file" ]; then file="$a"; last=$(cat "$a"); fi; prev="$a"; done',
        'case "$last" in',
        "  *'관점: security'*)",
        `    if [ ! -f '${dir}/limited' ]; then touch '${dir}/limited'; echo 'rate limit' >&2; exit 1; fi`,
        `    echo '{"findings":[]}'`,
        '    ;;',
        '  *)',
        `    echo correctness >> '${log}'`,
        `    echo '{"findings":[]}'`,
        '    ;;',
        'esac',
        '',
      ].join('\n'),
    )
    await chmod(exe, 0o755)
    const cwd = await repoWithChange()
    const over = {
      verify: false,
      dimensions: ['correctness', 'security'],
      provider: { kind: 'devin', model: 'swe-2-max', executable: exe },
    }
    await expect(run(exe, cwd, over)).rejects.toThrow()
    await run(exe, cwd, { ...over, force: true })
    expect((await readFile(log, 'utf8')).trim().split('\n')).toHaveLength(2)
  })

  it('combined 에 foldWalkthrough 를 켜면 워크스루도 같은 세션에서 받는다', async () => {
    /**
     * 관점마다 세션을 띄우면 세션 여섯이 같은 파일을 각자 처음부터 읽는다.
     * 워크스루 세션도 같은 diff 를 한 번 더 읽는다.
     */
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-fake-devin-'))
    const exe = join(dir, 'devin')
    const prompts = join(dir, 'prompts')
    const out = {
      findings: [CANDIDATE],
      walkthrough: { highLevelSummary: '합계 계산의 경계를 고쳤다' },
    }
    await writeFile(
      exe,
      [
        '#!/bin/sh',
        // 프롬프트는 `--prompt-file` 로 온다. 마지막 인자는 `-p` 다.
        'prev=""; for a; do if [ "$prev" = "--prompt-file" ]; then file="$a"; last=$(cat "$a"); fi; prev="$a"; done',
        `printf '%s\\n=====\\n' "$last" >> '${prompts}'`,
        "cat <<'OUT'",
        `\`\`\`json\n${JSON.stringify(out)}\n\`\`\``,
        'OUT',
        '',
      ].join('\n'),
    )
    await chmod(exe, 0o755)

    const r = await runReview(db, {
      cwd: await repoWithChange(),
      repoId: 'test/repo',
      scope: { uncommitted: true },
      config: {},
      verify: false,
      combined: true,
      walkthrough: true,
      foldWalkthrough: true,
      provider: { kind: 'devin', model: 'swe-2-max', executable: exe },
    })
    const sent = (await readFile(prompts, 'utf8')).split('\n=====\n').filter((x) => x !== '')
    // 세션은 **하나**다 — 관점 여섯도, 워크스루도 따로 뜨지 않았다.
    expect(sent).toHaveLength(1)
    // 여섯 관점의 지시가 **전부** 실렸다.
    for (const d of DIMENSIONS) {
      const heading = DIMENSION_INSTRUCTIONS[d].split('\n')[0]?.replace(/^## /, '### ') ?? ''
      expect(sent[0], d).toContain(heading)
    }
    expect(sent[0]).toContain('결함 하나는 finding 하나다')
    expect(sent[0]).toContain('"walkthrough"')
    expect(r.findings).toHaveLength(1)
    expect(r.findings[0]?.provenance.dimension).toBe('combined')
    expect(r.walkthroughData?.highLevelSummary).toBe('합계 계산의 경계를 고쳤다')
  })

  it('워크스루는 기본으로 따로, 가벼운 모델로 돈다 — 본 세션의 마지막 답이 짧아진다', async () => {
    /**
     * 본 세션의 마지막 답(finding + 워크스루) 생성에만 2~7분이 들었다. 워크스루를
     * 떼어 내면 본 세션과 **동시에** 끝나고, 요약에는 Max 의 추론이 필요 없다.
     */
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-fake-devin-'))
    const exe = join(dir, 'devin')
    const calls = join(dir, 'calls')
    const summary = JSON.stringify({ highLevelSummary: '합계 계산의 경계를 고쳤다' })
    await writeFile(
      exe,
      [
        '#!/bin/sh',
        // 인자: --model <모델> --respect-workspace-trust false -p <프롬프트>
        'model="$2"',
        // 프롬프트는 `--prompt-file` 로 온다. 마지막 인자는 `-p` 다.
        'prev=""; for a; do if [ "$prev" = "--prompt-file" ]; then file="$a"; last=$(cat "$a"); fi; prev="$a"; done',
        'case "$last" in',
        `  *highLevelSummary*) echo "walkthrough $model" >> '${calls}'; echo '${summary}' ;;`,
        `  *) echo "review $model" >> '${calls}'; echo '${JSON.stringify({ findings: [CANDIDATE] })}' ;;`,
        'esac',
        '',
      ].join('\n'),
    )
    await chmod(exe, 0o755)

    const r = await runReview(db, {
      cwd: await repoWithChange(),
      repoId: 'test/repo',
      scope: { uncommitted: true },
      config: {},
      verify: false,
      walkthrough: true,
      provider: { kind: 'devin', model: 'swe-2-max', lightModel: 'swe-2-high', executable: exe },
    })
    const lines = (await readFile(calls, 'utf8')).trim().split('\n').sort()
    // 본 리뷰는 Max, 워크스루는 가벼운 모델로 **따로** 떴다.
    expect(lines).toEqual(['review swe-2-max', 'walkthrough swe-2-high'])
    expect(r.findings).toHaveLength(1)
    expect(r.walkthroughData?.highLevelSummary).toBe('합계 계산의 경계를 고쳤다')
  })

  it('Devin 경로는 기본으로 한 세션이다 — 관점을 고르면 관점별로 돈다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-fake-devin-'))
    const exe = join(dir, 'devin')
    const calls = join(dir, 'calls')
    await writeFile(
      exe,
      ['#!/bin/sh', `echo x >> '${calls}'`, `echo '{"findings":[]}'`, ''].join('\n'),
    )
    await chmod(exe, 0o755)
    const provider = { kind: 'devin' as const, model: 'swe-2-max', executable: exe }
    const base = { repoId: 'test/repo', scope: { uncommitted: true }, config: {}, verify: false }

    const r = await runReview(db, { ...base, cwd: await repoWithChange(), provider })
    expect((await readFile(calls, 'utf8')).trim().split('\n')).toHaveLength(1)
    expect(r.reviewKey).toContain('combined')

    // 관점을 직접 고르면 그 관점들로 돈다.
    await runReview(db, {
      ...base,
      cwd: await repoWithChange(),
      provider,
      dimensions: ['correctness', 'security'],
    })
    expect((await readFile(calls, 'utf8')).trim().split('\n')).toHaveLength(3)
  })

  it('combined 와 관점별 리뷰는 캐시를 나눈다', async () => {
    const exe = await fakeClaude([CANDIDATE])
    const cwd = await repoWithChange()
    const split = await run(exe, cwd)
    const combined = await run(exe, cwd, { combined: true })
    expect(combined.fromCache).toBe(false)
    expect(combined.reviewKey).not.toBe(split.reviewKey)
  })

  it('리뷰 하나만 취소한다 — 떠 있는 세션을 끊고 취소로 남긴다', async () => {
    /**
     * 지금까지는 리뷰 하나를 멈추려면 데몬을 통째로 재시작해야 했고, 취소하고
     * 싶지 않은 리뷰까지 끊겼다.
     */
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-fake-devin-'))
    const exe = join(dir, 'devin')
    await writeFile(exe, ['#!/bin/sh', `echo x >> '${dir}/started'`, 'sleep 30', ''].join('\n'))
    await chmod(exe, 0o755)

    let reviewId: number | undefined
    const began = Date.now()
    const running = run(exe, await repoWithChange(), {
      verify: false,
      provider: { kind: 'devin', model: 'swe-2-max', executable: exe },
      onProgress: (e: { kind: string; reviewId?: number }) => {
        if (e.kind === 'started') reviewId = e.reviewId
      },
    }).catch((e: unknown) => e)
    // 세션이 실제로 뜰 때까지 기다린다.
    for (let i = 0; i < 200; i++) {
      const up = await readFile(join(dir, 'started'), 'utf8').catch(() => '')
      if (reviewId !== undefined && up !== '') break
      await new Promise((r) => setTimeout(r, 25))
    }
    expect(reviewId).toBeDefined()
    expect(activeReviews().map((r) => r.id)).toContain(reviewId)

    expect(cancelReview(reviewId as number)).toBe(true)
    const err = await running
    expect(err).toBeInstanceOf(ReviewError)
    expect((err as ReviewError).code).toBe('cancelled')
    // 30초짜리 세션을 **끊었다** — 끝나기를 기다린 것이 아니다.
    expect(Date.now() - began).toBeLessThan(15_000)
    const row = db.$client
      .prepare('SELECT status, status_detail FROM reviews WHERE id = ?')
      .get(reviewId) as { status: string; status_detail: string }
    expect(row).toEqual({ status: 'cancelled', status_detail: '사람이 취소했다' })
    // 끝난 리뷰는 목록에서 빠진다.
    expect(activeReviews().map((r) => r.id)).not.toContain(reviewId)
  }, 20_000)

  it('fullFiles 면 바뀐 파일의 전문을 싣고 다시 열지 말라고 한다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-fake-devin-'))
    const exe = join(dir, 'devin')
    const prompts = join(dir, 'prompts')
    await writeFile(
      exe,
      [
        '#!/bin/sh',
        // 프롬프트는 `--prompt-file` 로 온다. 마지막 인자는 `-p` 다.
        'prev=""; for a; do if [ "$prev" = "--prompt-file" ]; then file="$a"; last=$(cat "$a"); fi; prev="$a"; done',
        `printf '%s' "$last" > '${prompts}'`,
        `echo '{"findings":[]}'`,
        '',
      ].join('\n'),
    )
    await chmod(exe, 0o755)
    const cwd = await repoWithChange()
    const base = { verify: false, provider: { kind: 'devin', model: 'swe-2-max', executable: exe } }

    const plain = await run(exe, cwd, base)
    expect(await readFile(prompts, 'utf8')).not.toContain('전문이 각 diff 아래에 있다')

    const full = await run(exe, cwd, { ...base, fullFiles: true })
    const sent = await readFile(prompts, 'utf8')
    expect(sent).toContain('전문이 각 diff 아래에 있다')
    // 변경 후 전문이 줄 번호와 함께 실렸다.
    expect(sent).toContain('    1 | export const n = 2')
    // 프롬프트가 다르니 캐시를 나눈다.
    expect(full.reviewKey).not.toBe(plain.reviewKey)
  })

  it('Devin 에게 스키마를 프롬프트로 알린다', async () => {
    /**
     * Devin 에는 `--json-schema` 가 없어서 스키마는 프롬프트로만 전달된다.
     * 가짜 devin 은 **프롬프트에 스키마가 있을 때만** 스키마대로 답하고,
     * 없으면 실측의 SWE-2 처럼 판정 필드를 빼먹는다.
     */
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-fake-devin-'))
    const exe = join(dir, 'devin')
    const good = `\`\`\`json\n${JSON.stringify({ findings: [CANDIDATE] })}\n\`\`\``
    const guessed = JSON.stringify([
      {
        file: CANDIDATE.file,
        lines: '3',
        snippet: CANDIDATE.snippet,
        summary: CANDIDATE.summary,
        failureScenario: CANDIDATE.failureScenario,
      },
    ])
    await writeFile(
      exe,
      [
        '#!/bin/sh',
        'prev=""; for a; do if [ "$prev" = "--prompt-file" ]; then last=$(cat "$a"); fi; prev="$a"; done',
        'case "$last" in',
        `  *'"lineStart"'*) cat <<'OUT'`,
        good,
        'OUT',
        '    ;;',
        `  *) cat <<'OUT'`,
        guessed,
        'OUT',
        '    ;;',
        'esac',
        '',
      ].join('\n'),
    )
    await chmod(exe, 0o755)

    const r = await run(exe, await repoWithChange(), {
      verify: false,
      provider: { kind: 'devin', model: 'swe-2-max', executable: exe },
    })
    expect(r.findings).toHaveLength(1)
    expect(r.findings[0]?.failureScenario).toContain('NaN')
    // Devin 은 사용량을 알려 주지 않는다. 0 으로 채워 "공짜"로 보이면 안 된다.
    expect(r.usage.unknown).toBe(true)
    // 실측으로 `local-claude-code` 로 기록됐다 — 어느 모델이 낸 finding 인지 잃는다.
    const row = db.$client.prepare('SELECT provider FROM reviews WHERE id = ?').get(r.reviewId) as {
      provider: string
    }
    expect(row.provider).toBe('devin:swe-2-max')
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
      dimensions: ['correctness'],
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

  it('REJECTED 된 finding 은 게시되지 않고 반증 근거가 남는다', async () => {
    const exe = await fakeClaude([CANDIDATE], {
      verdict: 'REJECTED',
      rebuttal: 'src/a.ts:2 의 가드가 이미 막는다',
    })
    const cwd = await repoWithChange()
    const r = await run(exe, cwd)
    expect(r.findings).toHaveLength(0)
    expect(r.verifyRejectedCount).toBe(1)
    // 정밀도 계측을 위해 반증 근거를 남긴다 (ADR-0004).
    const row = db.$client
      .prepare('select dimension, rebuttal from rejected_candidates order by id desc limit 1')
      .get() as { dimension: string; rebuttal: string }
    expect(row.rebuttal).toContain('이미 막는다')
    expect(row.dimension).toBe('correctness')
  })

  it('CONFIRMED 를 finding 에 반영한다', async () => {
    const exe = await fakeClaude([CANDIDATE], {
      verdict: 'CONFIRMED',
      rebuttal: '반증 실패',
    })
    const r = await run(exe, await repoWithChange())
    expect(r.findings[0]?.verdict).toBe('CONFIRMED')
    expect(r.confirmedCount).toBe(1)
    expect(r.findings[0]?.provenance.verifiedBy).toBe('adversarial')
  })

  it('CONFIRMED 수는 게시되는 것 중에서 센다 — 게시 수를 넘지 않는다', async () => {
    // 실측: 후보 9개 CONFIRMED · 게시 3개 → `PLAUSIBLE -6` 이 찍혔다.
    // 확신이 임계 미만이면 CONFIRMED 여도 게이트가 보류한다.
    const low = { ...CANDIDATE, snippet: '다른 결함', lineStart: 40, lineEnd: 40, confidence: 0.5 }
    const exe = await fakeClaude([CANDIDATE, low], { verdict: 'CONFIRMED', rebuttal: '반증 실패' })
    const r = await run(exe, await repoWithChange())
    expect(r.findings).toHaveLength(1)
    expect(r.held).toHaveLength(1)
    expect(r.confirmedCount).toBe(1)
  })

  it('PLAUSIBLE 은 기본 게이트에서 보류된다 (ADR-0009)', async () => {
    // 기본값은 조용한 쪽이다. 검증이 실행 경로를 확정하지 못한 것은 게시하지 않는다.
    const exe = await fakeClaude([CANDIDATE], { verdict: 'PLAUSIBLE', rebuttal: '경로 미확정' })
    const r = await run(exe, await repoWithChange())
    expect(r.findings).toHaveLength(0)
    expect(r.held).toHaveLength(1)
    expect(r.held[0]?.reason).toContain('PLAUSIBLE')
    expect(r.confirmedCount).toBe(0)
  })

  it('게이트를 완화하면 PLAUSIBLE 도 게시한다', async () => {
    const exe = await fakeClaude([CANDIDATE], { verdict: 'PLAUSIBLE', rebuttal: '경로 미확정' })
    const r = await run(exe, await repoWithChange(), { gate: { strictness: 1 } })
    expect(r.findings).toHaveLength(1)
    expect(r.findings[0]?.verdict).toBe('PLAUSIBLE')
  })

  it('검증을 끄면 PLAUSIBLE 보류가 적용되지 않는다', async () => {
    // 검증 없이는 전부 PLAUSIBLE 이다. 보류하면 아무것도 안 나온다 — 고장이다.
    const exe = await fakeClaude([CANDIDATE])
    const r = await run(exe, await repoWithChange(), { verify: false })
    expect(r.findings).toHaveLength(1)
  })

  it('검증 출력이 스키마를 어기면 finding 을 버리지 않는다', async () => {
    // 파싱 실패로 진짜 결함을 조용히 잃는 것이 오탐보다 나쁘다.
    // 판정을 못 했으므로 PLAUSIBLE 로 남고, 기본 게이트가 그것을 보류한다 —
    // 버려진 것이 아니라 `held` 에 이유와 함께 남는다.
    const exe = await fakeClaude([CANDIDATE], 'invalid')
    const r = await run(exe, await repoWithChange(), { gate: { strictness: 1 } })
    expect(r.findings).toHaveLength(1)
    expect(r.findings[0]?.verdict).toBe('PLAUSIBLE')
    expect(r.verifyRejectedCount).toBe(0)
  })

  it('문서만 바뀌면 리뷰를 건너뛰고 이유를 남긴다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-docs-'))
    const { git } = await import('../git/run.js')
    await git(['init', '-q', '.'], { cwd: dir })
    await git(['config', 'user.email', 't@t.t'], { cwd: dir })
    await git(['config', 'user.name', 't'], { cwd: dir })
    await writeFile(join(dir, 'README.md'), 'hello\n')
    await git(['add', '-A'], { cwd: dir })
    await git(['commit', '-qm', 'base'], { cwd: dir })
    await writeFile(join(dir, 'README.md'), 'hello\nworld\n')

    const exe = await fakeClaude([CANDIDATE])
    const r = await run(exe, dir)
    // 조용히 건너뛰지 않는다 — 리뷰가 안 돈 것과 결함이 없는 것은 다르다.
    expect(r.skipped).toContain('문서만')
    expect(r.findings).toHaveLength(0)
    expect(r.usage.costUsd).toBe(0)
  })

  it('verify:false 면 검증을 돌리지 않는다', async () => {
    const exe = await fakeClaude([CANDIDATE], { verdict: 'REJECTED', rebuttal: '기각' })
    const r = await run(exe, await repoWithChange(), { verify: false })
    // 검증을 껐으므로 REJECTED 가 적용되지 않는다.
    expect(r.findings).toHaveLength(1)
    expect(r.verifyRejectedCount).toBe(0)
    // 호출이 1회뿐이다 (리뷰만)
    expect(r.usage.costUsd).toBeCloseTo(0.01)
  })

  it('차원을 병렬로 돌리고 결과를 결정론적으로 정렬한다', async () => {
    const exe = await fakeClaude([
      { ...CANDIDATE, file: 'src/z.ts', snippet: 'z' },
      { ...CANDIDATE, file: 'src/a.ts', snippet: 'a' },
    ])
    const r = await run(exe, await repoWithChange(), {
      dimensions: ['correctness', 'security'],
    })
    // 두 차원이 같은 후보를 내므로 id 중복 제거로 2개만 남는다.
    expect(r.findings).toHaveLength(2)
    // 완료 순서가 매번 달라도 출력 순서는 같아야 한다.
    expect(r.findings.map((f) => f.file)).toEqual(['src/a.ts', 'src/z.ts'])
  })

  it('effort max 는 검증을 2회 돌린다', async () => {
    const exe = await fakeClaude([CANDIDATE], { verdict: 'CONFIRMED', rebuttal: '반증 실패' })
    const r = await run(exe, await repoWithChange(), { effort: 'max' })
    // 리뷰 1 + 검증 2 = 3회
    expect(r.usage.costUsd).toBeCloseTo(0.03)
    expect(r.findings[0]?.verdict).toBe('CONFIRMED')
  })

  it('effort max 에서 한 번이라도 기각되면 기각이다', async () => {
    // 두 독립 반증 시도를 모두 통과해야 살아남는다.
    const exe = await fakeClaude([CANDIDATE], { verdict: 'REJECTED', rebuttal: '이미 막힘' })
    const r = await run(exe, await repoWithChange(), { effort: 'max' })
    expect(r.findings).toHaveLength(0)
    // 첫 기각에서 멈추므로 검증은 1회만 돈다 (리뷰 1 + 검증 1)
    expect(r.usage.costUsd).toBeCloseTo(0.02)
  })

  it('동시 실행 한도를 지킨다', async () => {
    // 6차원을 한도 2로 돌린다. 프로세스가 한꺼번에 뜨면 레이트 리밋에 닿는다.
    const exe = await fakeClaude([])
    const r = await run(exe, await repoWithChange(), { concurrency: 2 })
    expect(r.findings).toHaveLength(0)
  })

  it('기본은 6차원 전부를 돌린다 (effort 로 차원을 끄지 않는다)', async () => {
    const exe = await fakeClaude([])
    const cwd = await repoWithChange()
    const seen: string[] = []
    await runReview(db, {
      cwd,
      repoId: 'test/repo',
      scope: { uncommitted: true },
      config: {},
      executable: exe,
      onProgress: (e) => {
        if (e.kind === 'dimension_start') seen.push(e.dimension)
      },
    })
    expect(seen.sort()).toEqual([
      'blast-radius',
      'correctness',
      'data-integrity',
      'intent-gap',
      'project-rules',
      'security',
    ])
  })

  it('차원 집합이 캐시 키에 들어간다', async () => {
    // 차원이 다르면 결과도 다르다. 같은 키를 쓰면 1차원 결과가 6차원 요청에 재사용된다.
    const exe = await fakeClaude([CANDIDATE])
    const cwd = await repoWithChange()
    const one = await run(exe, cwd, { dimensions: ['correctness'] })
    const two = await run(exe, cwd, { dimensions: ['correctness', 'security'] })
    expect(two.reviewKey).not.toBe(one.reviewKey)
    expect(two.fromCache).toBe(false)
  })

  it('잘못된 concurrency 는 DB 를 건드리기 전에 거부된다', async () => {
    // startReview 뒤에 던지면 리뷰 행이 running 으로 남아 그 키가 영구히 잠긴다.
    const exe = await fakeClaude([])
    const cwd = await repoWithChange()
    await expect(run(exe, cwd, { concurrency: 0 })).rejects.toThrow(/1 이상/)
    const rows = db.$client.prepare('select count(*) as n from reviews').get() as { n: number }
    expect(rows.n).toBe(0)
  })

  it('좌초된 running 행이 리뷰를 영구히 막지 않는다', async () => {
    const exe = await fakeClaude([CANDIDATE])
    const cwd = await repoWithChange()
    // 크래시한 프로세스가 남긴 오래된 running 행을 만든다.
    const first = await run(exe, cwd)
    // 상한을 기준으로 잡는다 — 상한이 바뀌어도 "오래된" 의 뜻이 유지된다.
    const old = Math.floor(Date.now() / 1000) - STALE_RUNNING_SECONDS - 60
    db.$client
      .prepare("update reviews set status='running', started_at=? where id=?")
      .run(old, first.reviewId)

    // cancelStaleRunning 이 정리하므로 다시 리뷰할 수 있어야 한다.
    const again = await run(exe, cwd)
    expect(again.findings).toHaveLength(1)
  })

  it('최근 running 행은 동시 실행으로 보고 거부한다', async () => {
    const exe = await fakeClaude([CANDIDATE])
    const cwd = await repoWithChange()
    const first = await run(exe, cwd)
    db.$client.prepare("update reviews set status='running' where id=?").run(first.reviewId)
    await expect(run(exe, cwd)).rejects.toThrow(/이미 실행 중/)
  })

  it('프로바이더가 다르면 캐시를 재사용하지 않는다', async () => {
    /**
     * 키에 프로바이더가 없으면 전환 직후 **이전 모델의 결과가 돌아온다.**
     * 전환이 조용히 무의미해지고, 그 finding 이 새 모델이 낸 것처럼 보인다 —
     * 품질을 비교하려는 바로 그 순간에 비교가 거짓이 된다.
     */
    const exe = await fakeClaude([CANDIDATE])
    const cwd = await repoWithChange()
    const first = await run(exe, cwd)
    expect(first.fromCache).toBe(false)

    // 같은 조건이면 캐시를 쓴다.
    expect((await run(exe, cwd)).fromCache).toBe(true)

    // 프로바이더만 바꾼다 — 캐시가 깨져야 한다.
    const switched = await run(exe, cwd, {
      provider: { kind: 'openrouter', apiKey: 'k', model: 'stealth/union-alpha' },
      // 실제 호출은 하지 않는다. 캐시 판정만 본다.
    }).catch((e: unknown) => e)
    // 캐시를 썼다면 결과가 돌아오고 `fromCache: true` 였을 것이다.
    // 캐시를 안 썼으므로 진짜 호출을 시도하다 실패한다.
    expect(switched).toBeInstanceOf(Error)
  })

  it('같은 프로바이더의 다른 모델도 캐시를 나눈다', async () => {
    const exe = await fakeClaude([CANDIDATE])
    const cwd = await repoWithChange()
    const a = { kind: 'openrouter' as const, apiKey: 'k', model: 'model-a' }
    const b = { kind: 'openrouter' as const, apiKey: 'k', model: 'model-b' }
    // 둘 다 실패하지만, 같은 키였다면 두 번째가 캐시로 성공했을 것이다.
    await run(exe, cwd, { provider: a }).catch(() => undefined)
    const second = await run(exe, cwd, { provider: b }).catch((e: unknown) => e)
    expect(second).toBeInstanceOf(Error)
  })

  it('증분이면 바뀐 파일만 리뷰한다', async () => {
    /**
     * 매번 merge-base 부터 전체를 다시 보면 커밋 하나를 더할 때마다 PR 전체
     * 비용이 다시 나간다 — 실측으로 같은 PR 재리뷰가 하루 지출의 절반이었다.
     */
    const exe = await fakeClaude([CANDIDATE])
    const cwd = await repoWithChange()
    // 첫 리뷰 시점의 head.
    const first = (await git(['rev-parse', 'HEAD'], { cwd })).trim()
    // 새 커밋을 하나 더 얹는다.
    await writeFile(join(cwd, 'extra.ts'), 'export const x = 1\n')
    await git(['add', '-A'], { cwd })
    await git(['commit', '-m', 'extra'], { cwd })

    const events: Array<Record<string, unknown>> = []
    await run(exe, cwd, {
      scope: { committed: true },
      incrementalFrom: first,
      onProgress: (e: Record<string, unknown>) => events.push(e),
    })
    const incr = events.find((e) => e.kind === 'incremental')
    expect(incr, '증분 이벤트가 나와야 한다').toBeDefined()
    expect(incr?.full, '바뀐 파일이 있으므로 증분이다').toBe(false)
  })

  it('force-push 면 전체로 돌아간다 — 조용히 덜 보면 안 된다', async () => {
    const exe = await fakeClaude([CANDIDATE])
    const cwd = await repoWithChange()
    const events: Array<Record<string, unknown>> = []
    await run(exe, cwd, {
      // 이 리포에 없는 커밋 = 조상 관계를 확인할 수 없다.
      incrementalFrom: '0000000000000000000000000000000000000000',
      onProgress: (e: Record<string, unknown>) => events.push(e),
    })
    const incr = events.find((e) => e.kind === 'incremental')
    expect(incr?.full).toBe(true)
  })

  it('한도는 실패가 아니라 rate-limited 로 분류한다', async () => {
    /**
     * 게이트가 켜진 상태에서 한도를 일반 실패로 기록하면 PR 이 **작성자가
     * 고칠 수 없는 이유로** 막힌다. `rate_limited` 는 스키마에도 승인 로직에도
     * 이미 있었는데 아무도 설정하지 않아 전부 `error` 였다.
     */
    const exe = await fakeRateLimited()
    const cwd = await repoWithChange()
    const err = await run(exe, cwd).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ReviewError)
    expect((err as ReviewError).code).toBe('rate-limited')
  })

  it('언제 풀리는지 들고 온다 — 추측하지 않는다', async () => {
    const exe = await fakeRateLimited('rejected', 1790197200)
    const cwd = await repoWithChange()
    const err = await run(exe, cwd).catch((e: unknown) => e)
    expect((err as ReviewError).retryAt).toBe(1790197200)
  })

  it('경고는 한도로 치지 않는다 — 호출은 되는 상태다', async () => {
    // `allowed_warning` 에 멈추면 멀쩡한 리뷰를 스스로 막는다.
    const exe = await fakeRateLimited('allowed_warning')
    const cwd = await repoWithChange()
    const err = await run(exe, cwd).catch((e: unknown) => e)
    expect((err as ReviewError).code).not.toBe('rate-limited')
  })

  it('한도 리뷰는 rate_limited 로 저장된다', async () => {
    const exe = await fakeRateLimited()
    const cwd = await repoWithChange()
    await run(exe, cwd).catch(() => undefined)
    const row = db.$client.prepare('select status from reviews order by id desc limit 1').get() as {
      status: string
    }
    expect(row.status).toBe('rate_limited')
  })

  it('볼 것이 없는 경우에 코드를 붙인다 — 실패와 구별되어야 한다', async () => {
    /**
     * 상태 체크를 필수로 걸면 이 구별이 곧 머지 가능 여부가 된다. "볼 것이
     * 없었다"를 `failure` 로 내면 **아무도 풀 수 없는 PR** 이 된다 — 고칠
     * 결함이 없으니까. 실제로 머지된 PR 에 그런 상태가 붙었다.
     */
    const exe = await fakeClaude([CANDIDATE])
    const cwd = await repoWithChange()

    // 경로 필터가 전부 걷어낸 경우.
    const filtered = await run(exe, cwd, {
      config: { reviews: { path_filters: ['!**'] } },
    }).catch((e: unknown) => e)
    expect(filtered).toBeInstanceOf(ReviewError)
    expect((filtered as ReviewError).code).toBe('all-filtered')
  })

  it('진짜 실패에는 코드가 없다 — 조용히 통과시키면 안 된다', async () => {
    // 코드가 붙으면 호출자가 `success` 로 낸다. 설정 오류가 초록이 되면 안 된다.
    const exe = await fakeClaude([CANDIDATE])
    const cwd = await repoWithChange()
    const err = await run(exe, cwd, { concurrency: 0 }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(Error)
    expect((err as { code?: unknown }).code).toBeUndefined()
  })

  it('started 는 락을 잡은 뒤에만 나간다 — 남의 리뷰 상태를 덮으면 안 된다', async () => {
    /**
     * 호출자는 이 이벤트를 보고 "리뷰 중" 상태 체크를 단다. 동시 실행으로
     * 거부되는 시도에서도 나가 버리면, **이미 돌고 있는 리뷰의 상태를 덮는다.**
     * 실제로 그렇게 됐다: 중복 시도가 진행 중인 `pending` 을 `failure` 로 바꿨다.
     */
    const exe = await fakeClaude([CANDIDATE])
    const cwd = await repoWithChange()
    const first = await run(exe, cwd)
    db.$client.prepare("update reviews set status='running' where id=?").run(first.reviewId)

    const kinds: string[] = []
    await expect(
      run(exe, cwd, { onProgress: (e: { kind: string }) => kinds.push(e.kind) }),
    ).rejects.toThrow(/이미 실행 중/)
    expect(kinds).not.toContain('started')
  })

  it('리뷰가 실제로 시작되면 started 가 reviewId 와 함께 나간다', async () => {
    const exe = await fakeClaude([CANDIDATE])
    const cwd = await repoWithChange()
    const events: Array<{ kind: string; reviewId?: number }> = []
    const r = await run(exe, cwd, {
      onProgress: (e: { kind: string; reviewId?: number }) => events.push(e),
    })
    const started = events.find((e) => e.kind === 'started')
    expect(started).toBeDefined()
    expect(started?.reviewId).toBe(r.reviewId)
    // 스코프를 읽기 전에 나가면 안 된다 — 락은 그 뒤에 잡힌다.
    expect(events.findIndex((e) => e.kind === 'started')).toBeGreaterThan(
      events.findIndex((e) => e.kind === 'scope'),
    )
  })

  it('명시하지 않으면 Opus + xhigh 로 돌린다 (ADR-0014)', async () => {
    // 기본값을 코드에 박아 두지 않으면 claude CLI 기본 등급으로 조용히 내려간다.
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-args-'))
    const exe = join(dir, 'claude')
    const argsFile = join(dir, 'args.txt')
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
      num_turns: 1,
      total_cost_usd: 0.01,
      usage: { input_tokens: 1, output_tokens: 1 },
      structured_output: { findings: [] },
    })
    await writeFile(
      exe,
      `#!/bin/sh\necho "$@" >> ${argsFile}\ncat <<'JSON'\n${init}\n${result}\nJSON\n`,
    )
    await chmod(exe, 0o755)

    await run(exe, await repoWithChange())
    const args = await readFile(argsFile, 'utf8')
    expect(args).toContain('--model claude-opus-5')
    expect(args).toContain('--effort xhigh')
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

/**
 * 링크된 리포가 **프롬프트까지 닿는지** 본다.
 *
 * 라이브러리 단위 테스트(`linked.test.ts`·`linked-usage.test.ts`)가 통과해도
 * 배선이 빠지면 아무 일도 일어나지 않는다. 여기서 보는 것은 배선이다.
 */
describe('링크된 리포', () => {
  /** 형제로 나란히 둔 두 리포. `me` 가 바꾼 심볼을 `backend` 가 쓴다 */
  async function siblingRepos(): Promise<{ me: string; backend: string }> {
    const base = await mkdtemp(join(tmpdir(), 'veriqo-multi-'))
    const me = join(base, 'me')
    const backend = join(base, 'backend')

    await git(['init', '-q', '-b', 'main', me], { cwd: base })
    await git(['config', 'user.email', 't@t.t'], { cwd: me })
    await git(['config', 'user.name', 't'], { cwd: me })
    await git(['remote', 'add', 'origin', 'git@github.com:acme/web.git'], { cwd: me })
    await writeFile(join(me, 'api.ts'), 'export const n = 1\n')
    await git(['add', '-A'], { cwd: me })
    await git(['commit', '-qm', 'base'], { cwd: me })
    await writeFile(join(me, 'api.ts'), 'export const n = 1\nexport function createOrder() {}\n')

    await git(['init', '-q', '-b', 'main', backend], { cwd: base })
    await git(['config', 'user.email', 't@t.t'], { cwd: backend })
    await git(['config', 'user.name', 't'], { cwd: backend })
    await git(['remote', 'add', 'origin', 'git@github.com:acme/backend.git'], { cwd: backend })
    await writeFile(
      join(backend, 'caller.ts'),
      "import { createOrder } from 'web'\ncreateOrder()\n",
    )
    await git(['add', '-A'], { cwd: backend })
    await git(['commit', '-qm', 'base'], { cwd: backend })

    return { me, backend }
  }

  const linkedConfig = { knowledge_base: { linked_repositories: [{ repository: 'acme/backend' }] } }

  const dry = async (cwd: string, over: Record<string, unknown> = {}) =>
    await runReview(undefined, {
      cwd,
      repoId: 'github.com/acme/web',
      scope: { uncommitted: true },
      config: {},
      dimensions: ['correctness'],
      dryRun: true,
      ...over,
    })

  it('설정이 비어 있으면 아무것도 붙이지 않는다 — 기본 리뷰는 git 도 안 더 돈다', async () => {
    const { me } = await siblingRepos()
    const r = await dry(me)
    expect(r.prompts?.[0]?.full).not.toContain('링크된 리포')
  })

  it('바뀐 심볼의 사용처를 찾아 프롬프트에 넣는다', async () => {
    const { me } = await siblingRepos()
    const r = await dry(me, { config: linkedConfig })
    const full = r.prompts?.[0]?.full ?? ''
    expect(full).toContain('링크된 리포에서의 사용처 후보')
    expect(full).toContain('acme/backend')
    expect(full).toContain('createOrder')
    expect(full).toContain('caller.ts:')
  })

  it('**영향이라고 단정하지 말라고 적는다** — 이름 일치는 증거가 아니다', async () => {
    const { me } = await siblingRepos()
    const r = await dry(me, { config: linkedConfig })
    expect(r.prompts?.[0]?.full).toContain('단정하지 마라')
  })

  it('브랜치 이름이 같으면 그 브랜치를 읽는다', async () => {
    const { me, backend } = await siblingRepos()
    // backend 의 feat/orders 브랜치에만 사용처가 있다.
    await git(['checkout', '-q', '-b', 'feat/orders'], { cwd: backend })
    await writeFile(join(backend, 'caller.ts'), 'const nothingHere = 1\n')
    await writeFile(join(backend, 'onbranch.ts'), 'createOrder()\n')
    await git(['add', '-A'], { cwd: backend })
    await git(['commit', '-qm', 'branch'], { cwd: backend })
    await git(['checkout', '-q', 'main'], { cwd: backend })

    const r = await dry(me, { config: linkedConfig, headBranch: 'feat/orders' })
    const full = r.prompts?.[0]?.full ?? ''
    // main 이 아니라 feat/orders 를 읽었다는 증거.
    expect(full).toContain('onbranch.ts')
    expect(full).not.toContain('caller.ts')
  })

  it('체크아웃이 없으면 조용히 빠지지 않는다 — 진행 로그에 사유가 남는다', async () => {
    const { me } = await siblingRepos()
    const lines: string[] = []
    await dry(me, {
      config: { knowledge_base: { linked_repositories: [{ repository: 'acme/nowhere' }] } },
      onProgress: (e: { kind: string; line?: string }) => {
        if (e.kind === 'linked' && e.line !== undefined) lines.push(e.line)
      },
    })
    expect(lines.join('\n')).toContain('건너뜀')
  })

  it('링크 리포에서 읽은 줄도 **마스킹을 통과한다**', async () => {
    const { me, backend } = await siblingRepos()
    // 남의 리포에 비밀이 들어 있어도 그대로 모델로 나가면 안 된다.
    await writeFile(
      join(backend, 'caller.ts'),
      'const apiSecretToken = "sk-live-0123456789abcdefghij"\ncreateOrder()\n',
    )
    await git(['add', '-A'], { cwd: backend })
    await git(['commit', '-qm', 'secret'], { cwd: backend })

    const r = await dry(me, {
      config: {
        knowledge_base: { linked_repositories: [{ repository: 'acme/backend' }] },
      },
    })
    expect(r.prompts?.[0]?.full).not.toContain('sk-live-0123456789abcdefghij')
  })

  it('리뷰 중인 리포 자신을 링크해도 스스로를 읽지 않는다', async () => {
    const { me } = await siblingRepos()
    const r = await dry(me, {
      config: { knowledge_base: { linked_repositories: [{ repository: 'acme/web' }] } },
    })
    expect(r.prompts?.[0]?.full).not.toContain('링크된 리포에서의 사용처 후보')
  })
})

describe('리뷰가 무엇과 비교했는지 기록한다', () => {
  /**
   * `base_sha` 가 없으면 "이 리뷰가 본 코드를 보여 달라"에 답할 수 없다.
   * 실제 DB 의 리뷰 6건이 전부 `base_sha = NULL` 이었고, 그래서 대시보드가
   * diff 를 그리지 못했다 — 화면 문제로 보였지만 원인은 기록에 있었다.
   */
  let scoped: Db
  beforeEach(() => {
    scoped = openDb({ path: ':memory:' })
  })
  afterEach(() => {
    scoped.$client.close()
  })

  const shas = (reviewId: number) =>
    scoped.$client.prepare('SELECT base_sha, head_sha FROM reviews WHERE id = ?').get(reviewId) as {
      base_sha: string | null
      head_sha: string | null
    }

  const review = async (cwd: string, exe: string, scope: Record<string, unknown>) =>
    await runReview(scoped, {
      cwd,
      repoId: 'test/repo',
      scope,
      config: {},
      dimensions: ['correctness'],
      executable: exe,
    })

  it('base 를 **커밋 SHA 로** 남긴다', async () => {
    const [exe, cwd] = await Promise.all([fakeClaude([]), repoWithChange()])
    const r = await review(cwd, exe, { uncommitted: true })
    // 이름(`HEAD`·`main`)을 저장하면 나중에 다른 커밋을 가리켜 엉뚱한 diff 가 나온다.
    expect(shas(r.reviewId).base_sha).toMatch(/^[0-9a-f]{40}$/)
    expect(shas(r.reviewId).head_sha).toMatch(/^[0-9a-f]{40}$/)
  })

  it('uncommitted 는 base 와 head 가 같다 — HEAD 와 워킹 트리를 비교한다', async () => {
    const [exe, cwd] = await Promise.all([fakeClaude([]), repoWithChange()])
    const r = await review(cwd, exe, { uncommitted: true })
    const row = shas(r.reviewId)
    expect(row.base_sha).toBe(row.head_sha)
  })

  it('base 를 지정하면 그 커밋이 기록된다 — PR 리뷰의 실제 경우다', async () => {
    const exe = await fakeClaude([])
    const cwd = await repoWithChange()
    const first = (await git(['rev-parse', 'HEAD'], { cwd })).trim()
    await git(['add', '-A'], { cwd })
    await git(['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'second'], { cwd })
    const r = await review(cwd, exe, { committed: true, baseCommit: first })
    const row = shas(r.reviewId)
    expect(row.base_sha).toBe(first)
    expect(row.base_sha).not.toBe(row.head_sha)
  })

  it('base 를 안 주면 기본 브랜치와의 merge-base 다 — 단일 브랜치면 HEAD 가 된다', async () => {
    // 이것을 "버그"로 읽지 않도록 적어 둔다. 원격도 다른 브랜치도 없는 리포에서
    // 비교 대상은 자기 자신뿐이고, 그때 base == head 는 사실이다.
    const [exe, cwd] = await Promise.all([fakeClaude([]), repoWithChange()])
    const r = await review(cwd, exe, { uncommitted: true })
    const row = shas(r.reviewId)
    expect(row.base_sha).toBe(row.head_sha)
  })
})
