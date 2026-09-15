import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  commitChanges,
  currentBranch,
  ensureCleanStart,
  planBranch,
  workingTree,
} from './deliver.js'
import { detectBuildCommand, verifyBuild } from './verify.js'

const run = promisify(execFile)
let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'veriqo-deliver-'))
  await run('git', ['init', '-b', 'main'], { cwd: dir })
  await run('git', ['config', 'user.email', 't@t'], { cwd: dir })
  await run('git', ['config', 'user.name', 't'], { cwd: dir })
  await writeFile(join(dir, 'a.txt'), 'one\n')
  await run('git', ['add', '-A'], { cwd: dir })
  await run('git', ['commit', '-m', 'init'], { cwd: dir })
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('워킹 트리', () => {
  it('깨끗하면 비어 있다', async () => {
    expect((await workingTree({ repoRoot: dir })).changed).toEqual([])
  })

  it('추적되지 않은 파일도 센다', async () => {
    await writeFile(join(dir, 'new.txt'), 'x')
    expect((await workingTree({ repoRoot: dir })).changed).toContain('new.txt')
  })

  it('수정된 파일을 센다', async () => {
    await writeFile(join(dir, 'a.txt'), 'two\n')
    expect((await workingTree({ repoRoot: dir })).changed).toContain('a.txt')
  })

  it('경로에 공백이 있어도 읽는다', async () => {
    await writeFile(join(dir, 'with space.txt'), 'x')
    expect((await workingTree({ repoRoot: dir })).changed).toContain('with space.txt')
  })
})

describe('시작 전 확인', () => {
  it('깨끗하면 통과한다', async () => {
    expect((await ensureCleanStart({ repoRoot: dir })).clean).toBe(true)
  })

  it('더러우면 거부하고 이유를 말한다', async () => {
    // 우리 변경과 사용자 변경이 섞이면 되돌릴 때 사용자 작업까지 날아간다.
    await writeFile(join(dir, 'a.txt'), 'dirty\n')
    const c = await ensureCleanStart({ repoRoot: dir })
    expect(c.clean).toBe(false)
    expect(c.clean === false && c.reason).toContain('섞이면')
    expect(c.clean === false && c.files).toContain('a.txt')
  })
})

describe('커밋', () => {
  it('기본 브랜치에는 직접 커밋하지 않는다', async () => {
    await writeFile(join(dir, 'a.txt'), 'two\n')
    const r = await commitChanges({
      repoRoot: dir,
      message: 'fix',
      defaultBranch: 'main',
    })
    expect(r.committed).toBe(false)
    expect(r.reason).toContain('기본 브랜치')
  })

  it('PR 브랜치에는 커밋한다', async () => {
    await run('git', ['checkout', '-b', 'feature'], { cwd: dir })
    await writeFile(join(dir, 'a.txt'), 'two\n')
    const r = await commitChanges({ repoRoot: dir, message: 'fix', defaultBranch: 'main' })
    expect(r.committed).toBe(true)
    expect(r.sha).toMatch(/^[0-9a-f]{40}$/)
    expect((await workingTree({ repoRoot: dir })).changed).toEqual([])
  })

  it('detached HEAD 에 커밋하지 않는다', async () => {
    // 조직 모드의 관리 클론이 정확히 이 상태다. 커밋하면 아무 브랜치도
    // 가리키지 않아 푸시할 수도, 사용자가 찾을 수도 없다.
    await run('git', ['checkout', '--detach', 'HEAD'], { cwd: dir })
    await writeFile(join(dir, 'a.txt'), 'two\n')
    const r = await commitChanges({ repoRoot: dir, message: 'fix', defaultBranch: 'main' })
    expect(r.committed).toBe(false)
    expect(r.reason).toContain('detached HEAD')
    expect(r.reason).toContain('스택 PR')
  })

  it('변경이 없으면 조용히 성공으로 두지 않는다', async () => {
    await run('git', ['checkout', '-b', 'feature'], { cwd: dir })
    const r = await commitChanges({ repoRoot: dir, message: 'fix', defaultBranch: 'main' })
    expect(r.committed).toBe(false)
    expect(r.reason).toContain('아무것도 바꾸지 않았다')
  })

  it('dry-run 은 아무것도 쓰지 않는다', async () => {
    await run('git', ['checkout', '-b', 'feature'], { cwd: dir })
    await writeFile(join(dir, 'a.txt'), 'two\n')
    const before = (await run('git', ['rev-parse', 'HEAD'], { cwd: dir })).stdout
    const logs: string[] = []
    const r = await commitChanges({
      repoRoot: dir,
      message: 'fix',
      defaultBranch: 'main',
      dryRun: true,
      onLog: (l) => logs.push(l),
    })
    expect(r.committed).toBe(true)
    expect(r.sha).toBeUndefined()
    // HEAD 가 그대로다
    expect((await run('git', ['rev-parse', 'HEAD'], { cwd: dir })).stdout).toBe(before)
    // 변경도 그대로 남아 있다
    expect((await workingTree({ repoRoot: dir })).changed).toContain('a.txt')
    expect(logs.every((l) => l.startsWith('[dry-run]'))).toBe(true)
  })

  it('현재 브랜치를 읽는다', async () => {
    expect(await currentBranch({ repoRoot: dir })).toBe('main')
  })
})

