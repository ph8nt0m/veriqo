import {
  collectResult,
  type FileDiff,
  git,
  parseUnifiedDiff,
  REVIEW_TOOL_POLICY,
  renderFileDiff,
  repoDir,
  runModel,
} from '@veriqo/core'
import {
  buildStack,
  buildStackPrompt,
  type ChangeStack,
  deferred,
  STACK_DIFF_BUDGET,
  STACK_OUTPUT_SCHEMA,
  synthetic,
} from '@veriqo/stack'
import { type Db, findReviewById, findStack, saveStack } from '@veriqo/store'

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
  // 합성(실패 대체물)과 아직 안 만든 것은 다시 만든다.
  if (existing !== undefined && existing.origin !== 'synthetic' && existing.origin !== 'deferred') {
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
      runModel(prompt, {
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

/**
 * 레이어를 **만들지 않고** 자리만 잡는다 — PR 을 게시할 때 쓴다.
 *
 * 모든 PR 에 레이어를 미리 만들면 PR 마다 모델 세션이 하나씩 더 든다. 대부분의
 * PR 은 대시보드에서 열리지 않는다. 파일 목록만 남기고, 열 때 만든다
 * (`generateDeferredStack`).
 */
export function deferStack(db: Db, input: StackInput): void {
  const stack = deferred({ snapshotId: input.snapshotId, files: input.files, raw: undefined })
  const saved = saveStack(db, {
    snapshotId: input.snapshotId,
    repoId: input.repoId,
    origin: stack.origin,
    layers: stack.layers,
    notes: stack.notes,
    ...(input.reviewId !== undefined ? { reviewId: input.reviewId } : {}),
  })
  input.onLog?.(
    saved.saved ? '레이어는 열 때 만든다' : `레이어 자리 잡기 생략: ${saved.reason ?? ''}`,
  )
}

/**
 * 아직 안 만든 레이어를 **지금** 만든다 — 대시보드가 열었거나 다이어그램 명령이 왔다.
 *
 * 입력은 리뷰 기록에서 다시 세운다: 관리 클론에서 그 리뷰의 base..head diff.
 * 이미 만들어졌거나 리뷰 기록이 없으면 아무것도 하지 않는다.
 */
export async function generateDeferredStack(
  db: Db,
  snapshotId: string,
  /** 관리 클론의 루트(작업공간) 또는 그 리포의 클론 경로 */
  where: { workspace: string } | { repoRoot: string },
  onLog?: (line: string) => void,
  /** 테스트에서 가짜 `claude` 로 바꾼다 */
  executable?: string,
): Promise<void> {
  const row = findStack(db, snapshotId)
  if (row === undefined || row.origin !== 'deferred' || row.reviewId === null) return
  const review = findReviewById(db, row.reviewId)
  if (review === undefined || review.baseSha === null || review.headSha === null) return
  const [owner, repo] = review.repoId.split('/').slice(-2)
  if (owner === undefined || repo === undefined) return
  const repoRoot = 'repoRoot' in where ? where.repoRoot : repoDir(where.workspace, owner, repo)
  const diff = await git(['diff', '--no-color', '--no-ext-diff', review.baseSha, review.headSha], {
    cwd: repoRoot,
  })
  await ensureStack(db, {
    repoId: review.repoId,
    repoRoot,
    snapshotId,
    reviewId: row.reviewId,
    files: parseUnifiedDiff(diff),
    ...(onLog !== undefined ? { onLog } : {}),
    ...(executable !== undefined ? { executable } : {}),
  })
}
