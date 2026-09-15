import { coverage } from '@veriqo/checks'
import type { CommandServices, TouchReport, TouchRequest } from '@veriqo/commands'
import {
  type CodeRabbitConfig,
  instructionsFor,
  loadConfig,
  type PathInstruction,
} from '@veriqo/config'
import {
  baseRefFor,
  collectDiff,
  type FailingCheck,
  type FileDiff,
  type GithubAdapter,
  type PrRef,
  rowToFinding,
} from '@veriqo/core'
import { activeFindings, type Db, firedKeys, isTrusted, recentReviews } from '@veriqo/store'
import {
  ACTION_SPECS,
  collectInstructions,
  conflictStop,
  type Delivery,
  disabledMessage,
  executeTouch,
  findRecipe,
  noopReport,
  type PromptContext,
  recipeNames,
  resolveScope,
  simulateMerge,
  type TouchAction,
  type TouchPromptInput,
  touchesFrom,
} from '@veriqo/touches'

/**
 * `TouchRequest` 를 실제 수정 세션으로 옮긴다 (ADR-0018).
 *
 * **판단은 여기 없다.** 관문·스코프·전달은 `@veriqo/touches` 가 하고, 이
 * 파일은 그것이 필요로 하는 것을 모아 오는 일만 한다 — 설정·신뢰·finding·
 * 실패 체크·충돌 여부.
 *
 * 액션마다 다른 것은 **프롬프트 입력을 어디서 가져오나** 하나뿐이다.
 */

export type TouchDeps = {
  gh: GithubAdapter
  pr: PrRef
  repoId: string
  repoRoot: string
  db: Db
  /** 관리 클론은 detached HEAD 다. PR 의 진짜 head 브랜치 이름을 넘긴다 */
  prBranch?: string
  dryRun?: boolean
  model?: string
  executable?: string
  onLog?: (line: string) => void
}

export function buildTouchService(deps: TouchDeps): NonNullable<CommandServices['touch']> {
  return async (req) => await runTouch(req, deps)
}