describe('검증 명령 탐지', () => {
  it('없으면 undefined 다 — npm test 를 가정하지 않는다', async () => {
    expect(await detectBuildCommand(dir)).toBeUndefined()
  })

  it('타입체크를 빌드보다 먼저 고른다', async () => {
    // 수정이 깨뜨리는 것은 대개 타입이고, 타입체크가 빌드보다 빠르다.
    await writeFile(
      join(dir, 'package.json'),
      JSON.stringify({ scripts: { build: 'x', typecheck: 'y' } }),
    )
    expect((await detectBuildCommand(dir))?.args).toEqual(['run', 'typecheck'])
  })

  it('락파일로 패키지 매니저를 고른다', async () => {
    await writeFile(join(dir, 'package.json'), JSON.stringify({ scripts: { build: 'x' } }))
    await writeFile(join(dir, 'pnpm-lock.yaml'), '')
    expect((await detectBuildCommand(dir))?.command).toBe('pnpm')
  })

  it('락파일이 없으면 npm 이다', async () => {
    await writeFile(join(dir, 'package.json'), JSON.stringify({ scripts: { build: 'x' } }))
    expect((await detectBuildCommand(dir))?.command).toBe('npm')
  })

  it('Cargo·go 는 파일이 있을 때만 쓴다', async () => {
    await writeFile(join(dir, 'Cargo.toml'), '')
    expect((await detectBuildCommand(dir))?.label).toBe('cargo check')
  })
})

describe('검증 실행', () => {
  it('명령을 못 찾으면 성공으로 두지 않는다', async () => {
    // 통과로 읽히면 안 된다.
    const r = await verifyBuild({ repoRoot: dir })
    expect(r.ok).toBe(false)
    expect(r.output).toContain('찾지 못했다')
  })

  it('성공을 보고한다', async () => {
    const r = await verifyBuild({ repoRoot: dir }, { command: 'true', args: [], label: 'true' })
    expect(r.ok).toBe(true)
    expect(r.command).toBe('true')
  })

  it('실패를 예외로 만들지 않는다 — 호출자가 판단한다', async () => {
    const r = await verifyBuild({ repoRoot: dir }, { command: 'false', args: [], label: 'false' })
    expect(r.ok).toBe(false)
    expect(r.command).toBe('false')
  })

  it('출력의 뒤쪽을 남긴다 — 오류는 끝에 나온다', async () => {
    const r = await verifyBuild(
      { repoRoot: dir },
      {
        command: 'sh',
        args: ['-c', 'for i in $(seq 1 600); do echo line$i; done; exit 1'],
        label: 'x',
      },
    )
    expect(r.ok).toBe(false)
    expect(r.output).toContain('line600')
    expect(r.output).toContain('앞부분 생략')
  })

  it('시간 초과를 그렇게 말한다', async () => {
    const r = await verifyBuild(
      { repoRoot: dir, timeoutMs: 200 },
      { command: 'sh', args: ['-c', 'sleep 5'], label: 'sleep' },
    )
    expect(r.ok).toBe(false)
    expect(r.output).toContain('시간 초과')
  })
})

describe('브랜치 계획', () => {
  it('브랜치 위에 있으면 그대로 쓴다', () => {
    const p = planBranch({ detected: 'feature/x', mode: 'commit' })
    expect(p).toEqual({ ok: true, branch: 'feature/x', detached: false })
  })

  it('detached 에서는 커밋을 거부한다', () => {
    // dangling commit 이 되어 푸시할 수도, 사용자가 찾을 수도 없다.
    const p = planBranch({ detected: 'HEAD', prBranch: 'feature/x', mode: 'commit' })
    expect(p.ok).toBe(false)
    expect(p.ok === false && p.reason).toContain('detached HEAD')
  })

  it('detached 여도 이름을 알면 스택 PR 은 된다', () => {
    // 새 브랜치를 만들므로 가능하다. base 이름만 알면 된다.
    const p = planBranch({ detected: 'HEAD', prBranch: 'feature/x', mode: 'stacked_pr' })
    expect(p).toEqual({ ok: true, branch: 'feature/x', detached: true })
  })

  it('이름을 모르면 스택 PR 도 막는다 — base 가 HEAD 인 PR 이 된다', () => {
    const p = planBranch({ detected: 'HEAD', mode: 'stacked_pr' })
    expect(p.ok).toBe(false)
    expect(p.ok === false && p.reason).toContain('base')
  })

  it('빈 이름을 이름으로 치지 않는다', () => {
    expect(planBranch({ detected: 'HEAD', prBranch: '  ', mode: 'stacked_pr' }).ok).toBe(false)
  })

  it('브랜치 위에 있으면 prBranch 를 무시한다', () => {
    // 실제로 체크아웃된 것이 정본이다.
    const p = planBranch({ detected: 'real', prBranch: 'claimed', mode: 'stacked_pr' })
    expect(p.ok === true && p.branch).toBe('real')
  })
})
