import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * CSS 변수 정합.
 *
 * **정의되지 않은 `var(--x)` 는 조용히 무시된다.** 색이 안 먹거나 폰트가
 * 기본값이 되는데 빌드도 테스트도 통과한다 — 브라우저를 띄워 눈으로 봐야만
 * 드러난다.
 *
 * 실제로 `--mono`(정본은 `--font-mono`) · `--good`(정본은 `--ok`) ·
 * `--add-bg` · `--del-bg` 를 쓰고 있었고, 그중 `--mono` 는 이미 머지된 코드에
 * 들어가 있었다. 그래서 눈이 아니라 규칙으로 잡는다.
 */
const css = readFileSync(fileURLToPath(new URL('./styles.css', import.meta.url)), 'utf8')

/** `--x: …` 로 선언된 것 */
function declared(source: string): Set<string> {
  return new Set([...source.matchAll(/^\s*(--[a-z0-9-]+)\s*:/gm)].map((m) => m[1] ?? ''))
}

/** `var(--x)` 로 쓰인 것 */
function used(source: string): Map<string, number> {
  const out = new Map<string, number>()
  for (const m of source.matchAll(/var\(\s*(--[a-z0-9-]+)/g)) {
    const name = m[1] ?? ''
    out.set(name, (out.get(name) ?? 0) + 1)
  }
  return out
}

describe('CSS 변수', () => {
  it('쓰인 변수가 전부 선언돼 있다', () => {
    const have = declared(css)
    const missing = [...used(css).keys()].filter((n) => !have.has(n))
    expect(missing).toEqual([])
  })

  it('선언된 변수가 하나 이상이다 — 정규식이 깨지면 위 검사가 통과해 버린다', () => {
    // 이 검사가 없으면 `declared` 가 빈 집합을 돌려줘도(정규식 오류) 위
    // 테스트는 `missing` 이 전부가 되어 실패하겠지만, 반대로 `used` 가
    // 비면 조용히 통과한다. 양쪽을 다 확인한다.
    expect(declared(css).size).toBeGreaterThan(20)
    expect(used(css).size).toBeGreaterThan(20)
  })

  it('`var(--x, 기본값)` 형태도 선언을 요구한다', () => {
    // 기본값이 있으면 동작은 하지만, 그 기본값이 테마를 따르지 않는다.
    const have = declared(css)
    const withFallback = [...css.matchAll(/var\(\s*(--[a-z0-9-]+)\s*,/g)].map((m) => m[1] ?? '')
    expect(withFallback.filter((n) => !have.has(n))).toEqual([])
  })
})
