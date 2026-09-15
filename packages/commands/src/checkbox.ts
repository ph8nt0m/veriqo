import {
  type CheckedTrigger,
  conflictingTriggers,
  conflictMessage,
  findChecked,
  SECTION_TITLE,
  type TriggerId,
} from '@veriqo/touches'
import type { TouchReport, TouchRequest } from './handlers.js'

/**
 * ✨ Finishing Touches 체크박스 폴링 (ADR-0018 Part 4).
 *
 * 명령을 외우지 않아도 되는 경로다. 사용자가 워크스루의 체크박스를 켜면
 * 그 편집을 보고 액션을 돌린다.
 *
 * 명령 코멘트와 **멱등성 모양이 다르다.** 명령은 한 번 읽고 끝이지만
 * 체크박스는 체크된 채로 남으므로, 처리 후 잊는 조건을 따로 둬야 한다:
 * - 체크돼 있고 기록에 없다 → 돌린다
 * - 체크돼 있고 기록에 있다 → 건너뛴다 (재실행 방지)
 * - **미체크인데 기록에 있다 → 잊는다** (다시 체크하면 새 요청이다)
 */

/** 폴링이 보는 코멘트. 우리 워크스루를 찾는 데 필요한 것만 */
export type CheckboxComment = {
  id: number
  body: string
  author?: string
}

/** `autofix:commit` · `recipe:<name>` — 기록 키 */
export function triggerKey(id: TriggerId): string {
  return id.kind === 'action' ? `${id.action}:${id.delivery}` : `recipe:${id.name}`
}

export type CheckboxPlan = {
  /** 지금 돌릴 것. 순서는 코멘트 순서다 */
  fire: Array<{ commentId: number; trigger: CheckedTrigger; key: string }>
  /** 상호배타 위반 — 돌리지 않고 안내만 한다 */
  conflicts: Array<{ commentId: number; message: string }>
  /** 미체크로 돌아와 기록에서 지울 것 */
  forget: Array<{ commentId: number; keys: string[] }>
  /** 이미 돌려 건너뛴 수 */
  skipped: number
}

export type PlanInput = {
  comments: readonly CheckboxComment[]
  /** 우리 봇 계정. **우리가 쓴 워크스루만 본다** */
  selfLogin: string
  /** 이미 돌린 `commentId:key` 집합 */
  fired: ReadonlySet<string>
}

/**
 * 체크된 것을 읽어 무엇을 돌릴지 정한다. **순수 함수다** — SCM 도 DB 도 없다.
 */
export function planCheckboxRun(input: PlanInput): CheckboxPlan {
  const plan: CheckboxPlan = { fire: [], conflicts: [], forget: [], skipped: 0 }

  for (const c of input.comments) {
    // 남이 쓴 코멘트의 체크박스는 우리 것이 아니다. 흉내 낸 마크업으로 쓰기
    // 세션을 열 수 있으면 관문이 무의미해진다.
    if (c.author !== input.selfLogin) continue
    if (!c.body.includes(SECTION_TITLE)) continue

    const checked = findChecked(c.body)
    const checkedKeys = new Set(checked.map((t) => triggerKey(t.id)))

    // 미체크로 돌아온 것을 먼저 잊는다. **체크 여부와 무관하게** 이 코멘트에
    // 대해 기록된 키 중 지금 체크돼 있지 않은 것이 대상이다.
    const stale: string[] = []
    for (const k of input.fired) {
      const [id, ...rest] = k.split(':')
      if (id !== String(c.id)) continue
      const key = rest.join(':')
      if (!checkedKeys.has(key)) stale.push(key)
    }
    if (stale.length > 0) plan.forget.push({ commentId: c.id, keys: stale })

    if (checked.length === 0) continue

    // **둘 다 체크하면 돌리지 않는다.** 하나를 골라 실행하면 사용자가 고르지
    // 않은 쪽이 일어나고, 커밋은 되돌리기 번거롭다.
    const conflicting = conflictingTriggers(checked)
    if (conflicting.length > 0) {
      plan.conflicts.push({ commentId: c.id, message: conflictMessage(conflicting) })
      continue
    }

    for (const t of checked) {
      const key = triggerKey(t.id)
      if (input.fired.has(`${c.id}:${key}`)) {
        plan.skipped += 1
        continue
      }
      plan.fire.push({ commentId: c.id, trigger: t, key })
    }
  }

  return plan
}

