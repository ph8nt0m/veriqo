import { chmod, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BUILD_CHECK_TOOL_POLICY, REVIEW_DISALLOWED, REVIEW_TOOL_POLICY } from '@veriqo/core'
import { describe, expect, it } from 'vitest'
import { parseBatchVerdicts } from './agent.js'
import { foldedChecks, parseVerdict, readFoldedChecks, runPreMergeChecks } from './run.js'
import type { CheckResult } from './types.js'

/**
 * `runPreMergeChecks` 자체는 `claude` 를 띄우므로 여기서 돌리지 않는다.
 * 검사할 것은 **모델 출력을 믿지 않는 경계**다.
 */
describe('판정 파싱', () => {
  it('세 값만 받는다', () => {
    for (const status of ['passed', 'violated', 'inconclusive']) {
      expect(parseVerdict({ status, explanation: 'e' })?.status).toBe(status)
    }
  })

  it('모르는 status 를 버린다 — 표에 undefined 가 뜨면 안 된다', () => {
    expect(parseVerdict({ status: 'ok', explanation: 'e' })).toBeUndefined()
    expect(parseVerdict({ explanation: 'e' })).toBeUndefined()
  })

  it('설명이 없거나 비면 버린다 — 근거 없는 판정이다', () => {
    expect(parseVerdict({ status: 'passed' })).toBeUndefined()
    expect(parseVerdict({ status: 'passed', explanation: '   ' })).toBeUndefined()
    expect(parseVerdict({ status: 'passed', explanation: 12 })).toBeUndefined()
  })

  it('객체가 아니면 버린다', () => {
    expect(parseVerdict(null)).toBeUndefined()
    expect(parseVerdict('passed')).toBeUndefined()
    expect(parseVerdict(undefined)).toBeUndefined()
  })

  it('resolution 이 비면 키를 만들지 않는다', () => {
    expect(parseVerdict({ status: 'passed', explanation: 'e', resolution: '' })).not.toHaveProperty(
      'resolution',
    )
    expect(
      parseVerdict({ status: 'violated', explanation: 'e', resolution: 'x' })?.resolution,
    ).toBe('x')
  })

  it('resolution 이 문자열이 아니면 무시한다', () => {
    expect(parseVerdict({ status: 'passed', explanation: 'e', resolution: 1 })).not.toHaveProperty(
      'resolution',
    )
  })
})

describe('allow_build 툴 정책', () => {
  it('기본 정책에는 Bash 가 없다', () => {
    expect(REVIEW_TOOL_POLICY.tools).not.toContain('Bash')
    expect(REVIEW_TOOL_POLICY.disallowedTools).toContain('Bash')
  })

  it('빌드 정책은 Bash 하나만 더한다', () => {
    // 빌드·테스트를 돌리는 것과 리포를 고치는 것은 다른 권한이다.
    expect(BUILD_CHECK_TOOL_POLICY.tools).toContain('Bash')
    for (const writeTool of ['Write', 'Edit', 'NotebookEdit']) {
      expect(BUILD_CHECK_TOOL_POLICY.tools, writeTool).not.toContain(writeTool)
      expect(BUILD_CHECK_TOOL_POLICY.disallowedTools, writeTool).toContain(writeTool)
    }
  })

  it('Bash 만 deny 에서 빠진다', () => {
    const removed = REVIEW_DISALLOWED.filter(
      (t) => !BUILD_CHECK_TOOL_POLICY.disallowedTools.includes(t),
    )
    expect(removed).toEqual(['Bash'])
  })

  it('나머지 방어가 그대로다', () => {
    // safeMode·restricted·strictMcpConfig·dontAsk 는 어느 경로에서도 유지된다.
    expect(BUILD_CHECK_TOOL_POLICY.safeMode).toBe(true)
    expect(BUILD_CHECK_TOOL_POLICY.restricted).toBe(true)
    expect(BUILD_CHECK_TOOL_POLICY.strictMcpConfig).toBe(true)
    expect(BUILD_CHECK_TOOL_POLICY.permissionMode).toBe('dontAsk')
  })

  it('네트워크·간접 실행은 빌드 정책에서도 막힌다', () => {
    for (const t of ['WebFetch', 'WebSearch', 'Task', 'Workflow', 'Skill', 'mcp__*']) {
      expect(BUILD_CHECK_TOOL_POLICY.disallowedTools, t).toContain(t)
    }
  })

  it('어느 정책도 bypassPermissions 를 쓰지 않는다', () => {
    const modes = [REVIEW_TOOL_POLICY.permissionMode, BUILD_CHECK_TOOL_POLICY.permissionMode]
    for (const m of modes) expect(m).not.toBe('bypassPermissions')
  })
})

