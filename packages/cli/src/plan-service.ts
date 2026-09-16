import type { CommandServices, PlanReport } from '@veriqo/commands'
import { loadConfig } from '@veriqo/config'
import {
  collectResult,
  type GithubAdapter,
  type PrRef,
  REVIEW_TOOL_POLICY,
  runClaude,
} from '@veriqo/core'
import { buildPlanPrompt, PLAN_OUTPUT_SCHEMA, parsePlan, renderPlan } from '@veriqo/issues'
import { type Db, latestPlan, savePlan } from '@veriqo/store'

/**
 * `@veriqo plan` (ADR-0019 Part 2).
 *
 * **읽기 전용 세션이다.** 계획을 세우려고 연 세션이 코드를 고치면 안 된다 —
 * 계획은 무엇을 할지 적는 것이지 하는 것이 아니다.
 *
 * **모든 버전을 보존한다.** 리파인은 새 버전을 만들고 이전 것을 덮지 않는다.
 */

export type PlanDeps = {
  gh: GithubAdapter
  pr: PrRef
  repoId: string
  repoRoot: string
  db: Db
  model?: string
  executable?: string
  onLog?: (line: string) => void
}

export function buildPlanService(deps: PlanDeps): NonNullable<CommandServices['plan']> {
  return async ({ prNumber, refine, by }): Promise<PlanReport> => {
    const loaded = await loadConfig({ repoRoot: deps.repoRoot })

    let meta: Awaited<ReturnType<GithubAdapter['fetchPrMeta']>>
    try {
      meta = await deps.gh.fetchPrMeta(deps.pr)
    } catch (e) {
      return { error: `대상을 읽지 못했다: ${e instanceof Error ? e.message : String(e)}` }
    }

    const previous = latestPlan(deps.db, deps.repoId, prNumber)
    // 리파인 요청이 있는데 이전 계획이 없으면, 요청이 가리킬 대상이 없다.
    if (refine !== undefined && previous === undefined) {
      deps.onLog?.('이전 계획이 없어 리파인이 아니라 새로 만든다')
    }

    const prompt = buildPlanPrompt({
      title: meta.title,
      body: meta.body,
      ...(loaded.config.language !== undefined ? { language: loaded.config.language } : {}),
      ...(refine !== undefined && previous !== undefined
        ? {
            previous: {
              version: previous.version,
              markdown: previous.markdown,
              request: refine,
            },
          }
        : {}),
    })

    let result: Awaited<ReturnType<typeof collectResult>>
    try {
      result = await collectResult(
        runClaude(prompt, {
          cwd: deps.repoRoot,
          // 리뷰와 같은 읽기 전용 하드 락 (ADR-0010).
          ...REVIEW_TOOL_POLICY,
          jsonSchema: PLAN_OUTPUT_SCHEMA,
          ...(deps.model !== undefined ? { model: deps.model } : {}),
          ...(deps.executable !== undefined ? { executable: deps.executable } : {}),
        }),
      )
    } catch (e) {
      return { error: `계획 세션을 시작하지 못했다: ${e instanceof Error ? e.message : String(e)}` }
    }

    if (result === undefined) return { error: '계획 세션이 result 없이 끝났다' }
    if (result.isError) return { error: `계획 세션이 오류로 끝났다 (${result.subtype})` }

    const parsed = parsePlan(result.structuredOutput)
    if ('error' in parsed) {
      // **부분 복구를 하지 않는다.** 반쪽 계획을 계획이라고 내놓으면 사용자가
      // 빠진 섹션을 모른 채 실행한다.
      return { error: `계획이 형식을 갖추지 못했다: ${parsed.error}` }
    }

    const version = (previous?.version ?? 0) + 1
    const markdown = renderPlan(parsed.plan, { version })
    savePlan(deps.db, {
      repoId: deps.repoId,
      issueNumber: prNumber,
      markdown,
      planJson: parsed.plan,
      createdBy: by,
      ...(refine !== undefined ? { refineRequest: refine } : {}),
    })
    deps.onLog?.(`계획 v${version} 저장 (phase ${parsed.plan.phases.length}개)`)
    return { markdown, version }
  }
}