export async function runTouch(req: TouchRequest, deps: TouchDeps): Promise<TouchReport> {
  const loaded = await loadConfig({ repoRoot: deps.repoRoot })
  const touches = touchesFrom(loaded.config)

  // **레시피는 존재부터 확인한다.** 없는 이름을 조용히 no-op 으로 두면
  // 사용자는 오타를 영영 못 찾는다.
  let recipe: { name: string; instructions: string } | undefined
  if (req.action === 'recipe') {
    const found = findRecipe(touches.custom, req.recipe ?? '')
    if (found === undefined) {
      const names = recipeNames(touches.custom)
      return {
        changed: false,
        report:
          names.length === 0
            ? `\`${req.recipe ?? ''}\` 레시피가 없다. \`.coderabbit.yaml\` 의 \`reviews.finishing_touches.custom\` 에 등록되어 있어야 한다.`
            : `\`${req.recipe ?? ''}\` 레시피가 없다. 있는 것: ${names.map((n) => `\`${n}\``).join(', ')}`,
      }
    }
    recipe = { name: found.name, instructions: found.instructions }
  }

  // 커스텀 레시피는 `finishing_touches.custom[].enabled` 가 이미 걸러 준다
  // (`findRecipe` 가 꺼진 것을 돌려주지 않는다).
  const action = req.action === 'recipe' ? undefined : req.action
  const actionEnabled = action === undefined ? true : touches.enabled[action]
  if (action !== undefined && !actionEnabled) {
    // 관문보다 먼저 답한다 — **어디를 고치면 되는지**까지 말해야 한다.
    return { changed: false, report: disabledMessage(action) }
  }

  const meta = await deps.gh.fetchPrMeta(deps.pr)
  const base = baseRefFor(meta.baseRef)
  const files = await collectDiff(deps.repoRoot, { base })

  // 2단계 — 충돌 선검사. **충돌 해결 자신은 예외다**, 그것이 하는 일이다.
  if (action !== 'resolve_merge_conflict') {
    const sim = await simulateMerge({ repoRoot: deps.repoRoot, base })
    if (!sim.ok) {
      return { changed: false, report: `${sim.reason} 충돌 여부를 모르는 채로 수정하지 않는다.` }
    }
    if (!sim.clean) {
      return { changed: false, report: conflictStop({ clean: false, files: sim.files }) ?? '' }
    }
  }

  const ctx: PromptContext = {
    prTitle: meta.title,
    branch: deps.prBranch ?? 'HEAD',
    ...(loaded.config.language !== undefined ? { language: loaded.config.language } : {}),
  }

  const built = await buildPromptInput({
    req,
    action,
    recipe,
    ctx,
    files,
    base,
    deps,
    codeGen: loaded.config.code_generation ?? {},
  })
  if ('report' in built) return { changed: false, report: built.report }

  const outcome = await executeTouch({
    repoRoot: deps.repoRoot,
    owner: deps.pr.owner,
    repo: deps.pr.repo,
    defaultBranch: base,
    prompt: built.prompt,
    ...(built.count !== undefined ? { count: built.count } : {}),
    ...(req.delivery !== undefined ? { requestedDelivery: req.delivery } : {}),
    actionDefaultDelivery: defaultDelivery(action),
    commitsThisBranch: ourCommits(deps),
    ...(deps.prBranch !== undefined ? { prBranch: deps.prBranch } : {}),
    // **명령이나 체크박스로 왔다는 것 자체가 명시적 트리거다.** 자동 리뷰는
    // 이 함수를 부르지 않는다 (ADR-0018 Part 5).
    explicitTrigger: true,
    trusted: isTrusted(deps.db, deps.repoId),
    actionEnabled,
    ...(deps.dryRun === true ? { dryRun: true } : {}),
    ...(deps.model !== undefined ? { model: deps.model } : {}),
    ...(deps.executable !== undefined ? { executable: deps.executable } : {}),
    ...(deps.onLog !== undefined ? { onLog: deps.onLog } : {}),
  })

  return { changed: outcome.changed, report: outcome.report }
}

function defaultDelivery(action: TouchAction | undefined): Delivery {
  // 커스텀 레시피의 기본은 스택 PR 이다 (ADR-0018 Part 2) — 남의 지시문이
  // 무엇을 할지 모르므로 원본 브랜치를 건드리지 않는 쪽이 기본이어야 한다.
  return action === undefined ? 'stacked_pr' : ACTION_SPECS[action].defaultDelivery
}

/**
 * 같은 브랜치에 우리가 이미 몇 번 커밋했나 (루프 방지).
 *
 * 체크박스 기록을 센다 — 우리 커밋을 git log 에서 세면 사용자가 rebase 하거나
 * squash 하는 순간 카운트가 0 으로 돌아간다.
 */
function ourCommits(deps: TouchDeps): number {
  return firedKeys(deps.db, deps.repoId, deps.pr.number).size
}

type BuiltPrompt = { prompt: TouchPromptInput; count?: number }

async function buildPromptInput(input: {
  req: TouchRequest
  action: TouchAction | undefined
  recipe: { name: string; instructions: string } | undefined
  ctx: PromptContext
  files: readonly FileDiff[]
  base: string
  deps: TouchDeps
  codeGen: NonNullable<CodeRabbitConfig['code_generation']>
}): Promise<BuiltPrompt | { report: string }> {
  const { action, ctx, files, deps } = input

  if (action === undefined) {
    const r = input.recipe
    if (r === undefined) return { report: '레시피를 찾지 못했다' }
    return { prompt: { action: 'recipe', ctx, input: r } }
  }

  switch (action) {
    case 'autofix': {
      const findings = unresolvedFindings(deps)
      const scope = resolveScope({
        site: input.req.site,
        unresolved: findings,
        // 스레드 답글이면 그 스레드의 finding 을 찾아야 한다. 코멘트 본문의
        // 마커에서 오는데, 그것은 SCM 왕복이 한 번 더 필요하므로 지금은
        // 전체 스코프로 둔다 — **좁히지 못했다는 사실을 보고에 남긴다.**
      })
      if (scope.kind === 'empty') return { report: `수정하지 않았다 — ${scope.reason}.` }
      const { instructions, skipped } = collectInstructions(scope.findings)
      if (instructions.length === 0) {
        return { report: noopReport(skipped) ?? '수정하지 않았다 — 유효한 지시문이 없다.' }
      }
      return {
        prompt: { action: 'autofix', ctx, input: { instructions } },
        count: instructions.length,
      }
    }

    case 'fix_ci': {
      const checks = await deps.gh.fetchFailingChecks?.(deps.pr)
      if (checks === undefined) {
        return { report: '실패한 체크를 조회하지 못했다 — `gh` 가 체크를 읽을 수 있어야 한다.' }
      }
      // **우리 체크는 고치지 않는다.** `veriqo/review` 를 초록으로 만들라고
      // 시키면 리뷰 결과를 지우는 변경을 하게 된다.
      const fixable = checks.filter((c: FailingCheck) => !c.own)
      if (fixable.length === 0) {
        return {
          report:
            checks.length === 0
              ? '실패한 체크가 없다.'
              : '실패한 체크가 Veriqo 자신의 것뿐이다 — 리뷰 결과는 CI 수정으로 고칠 것이 아니다.',
        }
      }
      return {
        prompt: {
          action: 'fix_ci',
          ctx,
          input: { failures: fixable.map((c) => ({ name: c.name, log: c.log })) },
        },
        count: fixable.length,
      }
    }

    case 'docstrings': {
      const report = coverage(files)
      const targets = report.functions
        .filter((f) => f.documented === 'no')
        .map((f) => ({ file: f.file, line: f.line, text: f.text }))
      if (targets.length === 0) {
        // `unknown` 을 "문서가 있다"로 접지 않는다 (ADR-0018 · P13 과 같은 규칙).
        return {
          report:
            report.unknown > 0
              ? `문서가 없는 함수를 찾지 못했다. 다만 ${report.unknown}개는 판정하지 못했다 — diff 만으로는 이웃 줄을 볼 수 없었다.`
              : '이 변경이 건드린 함수는 모두 문서가 있다.',
        }
      }
      const pathInstructions = pathInstructionText(
        targets.map((t) => t.file),
        input.codeGen.docstrings?.path_instructions,
      )
      return {
        prompt: {
          action: 'docstrings',
          ctx,
          input: {
            targets,
            ...(pathInstructions !== undefined ? { pathInstructions } : {}),
          },
        },
        count: targets.length,
      }
    }

    case 'unit_tests': {
      const names = files.map((f) => f.path)
      if (names.length === 0) return { report: '변경된 파일이 없다.' }
      const pathInstructions = pathInstructionText(
        names,
        input.codeGen.unit_tests?.path_instructions,
      )
      return {
        prompt: {
          action: 'unit_tests',
          ctx,
          input: {
            files: names,
            ...(pathInstructions !== undefined ? { pathInstructions } : {}),
          },
        },
        count: names.length,
      }
    }

    case 'simplify': {
      const names = files.map((f) => f.path)
      if (names.length === 0) return { report: '변경된 파일이 없다.' }
      return { prompt: { action: 'simplify', ctx, input: { files: names } }, count: names.length }
    }

    case 'resolve_merge_conflict': {
      const sim = await simulateMerge({ repoRoot: deps.repoRoot, base: input.base })
      if (!sim.ok) return { report: sim.reason }
      if (sim.clean) return { report: '머지 충돌이 없다 — 풀 것이 없다.' }
      return {
        prompt: { action: 'resolve_merge_conflict', ctx, input: { files: sim.files } },
        count: sim.files.length,
      }
    }
  }
}

/** 이 PR 의 최신 리뷰에서 살아 있는 finding */
function unresolvedFindings(deps: TouchDeps) {
  const recent = recentReviews(deps.db, deps.repoId, 20).filter(
    (r) => r.prNumber === deps.pr.number && r.status === 'success',
  )
  const latest = recent[0]
  if (latest === undefined) return []
  return activeFindings(deps.db, latest.id).map(rowToFinding)
}

/**
 * 건드린 파일에 걸리는 path instructions 를 모은다 (ADR-0006).
 *
 * **파일별로 매칭한다.** 전부를 그대로 붙이면 관계없는 경로의 규칙이 들어가
 * 모델이 엉뚱한 파일에 적용한다. 한 파일에 여러 패턴이 맞으면 선언 순서대로
 * 전부 들어간다 — `instructionsFor` 가 그 순서를 지킨다.
 */
export function pathInstructionText(
  files: readonly string[],
  rules: readonly PathInstruction[] | undefined,
): string | undefined {
  if (rules === undefined || rules.length === 0) return undefined
  const seen = new Set<string>()
  const out: string[] = []
  for (const f of files) {
    for (const pi of instructionsFor(f, rules)) {
      const key = `${pi.path}\u0000${pi.instructions}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push(`- \`${pi.path}\`: ${pi.instructions.trim()}`)
    }
  }
  return out.length === 0 ? undefined : out.join('\n')
}