describe('읽기 전용 체크는 한 세션에서 판정한다', () => {
  /**
   * 체크마다 세션을 띄우면 제목·설명·이슈에 세션이 셋 뜬다. 셋 다 코드를
   * 탐색할 필요가 없는데, Devin 경로에서는 각각 에이전트 세션이라 PR 마다
   * 몇 분씩 먹었다.
   */
  const fakeModel = async (structured: unknown): Promise<{ exe: string; calls: string }> => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-fake-checks-'))
    const exe = join(dir, 'claude')
    const calls = join(dir, 'calls')
    const result = JSON.stringify({
      type: 'result',
      subtype: 'success',
      is_error: false,
      num_turns: 1,
      usage: { input_tokens: 1, output_tokens: 1 },
      structured_output: structured,
    })
    await writeFile(exe, ['#!/bin/sh', `echo x >> '${calls}'`, `echo '${result}'`, ''].join('\n'))
    await chmod(exe, 0o755)
    return { exe, calls }
  }
  // 링크된 이슈가 있어야 `issue_assessment` 를 모델에게 묻는다 (없으면 건너뛴다).
  const pr = {
    title: 'feat: x',
    description: '설명',
    linkedIssues: [{ ref: '#12', title: '이슈', body: '이슈 본문' }],
    files: [],
  }
  const config = {
    docstrings: { mode: 'off' as const },
    title: { mode: 'warning' as const },
    description: { mode: 'warning' as const },
    issue_assessment: { mode: 'warning' as const },
  }

  it('세 체크가 세션 하나로 돈다', async () => {
    const { exe, calls } = await fakeModel({
      results: [
        { name: 'title', status: 'passed', explanation: '제목이 변경을 반영한다' },
        { name: 'description', status: 'violated', explanation: '템플릿 섹션이 비었다' },
        { name: 'issue_assessment', status: 'passed', explanation: '이슈 범위와 맞다' },
      ],
    })
    const r = await runPreMergeChecks({ cwd: tmpdir(), config, pr, executable: exe })
    expect((await readFile(calls, 'utf8')).trim().split('\n')).toHaveLength(1)
    // 설정 순서를 지킨다.
    expect(r.results.map((x) => x.name)).toEqual(['title', 'description', 'issue_assessment'])
    expect(r.results.map((x) => x.explanation)).toEqual([
      '제목이 변경을 반영한다',
      '템플릿 섹션이 비었다',
      '이슈 범위와 맞다',
    ])
  })

  it('제목·설명 판정은 diff 가 바뀌어도 다시 묻지 않는다', async () => {
    /**
     * 예전에는 체크 묶음 전체를 diff 까지 포함한 한 키로 캐시했다. 그래서 푸시가 한 번
     * 오면 세 판정이 전부 무효가 됐다 — 제목 판정은 diff 와 무관한데도. 실측으로 PR
     * 27개 중 12개가 같은 체크를 2~3번 돌렸다.
     */
    const store = new Map<string, CheckResult>()
    const cache = {
      load: (k: string) => store.get(k),
      save: (k: string, r: CheckResult) => void store.set(k, r),
    }
    const first = await fakeModel({
      results: [
        { name: 'title', status: 'passed', explanation: 'ok' },
        { name: 'description', status: 'passed', explanation: 'ok' },
        { name: 'issue_assessment', status: 'passed', explanation: 'ok' },
      ],
    })
    await runPreMergeChecks({ cwd: tmpdir(), config, pr, executable: first.exe, cache })
    expect(store.size, '판정 세 개가 남는다').toBe(3)

    // 코드만 바뀌었다 — 제목·설명은 그대로다.
    // 남은 기준이 하나면 묶음이 아니라 단일 판정으로 돈다.
    const second = await fakeModel({ status: 'violated', explanation: '범위를 넘었다' })
    const lines: string[] = []
    const r2 = await runPreMergeChecks({
      cwd: tmpdir(),
      config,
      // 코드가 바뀌었다 (diff 지문이 달라진다).
      pr: {
        ...pr,
        files: [{ path: 'src/a.ts', kind: 'modified' as const, binary: false, hunks: [] }],
      },
      executable: second.exe,
      cache,
      onProgress: (l) => lines.push(l),
    })
    const byName = Object.fromEntries(r2.results.map((x) => [x.name, x.status]))
    expect(byName.title, '제목 판정은 캐시에서 온다').toBe('passed')
    // 위반은 설정 모드(`warning`)로 내려온다 — 다시 물어 새 판정을 받았다는 뜻이다.
    expect(byName.issue_assessment, '이슈 판정은 diff 를 보므로 다시 묻는다').toBe('warning')
    expect(lines.some((l) => l.startsWith('title 체크: 같은 입력의 판정을 다시 쓴다'))).toBe(true)
    // 가짜 모델을 두 번 띄운다 — 부하에서 기본 5초를 넘긴다.
  }, 30_000)

  it('판정하지 못한 것은 캐시에 남기지 않는다 — 일시적 실패를 굳히면 안 된다', async () => {
    const store = new Map<string, CheckResult>()
    const { exe } = await fakeModel({
      results: [{ name: 'title', status: 'passed', explanation: 'ok' }],
    })
    await runPreMergeChecks({
      cwd: tmpdir(),
      config,
      pr,
      executable: exe,
      cache: { load: (k) => store.get(k), save: (k, r) => void store.set(k, r) },
    })
    // description·issue_assessment 는 답이 없어 inconclusive 다.
    expect(store.size).toBe(1)
  })

  /**
   * 실측 (2026-09-21): GitHub 이슈 링크가 없는 PR 에 "링크된 이슈를 해결하나"를 물어
   * 37건 중 8건이 근거 없는 `inconclusive` 로 돌아왔다. 요청 수가 곧 계정 한도다.
   */
  it('링크된 이슈가 없으면 모델에게 묻지 않고 그 이유를 남긴다', async () => {
    const { exe, calls } = await fakeModel({
      results: [
        { name: 'title', status: 'passed', explanation: 'ok' },
        { name: 'description', status: 'passed', explanation: 'ok' },
      ],
    })
    const lines: string[] = []
    const r = await runPreMergeChecks({
      cwd: tmpdir(),
      config,
      pr: { ...pr, linkedIssues: [] },
      executable: exe,
      onProgress: (l) => lines.push(l),
    })
    // 세션은 한 번 뜨고, 그 안에 이슈 기준은 실리지 않는다.
    const prompt = await readFile(calls, 'utf8')
    expect(prompt.trim().split('\n')).toHaveLength(1)
    const byName = Object.fromEntries(r.results.map((x) => [x.name, x]))
    expect(byName.issue_assessment?.status).toBe('inconclusive')
    expect(byName.issue_assessment?.explanation).toContain('링크된 이슈가 없다')
    // 표의 자리는 지킨다 — 설정 순서 그대로다.
    expect(r.results.map((x) => x.name)).toEqual(['title', 'description', 'issue_assessment'])
    expect(lines).toContain('issue_assessment 체크: 건너뜀 — 링크된 이슈가 없다')
  })

  it('답이 빠진 기준은 통과가 아니라 inconclusive 다', async () => {
    const { exe } = await fakeModel({
      results: [{ name: 'title', status: 'passed', explanation: 'ok' }],
    })
    const lines: string[] = []
    const r = await runPreMergeChecks({
      cwd: tmpdir(),
      config,
      pr,
      executable: exe,
      onProgress: (l) => lines.push(l),
    })
    const byName = Object.fromEntries(r.results.map((x) => [x.name, x.status]))
    expect(byName.description).toBe('inconclusive')
    expect(byName.issue_assessment).toBe('inconclusive')
    // **왜 판정하지 못했는지 로그에 남는다** — PR 코멘트에만 있으면 운영 중에 못 찾는다.
    expect(lines).toContain('description 체크: 판정 못 함 — 묶음 판정에 이 기준의 답이 없었다')
  })
})

