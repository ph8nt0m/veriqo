import { chmod, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BUILD_CHECK_TOOL_POLICY, REVIEW_DISALLOWED, REVIEW_TOOL_POLICY } from '@veriqo/core'
import { describe, expect, it } from 'vitest'
import { parseBatchVerdicts } from './agent.js'
import { parseVerdict, runPreMergeChecks } from './run.js'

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
