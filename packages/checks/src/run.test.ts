import { BUILD_CHECK_TOOL_POLICY, REVIEW_DISALLOWED, REVIEW_TOOL_POLICY } from '@veriqo/core'
import { describe, expect, it } from 'vitest'
import { parseVerdict } from './run.js'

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
