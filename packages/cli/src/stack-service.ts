import {
  collectResult,
  type FileDiff,
  REVIEW_TOOL_POLICY,
  renderFileDiff,
  runClaude,
} from '@veriqo/core'
import {
  buildStack,
  buildStackPrompt,
  type ChangeStack,
  STACK_DIFF_BUDGET,
  STACK_OUTPUT_SCHEMA,
  synthetic,
} from '@veriqo/stack'
import { type Db, findStack, saveStack } from '@veriqo/store'

/**
 * 레이어 생성 (ADR-0020).
 *
 * **읽기 전용 세션이다.** 리뷰와 같은 하드 락을 쓴다 — 레이어를 만들자고 연
 * 세션이 코드를 고치면 안 된다.
 *
 * 실패해도 **예외로 새지 않는다.** 레이어가 없다고 리뷰가 실패하는 것은
 * 과한 결합이다 — 합성 스택을 만들고 불완전하다고 표시한다.
 */

export type StackInput = {
  repoId: string
  repoRoot: string
  /** `patchId`. 스냅샷 id 다 */
  snapshotId: string
  reviewId?: number
  files: readonly FileDiff[]
  prTitle?: string
  prDescription?: string
  language?: string
  model?: string
  executable?: string
  onLog?: (line: string) => void
}

/**
 * 이 PR 의 다이어그램 (ADR-0020 · `generate sequence diagram`).
 *
 * **레이어가 없으면 왜 없는지 말한다.** 빈 응답을 주면 사용자는 명령이
 * 먹었는지조차 알 수 없다.
 */
export function stackDiagrams(
  db: Db,
  snapshotId: string,
): {
  diagrams: Array<{ layer: number; title: string; kind: string; mermaid: string }>
  reason?: string
} {
  const row = findStack(db, snapshotId)
  if (row === undefined) {
    return { diagrams: [], reason: '이 스냅샷의 레이어가 아직 없다 — 리뷰를 먼저 돌려라.' }
  }
  const layers = row.layers as ChangeStack['layers']
  const diagrams = layers
    .filter((l) => l.diagram !== undefined)
    .map((l) => ({
      layer: l.number,
      title: l.title,
      kind: l.diagram?.kind ?? 'flowchart',
      mermaid: l.diagram?.mermaid ?? '',
    }))
  if (diagrams.length > 0) return { diagrams }

  return {
    diagrams: [],
    reason:
      row.origin === 'synthetic'
        ? '레이어 생성이 실패해 다이어그램이 없다. 리뷰를 다시 돌리면 만들어진다.'
        : `레이어 ${layers.length}개 모두 그릴 만한 구조 변경이 없었다 — 테스트·설정·문서 변경에는 다이어그램을 만들지 않는다.`,
  }
}

export type StackOutcome = {
  stack: ChangeStack
  /** 새로 만들었나. 기존 스냅샷을 재사용했으면 false */
  created: boolean
}

export async function ensureStack(db: Db, input: StackInput): Promise<StackOutcome> {
  // **스냅샷 단위로 고정한다.** 같은 변경을 다시 리뷰해도 레이어를 다시
  // 만들지 않는다 — 재생성하면 제목·순서가 달라져 링크와 앵커가 깨진다.
  const existing = findStack(db, input.snapshotId)
  if (existing !== undefined && existing.origin !== 'synthetic') {
    input.onLog?.(`레이어 재사용 (${existing.origin})`)
    return {
      created: false,
      stack: {
        snapshotId: existing.snapshotId,
        origin: existing.origin,
        layers: existing.layers as ChangeStack['layers'],
        notes: existing.notes,
      },
    }
  }

  const stack = await generate(input)
  const saved = saveStack(db, {
    snapshotId: input.snapshotId,
    repoId: input.repoId,
    origin: stack.origin,
    layers: stack.layers,
    notes: stack.notes,
    ...(input.reviewId !== undefined ? { reviewId: input.reviewId } : {}),
  })
  if (!saved.saved && saved.reason !== undefined) input.onLog?.(saved.reason)
  input.onLog?.(`레이어 ${stack.layers.length}개 (${stack.origin})`)
  return { stack, created: true }
}

