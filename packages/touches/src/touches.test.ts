import type { Finding } from '@veriqo/core'
import { describe, expect, it } from 'vitest'
import {
  buildNote,
  collectInstructions,
  conflictStop,
  decideDelivery,
  noopReport,
  resolveScope,
} from './pipeline.js'
import {
  assertWritePolicySane,
  canOpenWriteSession,
  MAX_DIRECT_COMMITS,
  WRITE_SESSION_POLICY,
  WRITE_TOOLS,
} from './policy.js'

const f = (over: Partial<Finding> = {}): Finding =>
  ({
    id: 'f1',
    file: 'src/a.ts',
    lineStart: 1,
    lineEnd: 1,
    type: 'Potential issue',
    severity: 'major',
    category: 'functional correctness',
    effort: { effort: 'low', reward: 'high' },
    confidence: 0.9,
    verdict: 'CONFIRMED',
    shortSummary: 's',
    summary: 's',
    failureScenario: 'fs',
    agentPrompt: 'null 을 확인하라',
    provenance: { dimension: 'correctness' },
    ...over,
  }) as Finding

describe('쓰기 세션 정책', () => {
  it('수정·실행을 열되 리뷰의 나머지 금지는 유지한다', () => {
    for (const t of ['Write', 'Edit', 'Bash']) expect(WRITE_TOOLS, t).toContain(t)
    for (const t of ['WebFetch', 'WebSearch', 'mcp__*', 'Task', 'Workflow', 'Skill']) {
      expect(WRITE_SESSION_POLICY.disallowedTools, t).toContain(t)
    }
  })

  it('연 툴은 금지 목록에 없다', () => {
    for (const t of WRITE_TOOLS) {
      expect(WRITE_SESSION_POLICY.disallowedTools, t).not.toContain(t)
    }
  })

  it('영속 스케줄을 막는다 — 세션이 끝난 뒤에도 남는다', () => {
    for (const t of ['CronCreate', 'ScheduleWakeup', 'Monitor']) {
      expect(WRITE_SESSION_POLICY.disallowedTools, t).toContain(t)
    }
  })

  it('리포의 훅·플러그인을 실행하지 않는다', () => {
    expect(WRITE_SESSION_POLICY.safeMode).toBe(true)
    expect(WRITE_SESSION_POLICY.restricted).toBe(true)
    expect(WRITE_SESSION_POLICY.strictMcpConfig).toBe(true)
  })

  it('bypassPermissions 를 쓰지 않는다', () => {
    expect(WRITE_SESSION_POLICY.permissionMode).toBe('dontAsk')
    expect(() => assertWritePolicySane()).not.toThrow()
  })
})

describe('쓰기 관문', () => {
  const base = { explicitTrigger: true, trusted: true, actionEnabled: true }

  it('넷을 다 통과하면 연다', () => {
    expect(canOpenWriteSession(base).allow).toBe(true)
  })

  it('명시적 요청이 없으면 막는다 — 자동 리뷰는 코드를 고치지 않는다', () => {
    const d = canOpenWriteSession({ ...base, explicitTrigger: false })
    expect(d.allow).toBe(false)
    expect(d.allow === false && d.reason).toContain('자동 리뷰')
  })

  it('명시적 요청이 나머지를 이기지 못한다', () => {
    // 트리거가 있어도 신뢰하지 않으면 안 된다.
    expect(canOpenWriteSession({ ...base, trusted: false }).allow).toBe(false)
  })

  it('신뢰하지 않으면 해결 방법을 알린다', () => {
    const d = canOpenWriteSession({ ...base, trusted: false })
    expect(d.allow === false && d.reason).toContain('veriqo trust')
  })

  it('꺼진 액션을 막는다', () => {
    expect(canOpenWriteSession({ ...base, actionEnabled: false }).allow).toBe(false)
  })

  it('커밋 상한으로 무한 반복을 막는다', () => {
    expect(canOpenWriteSession({ ...base, commitsThisBranch: MAX_DIRECT_COMMITS }).allow).toBe(
      false,
    )
    expect(canOpenWriteSession({ ...base, commitsThisBranch: MAX_DIRECT_COMMITS - 1 }).allow).toBe(
      true,
    )
  })
})

describe('1단계 — 스코프', () => {
  it('PR 대화면 전체 미해결이다', () => {
    const s = resolveScope({ site: 'pr_comment', unresolved: [f(), f({ id: 'f2' })] })
    expect(s.kind).toBe('all')
    expect(s.kind === 'all' && s.findings).toHaveLength(2)
  })

  it('스레드 답글이면 그 하나만이다', () => {
    // 전체를 고치면 하나만 고치라는 의도를 무시하는 것이다.
    const s = resolveScope({
      site: 'review_thread_reply',
      threadFindingId: 'f2',
      unresolved: [f(), f({ id: 'f2' })],
    })
    expect(s.kind).toBe('single')
    expect(s.kind === 'single' && s.findings.map((x) => x.id)).toEqual(['f2'])
  })

  it('미해결이 없으면 비었다고 말한다', () => {
    const s = resolveScope({ site: 'pr_comment', unresolved: [] })
    expect(s.kind).toBe('empty')
    expect(s.kind === 'empty' && s.reason).toContain('없다')
  })

  it('이미 해결된 스레드를 구분한다', () => {
    const s = resolveScope({
      site: 'review_thread_reply',
      threadFindingId: 'gone',
      unresolved: [f()],
    })
    expect(s.kind === 'empty' && s.reason).toContain('이미 해결')
  })

  it('스레드 연결을 못 찾으면 그렇게 말한다', () => {
    const s = resolveScope({ site: 'review_thread_reply', unresolved: [f()] })
    expect(s.kind === 'empty' && s.reason).toContain('찾지 못했다')
  })
})

