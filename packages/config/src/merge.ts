/**
 * 계층 병합 + 출처 추적 (ADR-0006).
 *
 * 타입별 규칙 — CodeRabbit 문서의 표를 그대로 구현한다:
 *   Objects  deep merge: 각 중첩 레벨에서 child가 parent를 오버라이드
 *   Arrays   child 항목 먼저, 그 다음 unique parent 항목 append.
 *            중복 제거 키: path, label, name, id, key (프리미티브는 값 자체)
 *   Scalars  단순 오버라이드: 정의된 child 값이 이김
 */

/** 배열 항목의 안정적 식별 키. CodeRabbit이 명시한 순서를 지킨다. */
const DEDUP_KEYS = ['path', 'label', 'name', 'id', 'key'] as const

export type Json = string | number | boolean | null | Json[] | { [k: string]: Json }
type JsonObject = { [k: string]: Json }

/** 점 표기 경로에서 그 값을 공급한 레이어 이름으로의 매핑 */
export type Provenance = Map<string, string>

export const DEFAULTS_LAYER = '스키마 기본값'

export type Layer = {
  /** `@veriqo configuration`이 표시하는 출처 라벨 */
  name: string
  value: unknown
  /**
   * true면 inheritance 체인이 해석된 뒤 마지막 레이어로 적용된다.
   * global overrides 전용 (ADR-0006 우선순위 0~1).
   */
  globalOverride?: boolean
}

const isPlainObject = (v: unknown): v is JsonObject =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/** 배열 항목의 dedup 식별자. 없으면 undefined (병합 시 항상 unique 취급). */
function itemKey(item: Json): string | undefined {
  if (!isPlainObject(item)) {
    // 프리미티브 배열(path_filters 등)은 값 자체로 중복 제거
    return `@value:${JSON.stringify(item)}`
  }
  for (const k of DEDUP_KEYS) {
    const v = item[k]
    if (typeof v === 'string' || typeof v === 'number') return `${k}:${String(v)}`
  }
  return undefined
}

type MergeCtx = { prov: Provenance; childName: string; parentName: string }

function mergeValue(
  child: Json | undefined,
  parent: Json | undefined,
  path: string,
  ctx: MergeCtx,
): Json | undefined {
  // child에 정의가 없으면 parent를 그대로 쓴다 (출처도 parent)
  if (child === undefined) {
    if (parent !== undefined) markLeaves(parent, path, ctx.parentName, ctx.prov)
    return parent
  }
  if (parent === undefined) {
    markLeaves(child, path, ctx.childName, ctx.prov)
    return child
  }

  if (isPlainObject(child) && isPlainObject(parent)) {
    const out: JsonObject = {}
    for (const k of new Set([...Object.keys(child), ...Object.keys(parent)])) {
      const p = path ? `${path}.${k}` : k
      const merged = mergeValue(child[k], parent[k], p, ctx)
      if (merged !== undefined) out[k] = merged
    }
    return out
  }

  if (Array.isArray(child) && Array.isArray(parent)) {
    // child 항목 먼저, 그 다음 키가 겹치지 않는 parent 항목만 append
    const seen = new Set<string>()
    for (const it of child) {
      const k = itemKey(it)
      if (k !== undefined) seen.add(k)
    }
    const appended = parent.filter((it) => {
      const k = itemKey(it)
      return k === undefined ? true : !seen.has(k)
    })
    ctx.prov.set(path, appended.length > 0 ? `${ctx.childName} + ${ctx.parentName}` : ctx.childName)
    return [...child, ...appended]
  }

  // 스칼라 또는 타입 불일치면 child 승
  ctx.prov.set(path, ctx.childName)
  return child
}

/** 값의 모든 리프 경로에 출처를 기록한다. */
function markLeaves(v: Json | undefined, path: string, name: string, prov: Provenance): void {
  if (v === undefined) return
  if (isPlainObject(v)) {
    for (const [k, child] of Object.entries(v)) {
      markLeaves(child, path ? `${path}.${k}` : k, name, prov)
    }
    return
  }
  prov.set(path, name)
}

/** 두 레이어를 병합한다. child가 높은 우선순위다. */
export function mergeLayer(
  child: Layer,
  parent: Layer,
  prov: Provenance = new Map(),
): { value: Json; provenance: Provenance } {
  const ctx: MergeCtx = { prov, childName: child.name, parentName: parent.name }
  const merged = mergeValue(child.value as Json, parent.value as Json, '', ctx)
  return { value: (merged ?? {}) as Json, provenance: prov }
}

/**
 * 우선순위 순(높은 것 먼저)으로 주어진 레이어들을 접는다.
 * globalOverride 레이어는 나머지가 전부 해석된 뒤 마지막에 적용된다 — 모든 층을 이긴다.
 */
export function mergeLayers(layers: readonly Layer[]): { value: Json; provenance: Provenance } {
  const overrides = layers.filter((l) => l.globalOverride)
  const chain = layers.filter((l) => !l.globalOverride)
  const prov: Provenance = new Map()

  // 낮은 우선순위부터 접어 올린다: acc가 parent, 다음(더 높은) 레이어가 child.
  let acc: Layer | undefined
  for (const layer of [...chain].reverse()) {
    if (acc === undefined) {
      acc = layer
      markLeaves(layer.value as Json, '', layer.name, prov)
      continue
    }
    const { value } = mergeLayer(layer, acc, prov)
    acc = { name: layer.name, value }
  }
  let result: Layer = acc ?? { name: '(빈 설정)', value: {} }

  // global override는 우선순위 높은 것이 뒤에 적용되도록 역순으로 접는다.
  for (const ov of [...overrides].reverse()) {
    const { value } = mergeLayer(ov, result, prov)
    result = { name: ov.name, value }
  }
  return { value: result.value as Json, provenance: prov }
}

/**
 * inheritance 체인을 해석한다 (ADR-0006).
 * 각 레벨이 `inheritance: true`면 부모와 머지하고, false이거나 미설정인 첫 레벨에서 중단한다.
 * forceInheritance(global override의 `inheritance: true`)면 각 레벨의 자기 플래그를 무시하고
 * 전체 체인을 머지한다. 어떤 리포도 opt out 할 수 없다.
 *
 * 스키마 기본값 레이어(DEFAULTS_LAYER)는 체인이 중단돼도 항상 최하위로 남는다 (우선순위 7).
 */
export function resolveInheritanceChain(
  layers: readonly Layer[],
  opts: { forceInheritance?: boolean } = {},
): Layer[] {
  const overrides = layers.filter((l) => l.globalOverride)
  const chain = layers.filter((l) => !l.globalOverride)
  if (opts.forceInheritance) return [...overrides, ...chain]

  const kept: Layer[] = []
  for (const layer of chain) {
    kept.push(layer)
    if (layer.name === DEFAULTS_LAYER) break
    const inherits = isPlainObject(layer.value) && layer.value.inheritance === true
    if (!inherits) break
  }
  const defaults = chain.find((l) => l.name === DEFAULTS_LAYER)
  if (defaults !== undefined && !kept.includes(defaults)) kept.push(defaults)
  return [...overrides, ...kept]
}
