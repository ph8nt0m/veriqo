import type { FileDiff } from '@veriqo/core'
import { Ajv } from 'ajv'
import type { ChangeStack, Diagram, Layer, LayerFile, Range, StackOrigin } from './model.js'
import { STACK_OUTPUT_SCHEMA } from './prompt.js'

/**
 * 모델 출력 → `ChangeStack` (ADR-0020 스택 생성 경로 3).
 *
 * 경로가 셋인 이유: 모델 생성물은 **자주 조금씩 틀린다.** 없는 파일을 넣고,
 * 라인 범위가 파일 끝을 넘고, 어떤 파일을 통째로 빠뜨린다. 셋 다 고칠 수 있는
 * 종류지만, **고쳤다는 사실을 숨기면 안 된다.**
 *
 * - `generated` — 손댄 것 없음
 * - `repaired` — 고쳐서 쓸 수 있게 만듦. 무엇을 고쳤는지 `notes` 에 남는다
 * - `synthetic` — 생성 자체가 실패해 대체물을 만듦. **불완전으로 취급한다**
 */

const ajv = new Ajv({ allErrors: true, strict: false })
const validate = ajv.compile<{ layers: RawLayer[] }>(STACK_OUTPUT_SCHEMA)

type RawRange = { start: number; end: number; summary: string; complexity: Range['complexity'] }
type RawFile = { path: string; ranges: RawRange[] }
type RawLayer = {
  number: number
  title: string
  rationale: string
  files: RawFile[]
  dependsOn: number[]
  // `Layer['diagram']` 을 조건부 타입으로 우회해 적었더니 `kind` 가 `never` 로
  // 풀려서, **어떤 값도 넣을 수 없는 필드**가 돼 있었다. 그대로 쓴다.
  diagram?: Diagram
}

export type BuildInput = {
  snapshotId: string
  /** 실제로 바뀐 파일. 모델 출력을 이것에 맞춰 검사한다 */
  files: readonly FileDiff[]
  raw: unknown
  /**
   * 예산을 넘어 **모델에게 보여주지 못한** 파일.
   *
   * 이것을 구분하지 않으면 우리가 안 보여준 파일이 레이어에 없다는 이유로
   * "모델이 빠뜨렸다"고 기록된다. 실측에서 67개 중 44개가 그렇게 잘못
   * 기록됐다 — 원인을 남에게 돌리는 로그는 디버깅을 망친다.
   */
  unseen?: readonly string[]
}

export function buildStack(input: BuildInput): ChangeStack {
  const notes: string[] = []
  const changed = new Map(input.files.map((f) => [f.path, maxLine(f)]))

  if (!validate(input.raw)) {
    // 스키마부터 깨졌다. **살려 쓰지 않는다** — 반쯤 맞는 레이어는 잘못된
    // 그룹화를 사실처럼 보여준다.
    return synthetic(input, `레이어 생성 출력이 스키마를 어겼다: ${errText()}`)
  }

  const layers: Layer[] = []
  for (const raw of input.raw.layers) {
    const files = repairFiles(raw.files, changed, notes)
    if (files.length === 0) {
      notes.push(`레이어 "${raw.title}" 에 실제 변경 파일이 없어 뺐다`)
      continue
    }
    layers.push({
      number: raw.number,
      title: raw.title,
      rationale: raw.rationale,
      files,
      dependsOn: [...new Set(raw.dependsOn)].filter((n) => n !== raw.number),
      ...(hasDiagram(raw) ? { diagram: raw.diagram } : {}),
    })
  }

  if (layers.length === 0) {
    return synthetic(input, '레이어가 하나도 남지 않았다 (전부 실제 변경과 맞지 않았다)')
  }

  // 번호를 1..n 으로 다시 매긴다. 모델이 건너뛴 번호를 주면 `dependsOn` 이
  // 가리키는 대상이 사라진다.
  const renumbered = renumber(layers, notes)

  // **빠진 파일을 버리지 않는다.** 레이어에 없는 변경 파일이 있으면 사용자는
  // 그 파일이 리뷰되지 않았다고 생각하게 된다.
  //
  // 다만 **누구 탓인지 구분한다.** 예산을 넘어 우리가 안 보여준 파일과,
  // 보여줬는데 모델이 분류하지 않은 파일은 다른 문제다.
  const covered = new Set(renumbered.flatMap((l) => l.files.map((f) => f.path)))
  const unseen = new Set(input.unseen ?? [])
  const missing = [...changed.keys()].filter((p) => !covered.has(p))
  const notShown = missing.filter((p) => unseen.has(p))
  const notGrouped = missing.filter((p) => !unseen.has(p))

  if (notShown.length > 0) {
    renumbered.push(
      leftoverLayer(renumbered.length + 1, notShown, changed, {
        title: '보여주지 못한 변경',
        rationale:
          'diff 가 프롬프트 예산을 넘어 **이 파일들은 레이어 생성에 들어가지 않았다.** 모델이 빠뜨린 것이 아니라 우리가 안 보여준 것이다 — 내용은 확인해야 한다.',
      }),
    )
    notes.push(
      `diff 예산을 넘어 파일 ${notShown.length}개를 모델에게 보여주지 못했다: ${notShown.slice(0, 5).join(', ')}`,
    )
  }
  if (notGrouped.length > 0) {
    renumbered.push(leftoverLayer(renumbered.length + 1, notGrouped, changed))
    notes.push(
      `레이어에 빠진 파일 ${notGrouped.length}개를 "기타 변경" 레이어로 모았다: ${notGrouped.slice(0, 5).join(', ')}`,
    )
  }

  const origin: StackOrigin = notes.length === 0 ? 'generated' : 'repaired'
  return { snapshotId: input.snapshotId, layers: renumbered, origin, notes }
}

