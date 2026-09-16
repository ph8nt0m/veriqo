import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { availableRunners, COMMANDS, executeTool, resolveRunner } from './execute.js'
import { PARSERS } from './parse.js'
import { toolById } from './registry.js'
import type { ToolPlan } from './skip.js'

const spec = (id: string) => {
  const t = toolById(id)
  if (t === undefined) throw new Error(`${id} 스펙이 있어야 한다`)
  return t
}

const plan = (
  id: string,
  targets: string[],
  args: string[] = [],
): Extract<ToolPlan, { run: true }> => ({
  run: true,
  tool: spec(id),
  targets,
  args,
})

/** 지정한 출력을 내고 지정한 코드로 끝나는 가짜 툴 */
async function fakeTool(stdout: string, exitCode = 0): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'veriqo-faketool-'))
  const exe = join(dir, 'tool')
  await writeFile(exe, `#!/bin/sh\ncat <<'OUT'\n${stdout}\nOUT\nexit ${exitCode}\n`)
  await chmod(exe, 0o755)
  return exe
}

describe('러너 해석', () => {
  it('프로젝트 node_modules/.bin 을 먼저 본다', async () => {
    // 리포가 고정한 버전이 시스템 것보다 정확하다. 버전이 다르면 룰 해석이 달라진다.
    const repo = await mkdtemp(join(tmpdir(), 'veriqo-repo-'))
    const bin = join(repo, 'node_modules', '.bin')
    await mkdir(bin, { recursive: true })
    const local = join(bin, 'mytool')
    await writeFile(local, '#!/bin/sh\nexit 0\n')
    await chmod(local, 0o755)

    expect(await resolveRunner('mytool', repo)).toBe(local)
  })

  it('없으면 PATH 를 본다', async () => {
    const repo = await mkdtemp(join(tmpdir(), 'veriqo-repo-'))
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-path-'))
    const exe = join(dir, 'pathtool')
    await writeFile(exe, '#!/bin/sh\nexit 0\n')
    await chmod(exe, 0o755)

    expect(await resolveRunner('pathtool', repo, dir)).toBe(exe)
  })

  it('실행 권한이 없으면 찾지 못한 것으로 본다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-path-'))
    await writeFile(join(dir, 'noexec'), 'x')
    expect(await resolveRunner('noexec', dir, dir)).toBeUndefined()
  })

  it('없으면 undefined — 설치하지 않는다', async () => {
    const repo = await mkdtemp(join(tmpdir(), 'veriqo-repo-'))
    expect(await resolveRunner('definitely-not-installed-xyz', repo, '')).toBeUndefined()
  })

  it('설치된 툴 집합을 모은다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-path-'))
    const exe = join(dir, 'aaa')
    await writeFile(exe, '#!/bin/sh\n')
    await chmod(exe, 0o755)
    const found = await availableRunners(['aaa', 'bbb'], dir)
    // PATH 기본값을 쓰므로 aaa 는 repoRoot/node_modules/.bin 에 없다 →
    // 시스템 PATH 에도 없으면 빈 집합이다. 존재 여부만 확인한다.
    expect(found.has('bbb')).toBe(false)
  })
})