describe('묶음 판정 읽기', () => {
  const names = ['title', 'description']
  it('모르는 이름과 중복을 버린다 — 먼저 온 것', () => {
    const m = parseBatchVerdicts(
      {
        results: [
          { name: 'title', status: 'passed', explanation: 'a' },
          { name: 'title', status: 'violated', explanation: 'b' },
          { name: 'hacked', status: 'passed', explanation: 'c' },
        ],
      },
      names,
      parseVerdict,
    )
    expect([...m.keys()]).toEqual(['title'])
    expect(m.get('title')?.explanation).toBe('a')
  })

  it('형식이 깨진 항목은 버린다 — 빈 판정을 만들지 않는다', () => {
    const m = parseBatchVerdicts(
      { results: [{ name: 'title', status: 'ok' }, null, 'x'] },
      names,
      parseVerdict,
    )
    expect(m.size).toBe(0)
  })
})

/**
 * 자리가 밀릴 때는 체크를 리뷰 세션에 함께 싣는다.
 *
 * 실측 (2026-09-21): 계정 요청의 37% 가 체크 세션이었다. 요청 수가 곧 무료 모델의
 * 한도이므로, 보조 세션을 없애면 같은 한도에서 리뷰를 더 돌린다.
 */
describe('리뷰 세션에 함께 싣는 체크', () => {
  const pr = {
    title: 'feat: x',
    description: '설명',
    linkedIssues: [{ ref: '#12', title: '이슈', body: '본문' }],
    files: [],
  }
  const config = {
    docstrings: { mode: 'off' as const },
    title: { mode: 'warning' as const },
    description: { mode: 'warning' as const },
    issue_assessment: { mode: 'warning' as const },
  }

  it('기준과 스키마를 주고, diff 는 다시 싣지 않는다', () => {
    const f = foldedChecks({ config, pr })
    expect(f).toBeDefined()
    if (f === undefined) return
    expect(f.key).toBe('checks')
    expect(f.instructions).toContain('`checks` 키')
    // 같은 세션의 리뷰 프롬프트에 이미 diff 가 있다.
    expect(f.instructions).toContain('이 세션에서 이미 본 변경')
    expect(JSON.stringify(f.schema)).toContain('issue_assessment')
  })

  it('세션이 낸 판정을 읽고, 빠진 기준은 inconclusive 다', () => {
    const f = foldedChecks({ config, pr })
    if (f === undefined) throw new Error('없다')
    const lines: string[] = []
    const results = readFoldedChecks(
      { results: [{ name: 'title', status: 'passed', explanation: 'ok' }] },
      f.plan,
      { config, pr },
      (l) => lines.push(l),
    )
    const byName = Object.fromEntries(results.map((r) => [r.name, r.status]))
    expect(byName.title).toBe('passed')
    expect(byName.description).toBe('inconclusive')
    expect(lines).toContain('description 체크: 판정 못 함 — 리뷰 세션의 답에 이 기준이 없었다')
  })

  it('캐시에 있는 기준은 싣지 않고, 새 판정은 캐시에 남긴다', () => {
    const store = new Map<string, CheckResult>()
    const cache = {
      load: (k: string) => store.get(k),
      save: (k: string, r: CheckResult) => void store.set(k, r),
    }
    const first = foldedChecks({ config, pr, cache })
    if (first === undefined) throw new Error('없다')
    readFoldedChecks(
      {
        results: [
          { name: 'title', status: 'passed', explanation: 'ok' },
          { name: 'description', status: 'passed', explanation: 'ok' },
          { name: 'issue_assessment', status: 'passed', explanation: 'ok' },
        ],
      },
      first.plan,
      { config, pr, cache },
    )
    expect(store.size).toBe(3)

    // 같은 입력이면 실을 것이 없다 — 세션도 뜨지 않는다.
    expect(foldedChecks({ config, pr, cache })).toBeUndefined()
  })

  it('물을 것이 없으면 아무것도 싣지 않는다 — 모델 체크가 전부 꺼졌을 때', () => {
    // 설정을 비우면 기본값(`warning`)으로 켜진다. 끄는 것은 명시해야 한다.
    const off = {
      docstrings: { mode: 'warning' as const },
      title: { mode: 'off' as const },
      description: { mode: 'off' as const },
      issue_assessment: { mode: 'off' as const },
    }
    expect(foldedChecks({ config: off, pr })).toBeUndefined()
  })
})