function errText(): string {
  return ajv.errorsText(validate.errors, { separator: '; ' }).slice(0, 300)
}

function hasDiagram(raw: RawLayer): raw is RawLayer & { diagram: NonNullable<Layer['diagram']> } {
  return raw.diagram !== undefined
}

/**
 * 변경 후 파일의 마지막 라인. range 상한 검사에 쓴다.
 *
 * **hunk 의 `newCount` 가 아니라 실제 라인 번호를 본다.** 삭제만 있는 hunk 는
 * `newCount` 가 0 이라 `newStart + newCount - 1` 이 시작보다 작아진다.
 */
function maxLine(f: FileDiff): number {
  let max = 0
  for (const h of f.hunks) {
    for (const l of h.lines) {
      if (l.newLine !== undefined && l.newLine > max) max = l.newLine
    }
    const end = h.newStart + Math.max(0, h.newCount - 1)
    if (h.newCount > 0 && end > max) max = end
  }
  return max
}

/**
 * 파일 목록을 실제 변경에 맞춘다.
 *
 * - 변경되지 않은 파일은 **뺀다.** 모델이 컨텍스트로 본 파일을 레이어에 넣는
 *   일이 있는데, 그러면 리뷰 스코프가 거짓말이 된다 (ADR-0020: path filter 로
 *   제외된 파일은 레이어에도 파일 카운트에도 나타나지 않는다)
 * - 파일 끝을 넘는 range 는 **자른다.** 버리면 그 구간의 요약을 잃는다
 * - `start > end` 는 뒤집는다
 */
function repairFiles(
  raw: readonly RawFile[],
  changed: ReadonlyMap<string, number>,
  notes: string[],
): LayerFile[] {
  const out: LayerFile[] = []
  for (const f of raw) {
    const path = f.path.replace(/^\.\/+/, '')
    const limit = changed.get(path)
    if (limit === undefined) {
      notes.push(`\`${path}\` 는 이 변경에 없어 레이어에서 뺐다`)
      continue
    }
    const ranges = repairRanges(f.ranges, limit, path, notes)
    if (ranges.length === 0) continue
    out.push({ path, ranges })
  }
  return out
}

