import { encodeTrigger, SECTION_TITLE } from '@veriqo/touches'
import { describe, expect, it, vi } from 'vitest'
import {
  type CheckboxComment,
  type CheckboxDeps,
  planCheckboxRun,
  runCheckboxes,
  triggerKey,
} from './checkbox.js'
import type { TouchRequest } from './handlers.js'

const SELF = 'veriqo-bot'

const walkthrough = (lines: string[], id = 100, author = SELF): CheckboxComment => ({
  id,
  author,
  body: [`## ${SECTION_TITLE}`, '', ...lines].join('\n'),
})

const box = (checked: boolean, label: string, id: Parameters<typeof encodeTrigger>[0]) =>
  `- [${checked ? 'x' : ' '}] ${label} ${encodeTrigger(id)}`

const autofixCommit = { kind: 'action', action: 'autofix', delivery: 'commit' } as const
const autofixPr = { kind: 'action', action: 'autofix', delivery: 'stacked_pr' } as const
const fixCiPr = { kind: 'action', action: 'fix_ci', delivery: 'stacked_pr' } as const

describe('트리거 키', () => {
  it('액션과 전달 방식을 함께 담는다 — 둘은 다른 요청이다', () => {
    expect(triggerKey(autofixCommit)).toBe('autofix:commit')
    expect(triggerKey(autofixPr)).toBe('autofix:stacked_pr')
  })

  it('레시피는 이름으로 구분한다', () => {
    expect(triggerKey({ kind: 'recipe', name: 'My Recipe' })).toBe('recipe:My Recipe')
  })
})

describe('체크박스 계획', () => {
  it('체크된 것을 돌린다', () => {
    const p = planCheckboxRun({
      comments: [walkthrough([box(true, 'Autofix', autofixCommit)])],
      selfLogin: SELF,
      fired: new Set(),
    })
    expect(p.fire).toHaveLength(1)
    expect(p.fire[0]?.key).toBe('autofix:commit')
  })

  it('미체크는 건드리지 않는다', () => {
    const p = planCheckboxRun({
      comments: [walkthrough([box(false, 'Autofix', autofixCommit)])],
      selfLogin: SELF,
      fired: new Set(),
    })
    expect(p.fire).toHaveLength(0)
  })

  it('이미 돌린 것은 다시 돌리지 않는다 — 폴링마다 커밋이 쌓이면 안 된다', () => {
    const p = planCheckboxRun({
      comments: [walkthrough([box(true, 'Autofix', autofixCommit)])],
      selfLogin: SELF,
      fired: new Set(['100:autofix:commit']),
    })
    expect(p.fire).toHaveLength(0)
    expect(p.skipped).toBe(1)
  })

  it('미체크로 돌아오면 잊는다 — 다시 체크하면 새 요청이다', () => {
    const p = planCheckboxRun({
      comments: [walkthrough([box(false, 'Autofix', autofixCommit)])],
      selfLogin: SELF,
      fired: new Set(['100:autofix:commit']),
    })
    expect(p.forget).toEqual([{ commentId: 100, keys: ['autofix:commit'] }])
  })

  it('잊은 뒤 다시 체크하면 돈다', () => {
    const body = [walkthrough([box(true, 'Autofix', autofixCommit)])]
    // 기록이 비어 있다 = 직전 폴링에서 잊었다
    expect(
      planCheckboxRun({ comments: body, selfLogin: SELF, fired: new Set() }).fire,
    ).toHaveLength(1)
  })

  it('다른 코멘트의 기록을 잊지 않는다', () => {
    const p = planCheckboxRun({
      comments: [walkthrough([box(false, 'Autofix', autofixCommit)], 100)],
      selfLogin: SELF,
      fired: new Set(['200:autofix:commit']),
    })
    expect(p.forget).toHaveLength(0)
  })

  it('상호배타면 돌리지 않고 안내한다', () => {
    const p = planCheckboxRun({
      comments: [walkthrough([box(true, '커밋', autofixCommit), box(true, '스택 PR', autofixPr)])],
      selfLogin: SELF,
      fired: new Set(),
    })
    expect(p.fire).toHaveLength(0)
    expect(p.conflicts).toHaveLength(1)
    expect(p.conflicts[0]?.message).toContain('하나만 남기고')
  })

  it('다른 액션이 섞여 있어도 충돌이 아니다', () => {
    const p = planCheckboxRun({
      comments: [walkthrough([box(true, 'Autofix', autofixCommit), box(true, 'CI', fixCiPr)])],
      selfLogin: SELF,
      fired: new Set(),
    })
    expect(p.conflicts).toHaveLength(0)
    expect(p.fire).toHaveLength(2)
  })

  it('남이 쓴 코멘트의 체크박스는 보지 않는다 — 흉내 낸 마크업으로 쓰기 세션이 열리면 안 된다', () => {
    const p = planCheckboxRun({
      comments: [walkthrough([box(true, 'Autofix', autofixCommit)], 100, 'attacker')],
      selfLogin: SELF,
      fired: new Set(),
    })
    expect(p.fire).toHaveLength(0)
  })

  it('우리 코멘트여도 워크스루가 아니면 보지 않는다', () => {
    const p = planCheckboxRun({
      comments: [{ id: 100, author: SELF, body: box(true, 'Autofix', autofixCommit) }],
      selfLogin: SELF,
      fired: new Set(),
    })
    expect(p.fire).toHaveLength(0)
  })

  it('표식이 없는 체크박스는 트리거가 아니다', () => {
    const p = planCheckboxRun({
      comments: [walkthrough(['- [x] 그냥 할 일'])],
      selfLogin: SELF,
      fired: new Set(),
    })
    expect(p.fire).toHaveLength(0)
  })
})