export type CheckboxDeps = {
  /** 액션을 실제로 돌린다 */
  touch: (req: TouchRequest) => Promise<TouchReport>
  /** 결과를 코멘트 답글로 단다 */
  reply: (input: { inReplyToId: number; body: string }) => Promise<void>
  /** 돌렸다고 기록한다. **응답 전에** 부른다 — 아래 설명 참조 */
  markFired: (input: { commentId: number; key: string }) => Promise<void>
  /** 미체크로 돌아온 기록을 지운다 */
  forget: (input: { commentId: number; keys: string[] }) => Promise<void>
  /** 처리한 코멘트를 미체크로 다시 그린다. 실패해도 진행한다 */
  redraw?: (commentId: number) => Promise<void>
  onLog?: (line: string) => void
}

export type CheckboxOutcome = {
  fired: number
  changed: number
  conflicts: number
  forgotten: number
  skipped: number
}

/**
 * 계획을 실행한다.
 *
 * **기록을 실행보다 먼저 한다.** 명령 폴링과 반대인데, 이유가 다르기
 * 때문이다: 명령은 실패하면 응답이 두 번 가는 정도지만, 체크박스는 기록 없이
 * 쓰기 세션이 죽으면 다음 폴링이 같은 액션을 또 돌린다 — 커밋이 쌓이고 PR 이
 * 늘어난다. **되돌리기 어려운 쪽을 막는다.**
 */
export async function runCheckboxes(
  input: { repoId: string; prNumber: number; plan: CheckboxPlan },
  deps: CheckboxDeps,
): Promise<CheckboxOutcome> {
  const out: CheckboxOutcome = {
    fired: 0,
    changed: 0,
    conflicts: 0,
    forgotten: 0,
    skipped: input.plan.skipped,
  }

  for (const f of input.plan.forget) {
    await deps.forget(f)
    out.forgotten += f.keys.length
  }

  for (const c of input.plan.conflicts) {
    await deps.reply({ inReplyToId: c.commentId, body: c.message })
    out.conflicts += 1
  }

  const touched = new Set<number>()
  for (const f of input.plan.fire) {
    await deps.markFired({ commentId: f.commentId, key: f.key })
    out.fired += 1

    const req: TouchRequest = {
      prNumber: input.prNumber,
      action: f.trigger.id.kind === 'action' ? f.trigger.id.action : 'recipe',
      ...(f.trigger.id.kind === 'action' ? { delivery: f.trigger.id.delivery } : {}),
      ...(f.trigger.id.kind === 'recipe' ? { recipe: f.trigger.id.name } : {}),
      // 체크박스는 우리 코멘트에 있다. 스코프 판정이 그렇게 읽어야 한다.
      site: 'veriqo_comment_reply',
      commentId: f.commentId,
      by: 'checkbox',
    }

    let report: TouchReport
    try {
      report = await deps.touch(req)
    } catch (e) {
      // 액션 하나가 던졌다고 나머지 체크박스를 못 돌리면 안 된다.
      report = {
        changed: false,
        report: `${f.trigger.label} 을 돌리지 못했다: ${e instanceof Error ? e.message : String(e)}`,
      }
    }
    if (report.changed) out.changed += 1
    touched.add(f.commentId)

    try {
      await deps.reply({ inReplyToId: f.commentId, body: report.report })
    } catch (e) {
      deps.onLog?.(`응답 실패: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  for (const id of touched) {
    try {
      await deps.redraw?.(id)
    } catch (e) {
      // 다시 그리지 못해도 기록이 재실행을 막는다. 체크는 남지만 안전하다.
      deps.onLog?.(
        `체크박스를 되돌리지 못했다 (${id}): ${e instanceof Error ? e.message : String(e)}`,
      )
    }
  }

  return out
}
