/**
 * `@veriqo configuration override` — PR 설명의 YAML 펜스로 이 PR 만 설정을 덮는다.
 *
 * **허용 키는 둘뿐이고, 다른 키가 하나라도 있으면 전체를 거부한다.**
 * 비직관적이지만 CodeRabbit 이 그렇게 하고, 이유가 있다: 일부만 적용하면
 * 사용자가 어느 설정으로 리뷰가 돌았는지 알 수 없다. 거부하면서 **어느 키가
 * 지원되지 않는지 이름을 대야** 고칠 수 있다 (ADR-0016).
 */

export const ALLOWED_OVERRIDE_KEYS: readonly string[] = [
  'reviews.review_details',
  'knowledge_base.code_guidelines.filePatterns',
]

export type OverrideResult =
  | { ok: true; keys: string[]; yaml: string }
  | { ok: false; reason: string; unsupported: string[] }

/**
 * 본문에서 YAML 펜스를 꺼낸다.
 *
 * 파서는 펜스 밖을 보지 않는다 — 설명에 있는 다른 YAML 예시를 설정으로 읽으면
 * 리뷰가 엉뚱한 설정으로 돈다.
 */
export function extractYamlFence(text: string): string | undefined {
  const m = /```(?:ya?ml)?\s*\n([\s\S]*?)```/.exec(text)
  return m?.[1]
}

/**
 * YAML 의 **최상위부터 잎까지** 점 경로를 모은다.
 *
 * 전체 파서를 쓰지 않는다 — 여기서 필요한 것은 "어떤 키가 있나"뿐이고,
 * 값을 해석하는 것은 설정 로더의 일이다. 들여쓰기만 보고 경로를 만든다.
 *
 * 리스트 항목(`- `)은 경로를 만들지 않는다. `filePatterns` 아래의 항목들이
 * 각각 키로 잡히면 허용 검사가 헛돈다.
 */
export function yamlKeyPaths(yaml: string): string[] {
  const stack: Array<{ indent: number; key: string }> = []
  const leaves = new Set<string>()
  const parents = new Set<string>()

  for (const raw of yaml.split('\n')) {
    if (raw.trim() === '' || /^\s*#/.test(raw)) continue
    if (/^\s*-\s/.test(raw)) continue
    const m = /^(\s*)([^\s:#][^:#]*?)\s*:(.*)$/.exec(raw)
    if (m === null) continue
    const indent = (m[1] ?? '').length
    const key = (m[2] ?? '').trim()
    const after = (m[3] ?? '').trim()

    while (stack.length > 0 && (stack.at(-1)?.indent ?? 0) >= indent) stack.pop()
    const path = [...stack.map((s) => s.key), key].join('.')
    // 값이 비어 있으면 아래에 자식이 온다는 뜻이다.
    if (after === '') {
      stack.push({ indent, key })
      parents.add(path)
    }
    leaves.add(path)
  }

  // 부모 경로는 그 자체로 키지만, 자식이 있으면 잎이 아니다.
  return [...leaves].filter((p) => !parents.has(p) || !hasChild(p, leaves)).sort()
}

function hasChild(path: string, all: ReadonlySet<string>): boolean {
  for (const p of all) if (p !== path && p.startsWith(`${path}.`)) return true
  return false
}

/**
 * 허용 키만 들어 있는지 검사한다.
 *
 * 허용 키의 **하위 경로도 허용한다** — `reviews.review_details` 가 객체면 그
 * 아래 키들이 잎으로 잡히는데, 그걸 거부하면 허용 키를 쓸 수 없다.
 */
export function validateOverride(yaml: string): OverrideResult {
  const keys = yamlKeyPaths(yaml)
  if (keys.length === 0) {
    return { ok: false, reason: 'YAML 이 비어 있다', unsupported: [] }
  }
  const unsupported = keys.filter(
    (k) => !ALLOWED_OVERRIDE_KEYS.some((a) => k === a || k.startsWith(`${a}.`)),
  )
  if (unsupported.length > 0) {
    return {
      ok: false,
      // **일부만 적용하지 않는다.** 어느 설정으로 리뷰가 돌았는지 알 수 없게 된다.
      reason: '지원하지 않는 키가 있어 오버라이드 전체를 적용하지 않았다',
      unsupported,
    }
  }
  return { ok: true, keys, yaml }
}

/** 사용자에게 돌려줄 거부 안내. 어느 키가 문제인지 반드시 댄다 */
export function overrideRejectionMessage(result: Extract<OverrideResult, { ok: false }>): string {
  const lines = [result.reason]
  if (result.unsupported.length > 0) {
    lines.push('', '지원하지 않는 키:')
    for (const k of result.unsupported) lines.push(`- \`${k}\``)
  }
  lines.push('', '허용되는 키는 둘뿐이다:')
  for (const k of ALLOWED_OVERRIDE_KEYS) lines.push(`- \`${k}\``)
  return lines.join('\n')
}
