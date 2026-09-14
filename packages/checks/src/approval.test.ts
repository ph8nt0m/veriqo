import { describe, expect, it } from 'vitest'
import {
  type ApprovalInput,
  confirmHead,
  evaluateApproval,
  HOLD_LABEL,
  HOLD_NEXT_STEP,
  holdMessage,
} from './approval.js'
import type { CheckResult } from './types.js'

const check = (over: Partial<CheckResult> = {}): CheckResult => ({
  name: 'title',
  objective: 'o',
  status: 'passed',
  explanation: 'e',
  ...over,
})

const input = (over: Partial<ApprovalInput> = {}): ApprovalInput => ({
  headSha: 'head-1',
  reviewedShas: ['head-1'],
  lastRunStatus: 'success',
  unresolvedThreads: 0,
  checks: [],
  ...over,
})

describe('승인 요건', () => {
  it('전부 충족하면 승인한다', () => {
    const d = evaluateApproval(input())
    expect(d.approve).toBe(true)
  })

  it('리뷰가 없으면 보류한다', () => {
    const d = evaluateApproval(input({ lastRunStatus: 'none' }))
    expect(d.approve).toBe(false)
    expect(d.approve === false && d.hold).toBe('no_review')
  })

  it('진행 중이면 보류한다', () => {
    expect(evaluateApproval(input({ lastRunStatus: 'running' })).approve).toBe(false)
  })

  it('실패·취소를 같은 이유로 본다', () => {
    for (const s of ['error', 'cancelled'] as const) {
      const d = evaluateApproval(input({ lastRunStatus: s }))
      expect(d.approve === false && d.hold, s).toBe('review_failed')
    }
  })

  it('한도 런은 따로 구분한다 — 조치가 다르다', () => {
    // 기다리면 되는 것과 고쳐야 하는 것은 다른 안내를 받아야 한다.
    const d = evaluateApproval(input({ lastRunStatus: 'rate_limited' }))
    expect(d.approve === false && d.hold).toBe('rate_limited')
    expect(HOLD_NEXT_STEP.rate_limited).toContain('한도가 풀린 뒤')
  })

  it('현재 HEAD 가 리뷰되지 않았으면 보류한다', () => {
    const d = evaluateApproval(input({ headSha: 'head-2', reviewedShas: ['head-1'] }))
    expect(d.approve === false && d.hold).toBe('head_not_reviewed')
  })

  it('미해결 스레드가 있으면 보류한다', () => {
    const d = evaluateApproval(input({ unresolvedThreads: 2 }))
    expect(d.approve === false && d.hold).toBe('unresolved_threads')
  })

  it('실패한 체크가 있으면 보류한다', () => {
    const d = evaluateApproval(input({ checks: [check({ status: 'error' })] }))
    expect(d.approve === false && d.hold).toBe('failed_checks')
  })

  it('warning 체크는 막지 않는다', () => {
    expect(evaluateApproval(input({ checks: [check({ status: 'warning' })] })).approve).toBe(true)
  })

  it('inconclusive 체크는 막지 않는다', () => {
    expect(evaluateApproval(input({ checks: [check({ status: 'inconclusive' })] })).approve).toBe(
      true,
    )
  })

  it('무시된 실패 체크는 막지 않는다', () => {
    expect(
      evaluateApproval(input({ checks: [check({ status: 'error', ignored: true })] })).approve,
    ).toBe(true)
  })

  it('근본적인 이유를 먼저 본다', () => {
    // 리뷰가 없으면 스레드나 체크를 볼 이유가 없다.
    const d = evaluateApproval(
      input({ lastRunStatus: 'none', unresolvedThreads: 3, checks: [check({ status: 'error' })] }),
    )
    expect(d.approve === false && d.hold).toBe('no_review')
  })
})

describe('경로 필터 특수 케이스', () => {
  it('모든 파일이 제외되면 리뷰 내용 요건을 면제한다', () => {
    // 리뷰할 것이 없는 PR 을 영원히 보류하면 워크플로가 막힌다.
    const d = evaluateApproval(
      input({ headSha: 'head-2', reviewedShas: [], allFilesExcluded: true }),
    )
    expect(d.approve).toBe(true)
  })

  it('면제해도 나머지 요건은 평가한다', () => {
    const d = evaluateApproval(input({ allFilesExcluded: true, unresolvedThreads: 1 }))
    expect(d.approve).toBe(false)
    expect(d.approve === false && d.hold).toBe('unresolved_threads')
  })
})

describe('명시적 오버라이드', () => {
  it('리뷰·체크 요건을 우회한다', () => {
    const d = evaluateApproval(
      input({
        lastRunStatus: 'none',
        headSha: 'head-9',
        reviewedShas: [],
        unresolvedThreads: 5,
        checks: [check({ status: 'error' })],
        override: true,
      }),
    )
    expect(d.approve).toBe(true)
    expect(d.reason).toContain('명시적')
  })
})

describe('HEAD 불변 재확인', () => {
  it('같으면 통과한다', () => {
    expect(confirmHead('head-1', 'head-1')).toBeUndefined()
  })

  it('바뀌었으면 보류한다 — 보지 않은 코드를 승인하지 않는다', () => {
    const d = confirmHead('head-1', 'head-2')
    expect(d?.approve).toBe(false)
    expect(d?.approve === false && d.hold).toBe('head_changed')
  })
})

describe('안내', () => {
  it('모든 보류 사유에 다음 행동이 있다', () => {
    // 이유만 말하면 기다려야 하는지 행동해야 하는지 모른다.
    for (const key of Object.keys(HOLD_LABEL) as Array<keyof typeof HOLD_LABEL>) {
      expect(HOLD_NEXT_STEP[key], key).toBeTruthy()
      expect(holdMessage(key), key).toContain(HOLD_LABEL[key])
      expect(holdMessage(key), key).toContain(HOLD_NEXT_STEP[key])
    }
  })

  it('여덟 가지 사유를 모두 구분한다', () => {
    expect(Object.keys(HOLD_LABEL)).toHaveLength(8)
    expect(new Set(Object.values(HOLD_LABEL)).size).toBe(8)
  })
})
