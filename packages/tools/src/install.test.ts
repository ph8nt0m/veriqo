import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { findExecutable, installBinary, unsafeMembers } from './install.js'
import { manifestFor } from './provision.js'

const run = promisify(execFile)

describe('압축 멤버 검사', () => {
  it('평범한 이름은 통과시킨다', () => {
    expect(unsafeMembers(['shellcheck-v0.11.0/shellcheck', 'trivy', 'a/b/c'])).toEqual([])
  })

  it('절대경로를 막는다', () => {
    expect(unsafeMembers(['/etc/passwd'])).toEqual(['/etc/passwd'])
  })

  it('상위로 올라가는 경로를 막는다', () => {
    expect(unsafeMembers(['../../../.ssh/authorized_keys'])).toHaveLength(1)
    expect(unsafeMembers(['ok/../../out'])).toHaveLength(1)
  })

  it('이름 안에 `..` 이 들어간 것은 막지 않는다 — 경로 요소일 때만이다', () => {
    // `foo..bar` 는 탈출이 아니다. 과하게 막으면 멀쩡한 배포물을 거부한다.
    expect(unsafeMembers(['foo..bar/tool', 'v1..2/x'])).toEqual([])
  })

  it('윈도우 드라이브 경로도 막는다', () => {
    expect(unsafeMembers(['C:\\Windows\\system32\\x'])).toHaveLength(1)
  })

  it('빈 줄을 문제로 세지 않는다 — tar 출력 끝에 늘 붙는다', () => {
    expect(unsafeMembers(['tool', '', '  '])).toEqual([])
  })
})

describe('실행파일 찾기', () => {
  let root: string
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'veriqo-find-'))
  })
  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('중첩 디렉터리 안에서 찾는다', async () => {
    await mkdir(join(root, 'shellcheck-v0.11.0'), { recursive: true })
    await writeFile(join(root, 'shellcheck-v0.11.0', 'shellcheck'), 'x')
    expect(await findExecutable(root, 'shellcheck')).toBe(
      join(root, 'shellcheck-v0.11.0', 'shellcheck'),
    )
  })

  it('얕은 것을 먼저 고른다 — 루트에 둔 쪽이 쓰라고 둔 것이다', async () => {
    await mkdir(join(root, 'nested', 'deep'), { recursive: true })
    await writeFile(join(root, 'trivy'), 'real')
    await writeFile(join(root, 'nested', 'deep', 'trivy'), 'intermediate')
    expect(await findExecutable(root, 'trivy')).toBe(join(root, 'trivy'))
  })

  it('없으면 undefined 다 — 아무거나 고르지 않는다', async () => {
    await writeFile(join(root, 'README.md'), 'x')
    expect(await findExecutable(root, 'trivy')).toBeUndefined()
  })

  it('이름이 같은 디렉터리를 실행파일로 착각하지 않는다', async () => {
    await mkdir(join(root, 'vale'), { recursive: true })
    await writeFile(join(root, 'vale', 'vale'), 'x')
    expect(await findExecutable(root, 'vale')).toBe(join(root, 'vale', 'vale'))
  })
})

describe('설치', () => {
  let cache: string
  beforeEach(async () => {
    cache = await mkdtemp(join(tmpdir(), 'veriqo-cache-'))
  })
  afterEach(async () => {
    await rm(cache, { recursive: true, force: true })
  })

  it('지원하지 않는 플랫폼이면 받으러 가지 않는다', async () => {
    const m = manifestFor('hadolint')
    if (m === undefined) throw new Error('매니페스트가 없다')
    const r = await installBinary(m, { os: 'win32', arch: 'x64' }, cache)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toContain('자산이 매니페스트에 없다')
  })

  it('ephemeral 툴은 설치 대상이 아니다', async () => {
    const m = manifestFor('ruff')
    if (m === undefined) throw new Error('매니페스트가 없다')
    const r = await installBinary(m, { os: 'darwin', arch: 'arm64' }, cache)
    expect(r.ok).toBe(false)
  })
})

describe('실제 tar 로 왕복', () => {
  let root: string
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'veriqo-tar-'))
  })
  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('중첩 디렉터리 배포물을 풀고 실행파일을 찾는다', async () => {
    // 릴리스가 실제로 쓰는 모양 (`tool-v1.0/tool`) 을 그대로 만들어 본다.
    const src = join(root, 'src')
    await mkdir(join(src, 'tool-v1.0'), { recursive: true })
    await writeFile(join(src, 'tool-v1.0', 'mytool'), '#!/bin/sh\necho hi\n')
    const archive = join(root, 'a.tar.gz')
    await run('tar', ['-czf', archive, '-C', src, 'tool-v1.0'])

    const out = join(root, 'out')
    await mkdir(out, { recursive: true })
    await run('tar', ['-xf', archive, '-C', out])
    expect(await findExecutable(out, 'mytool')).toBe(join(out, 'tool-v1.0', 'mytool'))
  })

  it('tar -tf 출력이 멤버 검사를 통과한다', async () => {
    const src = join(root, 'src')
    await mkdir(join(src, 'pkg'), { recursive: true })
    await writeFile(join(src, 'pkg', 'bin'), 'x')
    const archive = join(root, 'a.tar.gz')
    await run('tar', ['-czf', archive, '-C', src, 'pkg'])
    const { stdout } = await run('tar', ['-tf', archive])
    expect(unsafeMembers(stdout.split('\n'))).toEqual([])
  })
})