function repairRanges(
  raw: readonly RawRange[],
  limit: number,
  path: string,
  notes: string[],
): Range[] {
  const out: Range[] = []
  for (const r of raw) {
    let start = Math.min(r.start, r.end)
    let end = Math.max(r.start, r.end)
    if (start !== r.start) notes.push(`\`${path}\` range ${r.start}-${r.end} 의 앞뒤를 바꿨다`)
    if (limit > 0 && end > limit) {
      notes.push(`\`${path}\` range 가 파일 끝(${limit})을 넘어 잘랐다`)
      end = limit
    }
    if (start > end) start = end
    if (end < 1) continue
    out.push({ start: Math.max(1, start), end, summary: r.summary, complexity: r.complexity })
  }
  // 시작 라인 순으로 둔다. 모델 순서에 기대면 화면이 위아래로 튄다.
  return out.sort((a, b) => a.start - b.start || a.end - b.end)
}

/** 번호를 1..n 으로. `dependsOn` 도 함께 옮긴다 */
function renumber(layers: readonly Layer[], notes: string[]): Layer[] {
  const ordered = [...layers].sort((a, b) => a.number - b.number)
  const map = new Map(ordered.map((l, i) => [l.number, i + 1]))
  const changed = ordered.some((l, i) => l.number !== i + 1)
  if (changed) notes.push('레이어 번호가 연속하지 않아 1부터 다시 매겼다')
  return ordered.map((l, i) => ({
    ...l,
    number: i + 1,
    // **가리키는 대상이 없는 의존은 버린다.** 남기면 UI 가 없는 레이어로
    // 링크를 만든다.
    dependsOn: l.dependsOn
      .map((n) => map.get(n))
      .filter((n): n is number => n !== undefined && n !== i + 1),
  }))
}

/** 어느 레이어에도 안 들어간 파일을 모은다 */
function leftoverLayer(
  number: number,
  paths: readonly string[],
  changed: ReadonlyMap<string, number>,
  label?: { title: string; rationale: string },
): Layer {
  return {
    number,
    title: label?.title ?? '기타 변경',
    rationale:
      label?.rationale ??
      '레이어 생성이 이 파일들을 분류하지 못했다. **빠뜨린 것이 아니라 묶이지 않은 것이다** — 내용은 확인해야 한다.',
    dependsOn: [],
    files: paths.map((path) => ({
      path,
      ranges: [
        {
          start: 1,
          end: Math.max(1, changed.get(path) ?? 1),
          summary: '요약이 생성되지 않았다',
          complexity: 'medium' as const,
        },
      ],
    })),
  }
}

/**
 * 생성이 실패했을 때의 대체물.
 *
 * **파일 하나짜리 레이어를 만들지 않는다** — 그러면 "레이어로 나눴다"처럼
 * 보인다. 전부를 한 레이어에 담고 불완전하다고 적는다.
 */
export function synthetic(input: BuildInput, reason: string): ChangeStack {
  return {
    snapshotId: input.snapshotId,
    origin: 'synthetic',
    notes: [reason],
    layers: [
      {
        number: 1,
        title: '전체 변경 (분류되지 않음)',
        rationale:
          '레이어 생성이 실패해 변경 전체를 한 덩이로 둔다. **내용이 불완전하다** — 결함이 없다는 뜻이 아니다.',
        dependsOn: [],
        files: input.files.map((f) => ({
          path: f.path,
          ranges: [
            {
              start: 1,
              end: Math.max(1, maxLine(f)),
              summary: '요약이 생성되지 않았다',
              complexity: 'medium' as const,
            },
          ],
        })),
      },
    ],
  }
}

/**
 * **아직 만들지 않은** 스택. 파일 목록만 있고 레이어는 열 때 만든다.
 *
 * 모든 PR 에 레이어를 미리 만들면 PR 마다 모델 세션이 하나씩 더 든다. 대부분의
 * PR 은 대시보드에서 열리지 않는다.
 */
export function deferred(input: BuildInput): ChangeStack {
  const s = synthetic(input, '레이어는 이 화면을 열 때 만든다')
  const layer = s.layers[0]
  return {
    ...s,
    origin: 'deferred',
    layers:
      layer === undefined
        ? []
        : [
            {
              ...layer,
              title: '전체 변경 (레이어를 만드는 중)',
              rationale: '레이어는 이 화면을 열 때 만든다. 만들어지면 자동으로 바뀐다.',
              files: layer.files.map((f) => ({
                ...f,
                ranges: f.ranges.map((r) => ({ ...r, summary: '아직 요약하지 않았다' })),
              })),
            },
          ],
  }
}
