import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseUnifiedDiff } from '../diff/parse.js'
import { git } from '../git/run.js'
import { changedLineNumbers, runStaticAnalysis, toolProfile } from './analyze.js'

const diff = (body: string) => parseUnifiedDiff(body)

describe('변경된 줄 수집', () => {
  it('추가된 줄만 모은다', () => {
    // 삭제된 줄에는 새 파일의 줄 번호가 없고, 문맥 줄의 위반은 이 변경이 만든 게 아니다.
    const files = diff(
      [
        'diff --git a/a.ts b/a.ts',
        'index 1..2 100644',
        '--- a/a.ts',
        '+++ b/a.ts',
        '@@ -10,3 +10,3 @@',
        ' const keep = 1',
        '-const old = 2',
        '+const fresh = 3',
        '',
      ].join('\n'),
    )
    const map = changedLineNumbers(files)
    expect([...(map.get('a.ts') ?? [])]).toEqual([11])
  })

  it('변경이 없는 파일은 넣지 않는다', () => {
    const files = diff(
      [
        'diff --git a/bin b/bin',
        'index 1..2 100644',
        'Binary files a/bin and b/bin differ',
        '',
      ].join('\n'),
    )
    expect(changedLineNumbers(files).size).toBe(0)
  })
})

describe('profile 매핑', () => {
  it('assertive 를 그대로 쓴다', () => {
    expect(toolProfile({ reviews: { profile: 'assertive' } })).toBe('assertive')
  })

  it('기본은 chill 이다 (소음 우선 — ADR-0009)', () => {
    expect(toolProfile({})).toBe('chill')
    expect(toolProfile({ reviews: { profile: 'chill' } })).toBe('chill')
  })
})

describe('정적분석 실행', () => {
  /** 변경이 있는 임시 리포 */
  async function repoWith(files: Record<string, { before: string; after: string }>) {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-sa-'))
    await git(['init', '-q', '.'], { cwd: dir })
    await git(['config', 'user.email', 't@t.t'], { cwd: dir })
    await git(['config', 'user.name', 't'], { cwd: dir })
    for (const [name, v] of Object.entries(files)) {
      await mkdir(join(dir, name, '..'), { recursive: true }).catch(() => {})
      await writeFile(join(dir, name), v.before)
    }
    await git(['add', '-A'], { cwd: dir })
    await git(['commit', '-qm', 'base'], { cwd: dir })
    for (const [name, v] of Object.entries(files)) {
      await writeFile(join(dir, name), v.after)
    }
    return dir
  }

  it('변경 파일이 없으면 아무것도 하지 않는다', async () => {
    const r = await runStaticAnalysis({ repoRoot: '/tmp', files: [], config: {} })
    expect(r.ran).toEqual([])
    expect(r.diagnostics).toEqual([])
  })

  it('대상 확장자가 없으면 모든 툴을 건너뛴다', async () => {
    const files = diff(
      [
        'diff --git a/notes.txt b/notes.txt',
        'index 1..2 100644',
        '--- a/notes.txt',
        '+++ b/notes.txt',
        '@@ -1 +1,2 @@',
        ' hello',
        '+world',
        '',
      ].join('\n'),
    )
    const r = await runStaticAnalysis({ repoRoot: '/tmp', files, config: {} })
    expect(r.ran).toEqual([])
    expect(r.skipped.length).toBeGreaterThan(0)
    expect(r.skipped.every((s) => s.includes('확장자') || s.includes('파서'))).toBe(true)
  })

  it('CI 에서 도는 툴을 건너뛴다', async () => {
    const repo = await repoWith({
      'a.yaml': { before: 'a: 1\n', after: 'a: 1\na: 2\n' },
      '.github/workflows/ci.yml': {
        before: 'jobs:\n  x:\n    steps:\n      - run: yamllint .\n',
        after: 'jobs:\n  x:\n    steps:\n      - run: yamllint .\n',
      },
    })
    const files = diff(
      [
        'diff --git a/a.yaml b/a.yaml',
        'index 1..2 100644',
        '--- a/a.yaml',
        '+++ b/a.yaml',
        '@@ -1 +1,2 @@',
        ' a: 1',
        '+a: 2',
        '',
      ].join('\n'),
    )
    const r = await runStaticAnalysis({ repoRoot: repo, files, config: {} })
    expect(r.ran).not.toContain('yamllint')
    expect(r.skipped.some((s) => s.includes('CI 에서 이미 돈다'))).toBe(true)
  })

  it('변경되지 않은 줄의 진단은 버린다', async () => {
    // 기존 위반을 들고 오면 변경 하나에 수백 개가 붙는다.
    const repo = await repoWith({
      'a.yaml': { before: 'a: 1\nb: 2\n', after: 'a: 1\nb: 2\nb: 3\n' },
    })
    const files = diff(
      [
        'diff --git a/a.yaml b/a.yaml',
        'index 1..2 100644',
        '--- a/a.yaml',
        '+++ b/a.yaml',
        '@@ -1,2 +1,3 @@',
        ' a: 1',
        ' b: 2',
        '+b: 3',
        '',
      ].join('\n'),
    )
    const r = await runStaticAnalysis({ repoRoot: repo, files, config: {} })
    // yamllint 가 없는 환경이면 이 단정은 무의미하므로 돌았을 때만 본다.
    if (r.ran.includes('yamllint')) {
      // 1번째 줄의 document-start 경고는 변경되지 않은 줄이라 버려진다.
      expect(r.diagnostics.every((d) => d.line === 3)).toBe(true)
    }
  })

  it('진단을 결정론적으로 정렬한다', async () => {
    const repo = await repoWith({
      'a.yaml': { before: 'x: 1\n', after: 'x: 1\nx: 2\nx: 3\n' },
    })
    const files = diff(
      [
        'diff --git a/a.yaml b/a.yaml',
        'index 1..2 100644',
        '--- a/a.yaml',
        '+++ b/a.yaml',
        '@@ -1 +1,3 @@',
        ' x: 1',
        '+x: 2',
        '+x: 3',
        '',
      ].join('\n'),
    )
    const first = await runStaticAnalysis({ repoRoot: repo, files, config: {} })
    const second = await runStaticAnalysis({ repoRoot: repo, files, config: {} })
    // 캐시 프리픽스에 들어가므로 순서가 흔들리면 히트율이 0 이 된다.
    expect(first.diagnostics).toEqual(second.diagnostics)
  })
})