describe('2단계 — 충돌 선검사', () => {
  it('깨끗하면 멈추지 않는다', () => {
    expect(conflictStop({ clean: true })).toBeUndefined()
  })

  it('충돌이 있으면 변경 없이 멈추고 다음 행동을 알린다', () => {
    const msg = conflictStop({ clean: false, files: ['a.ts', 'b.ts'] })
    expect(msg).toContain('수정하지 않았다')
    expect(msg).toContain('resolve merge conflict')
  })

  it('파일이 많으면 줄여 쓴다', () => {
    const msg = conflictStop({ clean: false, files: Array.from({ length: 9 }, (_, i) => `f${i}`) })
    expect(msg).toContain('외 4개')
  })
})

describe('3단계 — 지시문', () => {
  it('지시문이 있는 것만 모은다', () => {
    const r = collectInstructions([f(), f({ id: 'f2', agentPrompt: '  ' })])
    expect(r.instructions.map((i) => i.findingId)).toEqual(['f1'])
    expect(r.skipped[0]?.reason).toContain('비어 있다')
  })

  it('지시문이 없으면 no-op 을 보고한다 — 조용히 끝내지 않는다', () => {
    const r = collectInstructions([f({ agentPrompt: '' })])
    expect(noopReport(r.skipped)).toContain('유효한 지시문이 없다')
  })

  it('전부 유효하면 보고할 것이 없다', () => {
    expect(noopReport(collectInstructions([f()]).skipped)).toBeUndefined()
  })
})

describe('5단계 — 빌드 검증', () => {
  it('성공이면 덧붙이지 않는다', () => {
    expect(buildNote({ ok: true, ran: true })).toBeUndefined()
  })

  it('실패해도 변경을 전달하되 그 사실을 쓴다', () => {
    // 버리면 이어서 고칠 수 없고, 숨기면 초록으로 착각한다.
    const n = buildNote({ ok: false, ran: true, command: 'pnpm build', output: 'TS2304' })
    expect(n).toContain('pnpm build')
    expect(n).toContain('변경은 그대로 전달했다')
    expect(n).toContain('TS2304')
  })

  it('안 돌렸으면 안 돌렸다고 쓴다 — 통과로 읽히면 안 된다', () => {
    expect(buildNote(undefined)).toContain('돌리지 않았다')
  })

  it('명령을 못 찾은 것을 실패로 말하지 않는다 — 되돌리려 들게 만든다', () => {
    // 우리 도구가 우리 코드에서 잡아낸 것이다. `ok: false` 하나로는
    // "빌드가 깨졌다"와 "확인하지 못했다"가 구분되지 않았다.
    const n = buildNote({ ok: false, ran: false, output: '검증 명령을 찾지 못했다' })
    expect(n).toContain('확인되지 않았다는 뜻')
    expect(n).not.toContain('실패했다')
  })

  it('긴 출력을 자른다', () => {
    const n = buildNote({ ok: false, ran: true, output: 'x'.repeat(5000) })
    expect(n?.length).toBeLessThan(2500)
  })
})

describe('6단계 — 전달', () => {
  it('요청한 방식을 쓴다', () => {
    expect(
      decideDelivery({
        requested: 'stacked_pr',
        actionDefault: 'commit',
        commitsThisBranch: 0,
        maxCommits: 3,
      }).mode,
    ).toBe('stacked_pr')
  })

  it('없으면 액션 기본값을 쓴다', () => {
    expect(
      decideDelivery({ actionDefault: 'stacked_pr', commitsThisBranch: 0, maxCommits: 3 }).mode,
    ).toBe('stacked_pr')
  })

  it('커밋 상한에 닿으면 거부하지 않고 스택 PR 로 돌린다', () => {
    // 수정은 이미 끝났다. 버리는 것보다 별도 PR 로 내보내는 편이 낫다.
    const d = decideDelivery({
      requested: 'commit',
      actionDefault: 'commit',
      commitsThisBranch: 3,
      maxCommits: 3,
    })
    expect(d.mode).toBe('stacked_pr')
    expect(d.reason).toContain('무한 반복')
  })

  it('상한 아래면 커밋한다', () => {
    expect(
      decideDelivery({
        requested: 'commit',
        actionDefault: 'commit',
        commitsThisBranch: 2,
        maxCommits: 3,
      }).mode,
    ).toBe('commit')
  })
})
