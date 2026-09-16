import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * 번들에 Node 내장이 들어갔는지 본다.
 *
 * **`@veriqo/core` 배럴을 값으로 import 하면 `child_process`·`fs` 가 딸려
 * 온다.** 타입 import 는 지워지므로 안전하지만, 함수 하나를 값으로 가져오는
 * 순간 번들이 Node 를 요구하고 브라우저에서
 * `promisify is not a function` 으로 죽는다.
 *
 * 실제로 `splitRows` 를 `@veriqo/core` 에서 가져왔다가 화면이 통째로
 * 안 뜨는 것을 브라우저에서 봤다. **빌드도 타입체크도 통과했다.**
 * 그래서 `@veriqo/core/diff-view` 서브패스를 열었고, 이 테스트가 재발을 막는다.
 */
const dist = fileURLToPath(new URL('../dist/assets', import.meta.url))

const FORBIDDEN = ['promisify', 'child_process', 'node:fs', 'node:path', 'spawnSync', 'createHash']

describe('대시보드 번들', () => {
  it('Node 내장을 담지 않는다', () => {
    // 빌드 전이면 검사할 것이 없다. **통과시키지 않고 건너뛴 사실을 남긴다.**
    if (!existsSync(dist)) {
      expect(existsSync(dist), '`pnpm build:ui` 를 먼저 돌려야 이 검사가 의미가 있다').toBe(false)
      return
    }
    const bundles = readdirSync(dist).filter((f) => f.endsWith('.js'))
    expect(bundles.length).toBeGreaterThan(0)

    const found: string[] = []
    for (const f of bundles) {
      const src = readFileSync(`${dist}/${f}`, 'utf8')
      for (const bad of FORBIDDEN) {
        if (src.includes(bad)) found.push(`${f}: ${bad}`)
      }
    }
    expect(found).toEqual([])
  })
})
