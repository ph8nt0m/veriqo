import { chmod, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { runDevin, SALVAGE_MIN_CHARS } from './devin.js'
import type { ProviderEvent } from './events.js'

/**
 * 답(JSON) 없이 끝난 세션의 **말을 옮겨 적어 건진다.**
 *
 * 실측 (2026-09-22): 하루 실패 7건 중 2건이 이것이었다. 세션은 19.3분·5.2분
 * 동안 탐색을 다 해 놓고 마지막에 JSON 없이 말로 끝냈고, 우리는 그 세션을
 * **통째로 다시 돌렸다** — 두 번째도 같은 식으로 끝나 리뷰가 실패했다. 조사는
 * 이미 끝났으니 모자란 형식만 가벼운 모델에게 시킨다.
 */

/** 긴 말을 내고 JSON 은 내지 않는다 — 실패했던 세션과 같은 모양 */
const PROSE = `변경된 코드와 호출자를 확인한다. 남아있는 참조와 계약 파일을 우선 본다.${'가'.repeat(SALVAGE_MIN_CHARS)}`

/**
 * 모델 이름에 따라 다르게 답하는 가짜 devin.
 *
 * `--model` 이 `max` 면 말만 하고, `high`(옮겨 적기용 가벼운 모델)면 JSON 을 낸다.
 * 부른 모델과 프롬프트 파일을 남겨 두고 검사한다.
 */
async function fakeDevin(dir: string): Promise<string> {
  const exe = join(dir, 'devin')
  await writeFile(
    exe,
    [
      '#!/bin/sh',
      'model=""',
      'file=""',
      'while [ $# -gt 0 ]; do',
      '  case "$1" in',
      '    --model) model="$2"; shift 2 ;;',
      '    --prompt-file) file="$2"; shift 2 ;;',
      '    *) shift ;;',
      '  esac',
      'done',
      `echo "$model" >> '${dir}/models'`,
      `cat "$file" >> '${dir}/prompts'`,
      'case "$model" in',
      `  *high*) echo '{"findings":[{"file":"a.ts"}]}' ;;`,
      `  *) printf '%s\\n' "${PROSE}" ;;`,
      'esac',
      '',
    ].join('\n'),
  )
  await chmod(exe, 0o755)
  return exe
}

const collect = async (h: ReturnType<typeof runDevin>): Promise<ProviderEvent[]> => {
  const out: ProviderEvent[] = []
  for await (const e of h.events) out.push(e)
  return out
}

const lines = async (dir: string, name: string): Promise<string[]> =>
  (await readFile(join(dir, name), 'utf8')).trim().split('\n')

describe('답 없이 끝난 세션의 말을 옮겨 건진다', () => {
  it('세션을 다시 돌리지 않고 가벼운 모델로 옮긴다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-salvage-'))
    const exe = await fakeDevin(dir)
    const events = await collect(
      runDevin('리뷰하라', {
        cwd: dir,
        model: 'swe-2-max',
        salvageModel: 'swe-2-high',
        jsonSchema: { type: 'object' },
        executable: exe,
      }),
    )

    const result = events.find((e) => e.type === 'result')
    expect(result?.type === 'result' && result.isError).toBe(false)
    expect(result?.type === 'result' ? result.structuredOutput : undefined).toEqual({
      findings: [{ file: 'a.ts' }],
    })

    // 본 모델은 **한 번만** 돌았다. 19분짜리 세션을 다시 돌리지 않는 것이 요점이다.
    expect(await lines(dir, 'models')).toEqual(['swe-2-max', 'swe-2-high'])
  })

  it('건졌다는 것을 남긴다 — 조용히 건지지 않는다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-salvage-'))
    const exe = await fakeDevin(dir)
    const events = await collect(
      runDevin('리뷰하라', {
        cwd: dir,
        model: 'swe-2-max',
        salvageModel: 'swe-2-high',
        jsonSchema: { type: 'object' },
        executable: exe,
      }),
    )
    const said = events.filter((e) => e.type === 'text').map((e) => (e as { text: string }).text)
    expect(said.join(' ')).toContain('옮겨 건졌다')
  })

  it('옮기는 세션에는 조사하지 말라고 못 박는다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-salvage-'))
    const exe = await fakeDevin(dir)
    await collect(
      runDevin('리뷰하라', {
        cwd: dir,
        model: 'swe-2-max',
        salvageModel: 'swe-2-high',
        jsonSchema: { type: 'object' },
        executable: exe,
      }),
    )
    const prompts = await readFile(join(dir, 'prompts'), 'utf8')
    expect(prompts).toContain('도구를 쓰지 마라')
    // 앞선 세션이 한 말이 그대로 실린다 — 옮길 원본이다.
    expect(prompts).toContain('남아있는 참조와 계약 파일을 우선 본다')
  })

  it('옮길 모델이 없으면 예전대로 세션을 다시 돌린다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-salvage-'))
    const exe = await fakeDevin(dir)
    await expect(
      collect(
        runDevin('리뷰하라', {
          cwd: dir,
          model: 'swe-2-max',
          jsonSchema: { type: 'object' },
          executable: exe,
        }),
      ),
    ).rejects.toThrow('2번 물었다')
    expect(await lines(dir, 'models')).toEqual(['swe-2-max', 'swe-2-max'])
  })
})
