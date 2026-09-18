import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { FileDiff } from '../diff/parse.js'
import { numberLines, readFullFiles } from './full-files.js'

const diff = (path: string, over: Partial<FileDiff> = {}): FileDiff => ({
  path,
  kind: 'modified',
  binary: false,
  hunks: [],
  ...over,
})

/**
 * 에이전트 프로바이더는 diff 만 받으면 나머지를 툴로 하나씩 연다. 툴 한 번이 모델
 * 응답 한 번이라, 30분 걸린 리뷰가 툴을 22~36번 불렀다.
 */
describe('바뀐 파일의 전문', () => {
  it('줄 번호를 붙인다 — 위치를 정확히 짚어야 한다', () => {
    expect(numberLines('a\nb\n')).toBe('    1 | a\n    2 | b')
  })

  it('락파일·생성물·지운 파일·바이너리는 싣지 않는다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-full-'))
    await mkdir(join(dir, 'dist'), { recursive: true })
    for (const f of ['src.ts', 'pnpm-lock.yaml', 'dist/out.js', 'img.png']) {
      await writeFile(join(dir, f), 'x\n')
    }
    const got = await readFullFiles(dir, [
      diff('src.ts'),
      diff('pnpm-lock.yaml'),
      diff('dist/out.js'),
      diff('img.png', { binary: true }),
      diff('gone.ts', { kind: 'deleted' }),
    ])
    expect([...got.keys()]).toEqual(['src.ts'])
  })

  it('예산을 넘는 파일은 건너뛴다 — 그 파일은 모델이 필요하면 툴로 연다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-full-'))
    await writeFile(join(dir, 'big.ts'), 'x'.repeat(100))
    await writeFile(join(dir, 'a.ts'), 'x'.repeat(30))
    await writeFile(join(dir, 'b.ts'), 'x'.repeat(30))
    const got = await readFullFiles(dir, [diff('big.ts'), diff('a.ts'), diff('b.ts')], {
      perFile: 50,
      budget: 40,
    })
    // big 은 파일 상한을, b 는 전체 예산을 넘었다.
    expect([...got.keys()]).toEqual(['a.ts'])
  })

  it('입력과 같은 규칙으로 가린다 — 전문도 모델로 나간다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-full-'))
    const key = `sk-or-v1-${'a1'.repeat(32)}`
    await writeFile(join(dir, 'conf.ts'), `export const k = '${key}'\n`)
    const got = await readFullFiles(dir, [diff('conf.ts')])
    expect(got.get('conf.ts')).not.toContain(key)
    expect(got.get('conf.ts')).toContain('REDACTED')
  })
})
