import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * 도움말에 적힌 명령은 **전부** 실제로 받아야 한다.
 *
 * `veriqo status` 를 새로 만들고 도움말에도 적었는데, 허용 목록(`KNOWN`)에 빠뜨려
 * "알 수 없는 커맨드"로 거부됐다. `main` 은 불러오기만 해도 실행되는 구조라, 소스를
 * 읽어 두 목록을 맞춰 본다.
 */
describe('CLI 명령 목록', () => {
  const src = readFileSync(join(__dirname, 'cli.ts'), 'utf8')

  it('도움말의 명령이 모두 허용 목록에 있다', () => {
    const usage = src.slice(src.indexOf('const USAGE'), src.indexOf('스코프 ('))
    const documented = [...usage.matchAll(/^\s+veriqo ([a-z][\w-]*)/gm)].map((m) => m[1])
    const knownBlock = src.slice(
      src.indexOf('const KNOWN = ['),
      src.indexOf(']', src.indexOf('const KNOWN = [')),
    )
    const known = [...knownBlock.matchAll(/'([a-z][\w-]*)'/g)].map((m) => m[1])
    expect(documented.length).toBeGreaterThan(5)
    const missing = [...new Set(documented)].filter((c) => !known.includes(c))
    expect(missing).toEqual([])
  })
})