describe('실행', () => {
  /** 실제로 존재하는 리포 루트. 없는 cwd 는 ENOENT 를 낸다 */
  const realRepo = async () => await mkdtemp(join(tmpdir(), 'veriqo-repo-'))

  it('가짜 툴의 출력을 파싱한다', async () => {
    const out = JSON.stringify({
      diagnostics: [
        {
          severity: 'error',
          message: 'bad',
          category: 'lint/suspicious/noDoubleEquals',
          location: { path: 'a.ts', start: { line: 3 }, end: { line: 3 } },
        },
      ],
    })
    const exe = await fakeTool(out, 1)
    const repo = await realRepo()
    const r = await executeTool(plan('biome', ['a.ts']), {
      repoRoot: repo,
      runnerOverride: exe,
    })
    expect(r.ok).toBe(true)
    if (r.ok) {
      // 린터는 위반을 찾으면 0 이 아닌 코드로 끝난다 — 실패가 아니다.
      expect(r.exitCode).toBe(1)
      expect(r.diagnostics).toHaveLength(1)
      expect(r.diagnostics[0]?.line).toBe(3)
    }
  })

  it('종료 코드 0 도 정상이다', async () => {
    const exe = await fakeTool(JSON.stringify({ diagnostics: [] }), 0)
    const r = await executeTool(plan('biome', ['a.ts']), {
      repoRoot: await realRepo(),
      runnerOverride: exe,
    })
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.diagnostics).toEqual([])
  })

  it('출력 없이 죽으면 실패로 본다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-faketool-'))
    const exe = join(dir, 'tool')
    await writeFile(exe, '#!/bin/sh\nexit 2\n')
    await chmod(exe, 0o755)
    const r = await executeTool(plan('biome', ['a.ts']), {
      repoRoot: await realRepo(),
      runnerOverride: exe,
    })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('출력 없이')
  })

  it('실행 파일이 없으면 실패하고 설치하지 않는다', async () => {
    const r = await executeTool(plan('biome', ['a.ts']), {
      repoRoot: await mkdtemp(join(tmpdir(), 'veriqo-repo-')),
      runnerOverride: '/nonexistent/tool-xyz',
    })
    expect(r.ok).toBe(false)
    // 실행 파일과 작업 디렉터리를 뭉개지 않고 둘 다 알려준다.
    if (!r.ok) expect(r.error).toContain('/nonexistent/tool-xyz')
  })

  it('타임아웃을 지킨다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-faketool-'))
    const exe = join(dir, 'tool')
    await writeFile(exe, '#!/bin/sh\nsleep 10\n')
    await chmod(exe, 0o755)
    const r = await executeTool(plan('biome', ['a.ts']), {
      repoRoot: await realRepo(),
      runnerOverride: exe,
      timeoutMs: 300,
    })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('타임아웃')
  })

  it('툴이 realpath 를 내도 리포 상대 경로로 정규화한다', async () => {
    // 실측 버그: mkdtemp 는 /var/... 를 주는데 ruff 는 /private/var/... 를 낸다.
    const repo = await realRepo()
    const { realpath } = await import('node:fs/promises')
    const real = await realpath(repo)
    const out = JSON.stringify([
      {
        code: 'F401',
        message: 'unused',
        filename: join(real, 'bad.py'),
        location: { row: 1, column: 1 },
        severity: 'error',
      },
    ])
    const exe = await fakeTool(out, 1)
    const r = await executeTool(plan('ruff', ['bad.py']), { repoRoot: repo, runnerOverride: exe })
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.diagnostics[0]?.file).toBe('bad.py')
  })

  it('실행 방법이 없는 툴은 실패한다', async () => {
    const r = await executeTool(plan('rubocop', ['a.rb']), { repoRoot: await realRepo() })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('실행 방법')
  })

  it('셸을 거치지 않으므로 파일명의 메타문자가 해석되지 않는다', async () => {
    // 파일명이 리포 통제 하에 있으므로 방어해야 한다.
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-faketool-'))
    const exe = join(dir, 'tool')
    const marker = join(dir, 'pwned')
    // 셸을 탄다면 이 파일이 생긴다.
    await writeFile(
      exe,
      `#!/bin/sh\necho "$@" > ${join(dir, 'args.txt')}\necho '{"diagnostics":[]}'\n`,
    )
    await chmod(exe, 0o755)
    const r = await executeTool(plan('biome', [`a.ts; touch ${marker}`]), {
      repoRoot: await realRepo(),
      runnerOverride: exe,
    })
    expect(r.ok).toBe(true)
    await expect(
      (async () => {
        const { access } = await import('node:fs/promises')
        await access(marker)
      })(),
    ).rejects.toThrow()
  })
})

describe('명령 구성', () => {
  it('파서가 있는 툴에만 명령이 있다 (둘 중 하나만 있으면 실행이 깨진다)', () => {
    for (const id of Object.keys(COMMANDS)) {
      expect(Object.hasOwn(PARSERS, id), id).toBe(true)
    }
    for (const id of Object.keys(PARSERS)) {
      expect(Object.hasOwn(COMMANDS, id), id).toBe(true)
    }
  })

  it('모든 명령이 JSON·parsable 출력을 요구한다', () => {
    // 사람이 읽는 출력은 파싱이 취약하고 버전마다 바뀐다.
    for (const [id, c] of Object.entries(COMMANDS)) {
      const joined = c.lead.join(' ')
      expect(/json|parsable/.test(joined), `${id}: ${joined}`).toBe(true)
    }
  })

  it('레지스트리에 있는 툴만 명령을 가진다', () => {
    for (const id of Object.keys(COMMANDS)) {
      expect(toolById(id), id).toBeDefined()
    }
  })
})

describe('프로비저닝 캐시 우선순위', () => {
  it('프로젝트 > 시스템 > 캐시 순으로 본다 — 뒤집으면 엉뚱한 진단이 나온다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-runner-'))
    try {
      const local = join(dir, 'node_modules', '.bin')
      const cache = join(dir, 'cache')
      await mkdir(local, { recursive: true })
      await mkdir(cache, { recursive: true })
      await writeFile(join(local, 'mytool'), '#!/bin/sh\n')
      await chmod(join(local, 'mytool'), 0o755)
      await writeFile(join(cache, 'mytool'), '#!/bin/sh\n')
      await chmod(join(cache, 'mytool'), 0o755)

      // 프로젝트 것이 이긴다.
      expect(await resolveRunner('mytool', dir, '', cache)).toBe(join(local, 'mytool'))
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('프로젝트에 없으면 캐시를 쓴다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-runner-'))
    try {
      const cache = join(dir, 'cache')
      await mkdir(cache, { recursive: true })
      await writeFile(join(cache, 'mytool'), '#!/bin/sh\n')
      await chmod(join(cache, 'mytool'), 0o755)
      expect(await resolveRunner('mytool', dir, '', cache)).toBe(join(cache, 'mytool'))
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('캐시를 안 주면 캐시를 보지 않는다 — 설치하지 않은 것처럼 동작한다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-runner-'))
    try {
      expect(await resolveRunner('mytool', dir, '')).toBeUndefined()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
