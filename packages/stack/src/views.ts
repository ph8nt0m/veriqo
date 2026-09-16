import type { Finding } from '@veriqo/core'
import { severityRank } from '@veriqo/core'
import {
  type AnchoredFinding,
  anchorFindings,
  type ChangeStack,
  isComplete,
  type Layer,
} from './model.js'

/**
 * primary view 4개 (ADR-0020 navigation).
 *
 * `Overview` / `Layer` / `Blast Radius` / `Architecture Impact`.
 * **전환해도 스냅샷은 바뀌지 않는다** — 같은 데이터를 다르게 읽는 것이지
 * 다시 리뷰하는 것이 아니다.
 */

export const PRIMARY_VIEWS = ['overview', 'layer', 'blast-radius', 'architecture'] as const
export type PrimaryView = (typeof PRIMARY_VIEWS)[number]

export const PRIMARY_VIEW_LABEL: Record<PrimaryView, string> = {
  overview: 'Overview',
  layer: 'Layer',
  'blast-radius': 'Blast Radius',
  architecture: 'Architecture Impact',
}

export type LayerSummary = {
  number: number
  title: string
  files: number
  ranges: number
  /** 이 레이어에 붙은 finding 수 */
  findings: number
  /** 가장 높은 severity. 없으면 undefined — **`none` 과 다르다** */
  topSeverity?: Finding['severity']
  dependsOn: number[]
}

export type Overview = {
  layers: LayerSummary[]
  totalFiles: number
  totalFindings: number
  /** 어느 레이어에도 못 붙은 finding. **숨기지 않는다** */
  unanchored: number
  /** 스택을 믿어도 되나 */
  complete: boolean
  notes: string[]
}

export function overview(stack: ChangeStack, findings: readonly Finding[]): Overview {
  const { anchored, unanchored } = anchorFindings(stack, findings)
  const byLayer = new Map<number, AnchoredFinding[]>()
  for (const a of anchored) {
    byLayer.set(a.layer, [...(byLayer.get(a.layer) ?? []), a])
  }

  const layers = stack.layers.map((l) => {
    const mine = byLayer.get(l.number) ?? []
    const top = topSeverity(mine.map((m) => m.finding))
    return {
      number: l.number,
      title: l.title,
      files: l.files.length,
      ranges: l.files.reduce((n, f) => n + f.ranges.length, 0),
      findings: mine.length,
      ...(top !== undefined ? { topSeverity: top } : {}),
      dependsOn: l.dependsOn,
    }
  })

  const paths = new Set(stack.layers.flatMap((l) => l.files.map((f) => f.path)))
  return {
    layers,
    totalFiles: paths.size,
    totalFindings: findings.length,
    unanchored: unanchored.length,
    complete: isComplete(stack),
    notes: stack.notes,
  }
}

function topSeverity(findings: readonly Finding[]): Finding['severity'] | undefined {
  let best: Finding['severity'] | undefined
  for (const f of findings) {
    if (best === undefined || severityRank(f.severity) > severityRank(best)) best = f.severity
  }
  return best
}

export type BlastNode = {
  path: string
  /** 이 파일이 속한 레이어 */
  layers: number[]
  findings: number
  /** 변경된 range 수. 넓게 퍼진 변경일수록 크다 */
  ranges: number
}

export type BlastRadius = {
  nodes: BlastNode[]
  /** 여러 레이어에 걸친 파일. **관심사가 섞였다는 신호다** */
  crossLayer: string[]
}

/**
 * Blast Radius — **무엇이 얼마나 넓게 바뀌었나.**
 *
 * 의존성 그래프가 아니다. 그것은 정적 분석이 필요하고 (ADR-0020 도 "별도
 * 프로젝트급"이라고 적었다), 여기서는 **변경 자체의 퍼짐**을 본다.
 * 지어낸 그래프를 보여주느니 실제로 아는 것만 보여준다.
 */
export function blastRadius(stack: ChangeStack, findings: readonly Finding[]): BlastRadius {
  const { anchored } = anchorFindings(stack, findings)
  const byPath = new Map<string, BlastNode>()

  for (const layer of stack.layers) {
    for (const file of layer.files) {
      const node = byPath.get(file.path) ?? { path: file.path, layers: [], findings: 0, ranges: 0 }
      if (!node.layers.includes(layer.number)) node.layers.push(layer.number)
      node.ranges += file.ranges.length
      byPath.set(file.path, node)
    }
  }
  for (const a of anchored) {
    const node = byPath.get(a.path)
    if (node !== undefined) node.findings += 1
  }

  const nodes = [...byPath.values()].sort(
    (a, b) => b.findings - a.findings || b.ranges - a.ranges || (a.path < b.path ? -1 : 1),
  )
  return { nodes, crossLayer: nodes.filter((n) => n.layers.length > 1).map((n) => n.path) }
}

export type ArchEdge = { from: number; to: number }

export type ArchitectureImpact = {
  layers: Array<{ number: number; title: string; diagram?: Layer['diagram'] }>
  /** `dependsOn` 에서 온다. **번호 순서로 추론하지 않는다** */
  edges: ArchEdge[]
  /** 다이어그램이 있는 레이어 수. 0 이면 탭은 비어 있다 */
  withDiagram: number
  /** 순환 의존. 있으면 그대로 보여준다 — 지우면 그래프가 거짓이 된다 */
  cycles: number[][]
}

/**
 * Architecture Impact — 레이어 간 의존과 다이어그램.
 *
 * **그릴 것이 없으면 비운다** (ADR-0020 정정 E). 테스트·설정·문서 변경에
 * 억지로 다이어그램을 만들면 읽는 사람의 시간을 뺏는다.
 */
export function architectureImpact(stack: ChangeStack): ArchitectureImpact {
  const layers = stack.layers.map((l) => ({
    number: l.number,
    title: l.title,
    ...(l.diagram !== undefined ? { diagram: l.diagram } : {}),
  }))
  const edges: ArchEdge[] = []
  for (const l of stack.layers) {
    for (const dep of l.dependsOn) edges.push({ from: l.number, to: dep })
  }
  return {
    layers,
    edges,
    withDiagram: layers.filter((l) => l.diagram !== undefined).length,
    cycles: findCycles(stack.layers),
  }
}

/**
 * 순환 의존을 찾는다.
 *
 * **찾아서 지우지 않고 보여준다.** 모델이 만든 그래프에 순환이 있으면 그것
 * 자체가 사용자가 알아야 할 정보다 — 조용히 간선을 끊으면 왜 그래프가
 * 이상한지 알 수 없다.
 */
export function findCycles(layers: readonly Layer[]): number[][] {
  const graph = new Map(layers.map((l) => [l.number, l.dependsOn]))
  const cycles: number[][] = []
  const seen = new Set<string>()

  const walk = (node: number, path: number[]): void => {
    const at = path.indexOf(node)
    if (at >= 0) {
      const cycle = path.slice(at)
      // 같은 순환을 회전만 다르게 여러 번 담지 않는다.
      const key = [...cycle].sort((a, b) => a - b).join(',')
      if (!seen.has(key)) {
        seen.add(key)
        cycles.push(cycle)
      }
      return
    }
    // 경로가 길어지면 멈춘다 — 레이어 수를 넘으면 반드시 순환을 지난 것이다.
    if (path.length > graph.size) return
    for (const next of graph.get(node) ?? []) walk(next, [...path, node])
  }

  for (const l of layers) walk(l.number, [])
  return cycles
}
