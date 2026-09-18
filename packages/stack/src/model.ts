import type { Finding } from '@veriqo/core'

/**
 * Change Stack 3계층 — 레이어 > 파일 > **range** (ADR-0020).
 *
 * range 가 핵심이다. 문서 표현으로 *"the range is the level that makes the
 * rest work"* — 요약·finding·리뷰 앵커가 **파일이 아니라 range 에 붙는다.**
 * 그래야 (a) 요약을 해당 라인 옆에 두고 (b) finding 에서 코드로 점프하고
 * (c) 세 번 푸시한 뒤에도 그 finding 이 아직 열려 있는지 판정할 수 있다.
 *
 * 파일 단위로 붙이면 셋 다 안 된다 — 500줄짜리 파일의 "요약"은 아무것도
 * 가리키지 않는다.
 */

/** 소스 라인 스팬. 1-indexed, 양끝 포함 */
export type Range = {
  start: number
  end: number
  /** 이 구간이 무엇을 하나. 한 문장 */
  summary: string
  /**
   * 코드 복잡도. 저복잡도 요약 접기의 입력이다 (ADR-0020).
   * severity 와 무관하다 — 단순한 코드에도 critical 결함이 있을 수 있다.
   */
  complexity: RangeComplexity
}

export const RANGE_COMPLEXITY = ['low', 'medium', 'high'] as const
export type RangeComplexity = (typeof RANGE_COMPLEXITY)[number]

export type LayerFile = {
  path: string
  ranges: Range[]
}

export type Layer = {
  /**
   * 1부터. **"누군가 이 변경을 설명할 순서"** 다.
   *
   * 커밋 순서도 diff 순서도 아니다. 그리고 **번호로 의존을 추론하지 않는다** —
   * 2번이 1번에 의존한다는 보장이 없으므로 `dependsOn` 에 따로 적는다.
   */
  number: number
  title: string
  /** 왜 이것들이 한 레이어인가. 사용자가 그룹화를 납득할 수 있어야 한다 */
  rationale: string
  files: LayerFile[]
  /** 의존하는 레이어 번호. **번호 순서로 추론하지 않는다** */
  dependsOn: number[]
  /** 이 레이어의 다이어그램. 그릴 것이 없으면 없다 — 시시한 것을 만들지 않는다 */
  diagram?: Diagram
}

/**
 * 다이어그램 종류 (ADR-0020 정정 E).
 *
 * **변경 성격이 종류를 정한다.** 전부 sequence 로 그리면 스키마 변경에
 * 의미 없는 화살표가 나온다.
 */
export const DIAGRAM_KINDS = ['class', 'sequence', 'flowchart', 'state', 'er'] as const
export type DiagramKind = (typeof DIAGRAM_KINDS)[number]

export type Diagram = {
  kind: DiagramKind
  /** Mermaid 소스 */
  mermaid: string
}

/**
 * 스택 생성 경로 (ADR-0020).
 *
 * **`synthetic` 을 정상으로 취급하지 않는다.** 생성이 누락됐을 때 만든
 * 대체물이고, 내용을 "finding 없음"이 아니라 **불완전**으로 읽어야 한다.
 */
/**
 * `deferred` — **아직 만들지 않았다.** 모든 PR 에 미리 만들면 PR 마다 모델 세션이
 * 하나씩 더 든다. 대시보드에서 열 때 만든다.
 */
export const STACK_ORIGINS = ['generated', 'repaired', 'synthetic', 'deferred'] as const
export type StackOrigin = (typeof STACK_ORIGINS)[number]

export type ChangeStack = {
  /** 스냅샷 id. `patchId` 를 쓴다 */
  snapshotId: string
  layers: Layer[]
  origin: StackOrigin
  /** 복구·대체가 일어났으면 무엇을 했는지. 사용자에게 보여 준다 */
  notes: string[]
}

/** 생성 경로를 사람이 읽는 라벨로. **불완전을 숨기지 않는다** */
export function originLabel(origin: StackOrigin): string {
  switch (origin) {
    case 'generated':
      return '정상 생성'
    case 'repaired':
      return '생성 후 복구됨'
    case 'synthetic':
      return '⚠️ 합성 — 생성이 누락되어 대체했다. 내용이 불완전하다'
    case 'deferred':
      return '레이어를 지금 만드는 중이다 — 1~3분 뒤 자동으로 바뀐다'
  }
}

/** 이 스택을 믿고 "결함 없음"이라고 말해도 되나 */
export function isComplete(stack: ChangeStack): boolean {
  return stack.origin !== 'synthetic' && stack.origin !== 'deferred'
}

export type AnchoredFinding = {
  finding: Finding
  layer: number
  path: string
  /** 붙은 range. 없으면 파일에만 붙었다 */
  range?: Range
}

/**
 * finding 을 range 에 붙인다.
 *
 * **겹치는 range 가 없으면 파일에 붙인다.** 버리지 않는 것이 중요하다 —
 * 레이어 생성이 어떤 라인을 빠뜨렸다고 해서 그 결함이 사라지는 것은 아니다.
 * 파일도 못 찾으면 `unanchored` 로 돌려준다.
 */
export function anchorFindings(
  stack: ChangeStack,
  findings: readonly Finding[],
): { anchored: AnchoredFinding[]; unanchored: Finding[] } {
  const anchored: AnchoredFinding[] = []
  const unanchored: Finding[] = []

  for (const f of findings) {
    const hit = locate(stack, f)
    if (hit === undefined) {
      unanchored.push(f)
      continue
    }
    anchored.push(hit)
  }
  return { anchored, unanchored }
}

function locate(stack: ChangeStack, f: Finding): AnchoredFinding | undefined {
  let fileOnly: AnchoredFinding | undefined
  for (const layer of stack.layers) {
    for (const file of layer.files) {
      if (file.path !== f.file) continue
      // 가장 **좁은** 겹침을 고른다. 넓은 range 가 이기면 요약이 결함과
      // 상관없는 구간을 가리킨다.
      let best: Range | undefined
      for (const r of file.ranges) {
        if (r.end < f.lineStart || r.start > f.lineEnd) continue
        if (best === undefined || r.end - r.start < best.end - best.start) best = r
      }
      if (best !== undefined)
        return { finding: f, layer: layer.number, path: file.path, range: best }
      fileOnly ??= { finding: f, layer: layer.number, path: file.path }
    }
  }
  return fileOnly
}

/** 레이어가 건드린 파일 수. 좌측 레일이 쓴다 */
export function fileCount(layer: Layer): number {
  return layer.files.length
}

/** 스택 전체의 파일 경로. 중복 없이, 레이어 순서대로 */
export function allPaths(stack: ChangeStack): string[] {
  const out: string[] = []
  for (const l of stack.layers) {
    for (const f of l.files) {
      if (!out.includes(f.path)) out.push(f.path)
    }
  }
  return out
}