async function generate(input: StackInput): Promise<ChangeStack> {
  const buildInput: {
    snapshotId: string
    files: readonly FileDiff[]
    raw: unknown
    unseen?: string[]
  } = { snapshotId: input.snapshotId, files: input.files, raw: undefined }

  // 무엇을 보여줬는지 기억해 둔다. 안 보여준 파일이 레이어에 없는 것을
  // 모델 탓으로 기록하지 않기 위해서다.
  const rendered = renderBudgeted(input.files)
  const prompt = buildStackPrompt(
    {
      files: input.files,
      ...(input.prTitle !== undefined ? { prTitle: input.prTitle } : {}),
      ...(input.prDescription !== undefined ? { prDescription: input.prDescription } : {}),
      ...(input.language !== undefined ? { language: input.language } : {}),
    },
    () => rendered,
  )
  if (rendered.truncated) {
    input.onLog?.(`diff 예산 초과 — 파일 ${rendered.unseen.length}개를 보여주지 못했다`)
  }

  let result: Awaited<ReturnType<typeof collectResult>>
  try {
    result = await collectResult(
      runClaude(prompt, {
        cwd: input.repoRoot,
        // 리뷰와 같은 읽기 전용 하드 락 (ADR-0010).
        ...REVIEW_TOOL_POLICY,
        jsonSchema: STACK_OUTPUT_SCHEMA,
        ...(input.model !== undefined ? { model: input.model } : {}),
        ...(input.executable !== undefined ? { executable: input.executable } : {}),
      }),
    )
  } catch (e) {
    return synthetic(buildInput, `레이어 생성 세션을 시작하지 못했다: ${msg(e)}`)
  }

  if (result === undefined) return synthetic(buildInput, '레이어 생성이 result 없이 끝났다')
  if (result.isError) {
    return synthetic(buildInput, `레이어 생성이 오류로 끝났다 (${result.subtype})`)
  }
  return buildStack({ ...buildInput, raw: result.structuredOutput, unseen: rendered.unseen })
}

function msg(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/**
 * diff 를 예산 안에 렌더한다.
 *
 * **잘렸다는 사실과 무엇이 잘렸는지를 돌려준다.** 조용히 자르면 모델이 안
 * 보이는 파일을 "변경 없음"으로 취급해 레이어에서 빠뜨리고, 우리는 그것을
 * "모델이 빠뜨렸다"로 기록하게 된다 — 실제로는 우리가 안 보여준 것이다.
 * 실측에서 67개 중 44개가 그렇게 잘못 기록됐다.
 *
 * **무엇을 먼저 넣을지도 정한다.** diff 순서대로 채우면 어느 파일이 살아남을지가
 * 사실상 무작위가 되어, 락파일이 들어가고 새 소스 파일이 빠진다.
 */
export function renderBudgeted(
  files: readonly FileDiff[],
  budget: number = STACK_DIFF_BUDGET,
): { text: string; truncated: boolean; unseen: string[] } {
  // 순위가 낮을수록 먼저 들어간다. **안정 정렬**이라 같은 순위 안에서는
  // 원래 순서가 유지된다 — 프롬프트가 흔들리면 캐시 히트율이 떨어진다.
  const ranked = files.map((f, i) => ({ f, i, rank: priority(f.path) }))
  ranked.sort((a, b) => a.rank - b.rank || a.i - b.i)

  const kept = new Map<string, string>()
  const unseen: string[] = []
  let used = 0
  for (const { f } of ranked) {
    const text = renderFileDiff(f, undefined)
    if (used + text.length > budget) {
      unseen.push(f.path)
      continue
    }
    kept.set(f.path, text)
    used += text.length
  }

  // 출력은 **원래 파일 순서**로 되돌린다. 우선순위는 무엇을 넣을지를 정할
  // 뿐이고, 읽는 순서까지 바꾸면 diff 를 따라가기 어렵다.
  const parts = files.map((f) => kept.get(f.path)).filter((t): t is string => t !== undefined)
  return { text: parts.join('\n\n'), truncated: unseen.length > 0, unseen }
}

/** 생성물·락파일은 마지막에 넣는다. 레이어 이해에 기여하지 않는다 */
const LOW_VALUE = [
  /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|Cargo\.lock|go\.sum|poetry\.lock|uv\.lock)$/,
  /(^|\/)dist\//,
  /\.min\.(js|css)$/,
  /(^|\/)generated\//,
]

/** 테스트는 소스보다 뒤다. 계약을 이해하는 데는 구현이 먼저다 */
const TEST = /(^|\/)(__tests__|tests?)\/|\.(test|spec)\.[cm]?[jt]sx?$/

export function priority(path: string): number {
  if (LOW_VALUE.some((re) => re.test(path))) return 3
  if (TEST.test(path)) return 2
  return 1
}