describe('체크박스 실행', () => {
  // 제네릭으로 받는다. `Partial<CheckboxDeps>` 로 받으면 스프레드가 vi.fn 의
  // 타입을 지워 `.mock` 을 못 읽는다.
  const deps = <T extends Partial<CheckboxDeps>>(over?: T) => {
    const calls: string[] = []
    const base = {
      touch: vi.fn(async (_r: TouchRequest) => {
        calls.push('touch')
        return { changed: true, report: '커밋했다' }
      }),
      reply: vi.fn(async (_i: { inReplyToId: number; body: string }) => {
        calls.push('reply')
      }),
      markFired: vi.fn(async () => {
        calls.push('markFired')
      }),
      forget: vi.fn(async () => {
        calls.push('forget')
      }),
      redraw: vi.fn(async () => {
        calls.push('redraw')
      }),
    }
    const d = { ...base, ...(over ?? ({} as T)) }
    return { d, calls }
  }

  const plan = () =>
    planCheckboxRun({
      comments: [walkthrough([box(true, 'Autofix', autofixCommit)])],
      selfLogin: SELF,
      fired: new Set(),
    })

  it('돌리기 전에 기록한다 — 세션이 죽어도 다음 폴링이 또 돌면 안 된다', async () => {
    const { d, calls } = deps()
    await runCheckboxes({ repoId: 'r', prNumber: 7, plan: plan() }, d)
    expect(calls.indexOf('markFired')).toBeLessThan(calls.indexOf('touch'))
  })

  it('액션과 전달 방식을 넘긴다', async () => {
    const { d } = deps()
    await runCheckboxes({ repoId: 'r', prNumber: 7, plan: plan() }, d)
    const req = d.touch.mock.calls[0]?.[0] as Record<string, unknown> | undefined
    expect(req?.action).toBe('autofix')
    expect(req?.delivery).toBe('commit')
    expect(req?.site).toBe('veriqo_comment_reply')
    expect(req?.prNumber).toBe(7)
  })

  it('액션이 던져도 나머지를 계속 돌린다', async () => {
    const { d } = deps({
      touch: vi.fn(async (r: TouchRequest) => {
        if (r.action === 'autofix') throw new Error('세션 실패')
        return { changed: true, report: 'ok' }
      }),
    })
    const p = planCheckboxRun({
      comments: [walkthrough([box(true, 'Autofix', autofixCommit), box(true, 'CI', fixCiPr)])],
      selfLogin: SELF,
      fired: new Set(),
    })
    const out = await runCheckboxes({ repoId: 'r', prNumber: 7, plan: p }, d)
    expect(out.fired).toBe(2)
    expect(out.changed).toBe(1)
    const bodies = d.reply.mock.calls.map((c) => c[0].body)
    expect(bodies.some((b) => b.includes('세션 실패'))).toBe(true)
  })

  it('다시 그리지 못해도 실패로 만들지 않는다 — 기록이 재실행을 막는다', async () => {
    const logs: string[] = []
    const { d } = deps({
      redraw: vi.fn(async () => {
        throw new Error('403')
      }),
      onLog: (l: string) => logs.push(l),
    })
    const out = await runCheckboxes({ repoId: 'r', prNumber: 7, plan: plan() }, d)
    expect(out.changed).toBe(1)
    expect(logs.join()).toContain('되돌리지 못했다')
  })

  it('충돌은 안내만 하고 돌리지 않는다', async () => {
    const { d } = deps()
    const p = planCheckboxRun({
      comments: [walkthrough([box(true, '커밋', autofixCommit), box(true, 'PR', autofixPr)])],
      selfLogin: SELF,
      fired: new Set(),
    })
    const out = await runCheckboxes({ repoId: 'r', prNumber: 7, plan: p }, d)
    expect(d.touch).not.toHaveBeenCalled()
    expect(out.conflicts).toBe(1)
  })

  it('잊을 것을 지운다', async () => {
    const { d } = deps()
    const p = planCheckboxRun({
      comments: [walkthrough([box(false, 'Autofix', autofixCommit)])],
      selfLogin: SELF,
      fired: new Set(['100:autofix:commit']),
    })
    const out = await runCheckboxes({ repoId: 'r', prNumber: 7, plan: p }, d)
    expect(d.forget).toHaveBeenCalledWith({ commentId: 100, keys: ['autofix:commit'] })
    expect(out.forgotten).toBe(1)
  })

  it('한 코멘트는 한 번만 다시 그린다', async () => {
    const { d } = deps()
    const p = planCheckboxRun({
      comments: [walkthrough([box(true, 'Autofix', autofixCommit), box(true, 'CI', fixCiPr)])],
      selfLogin: SELF,
      fired: new Set(),
    })
    await runCheckboxes({ repoId: 'r', prNumber: 7, plan: p }, d)
    expect(d.redraw).toHaveBeenCalledTimes(1)
  })
})
