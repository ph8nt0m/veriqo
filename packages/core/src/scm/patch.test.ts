import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Finding } from '../finding.js'
import { git } from '../git/run.js'
import { buildSuggestion, patchApplies, patchToSuggestion } from './patch.js'

const finding = (over: Partial<Finding> = {}): Finding => ({
  id: 'f1',
  fingerprint: 'fp1',
  file: 'src/a.ts',
  lineStart: 2,
  lineEnd: 2,
  type: 'Potential issue',
  severity: 'major',
  category: 'functional correctness',
  effort: { effort: 'low', reward: 'high' },
  confidence: 0.9,
  verdict: 'CONFIRMED',
  shortSummary: 's',
  summary: 'summary',
  failureScenario: 'fs',
  agentPrompt: 'ap',
  provenance: { dimension: 'correctness' },
  ...over,
})

/** src/a.ts 의 2번째 줄을 바꾸는 패치 */
const ONE_LINE_PATCH = [
  'diff --git a/src/a.ts b/src/a.ts',
  'index 1111111..2222222 100644',
  '--- a/src/a.ts',
  '+++ b/src/a.ts',
  '@@ -2 +2 @@',
  '-const b = 2',
  '+const b = 3',
  '',
].join('\n')

async function repoWithFile(content: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'veriqo-patch-repo-'))
  await git(['init', '-q', '.'], { cwd: dir })
  await git(['config', 'user.email', 't@t.t'], { cwd: dir })
  await git(['config', 'user.name', 't'], { cwd: dir })
  const { mkdir } = await import('node:fs/promises')
  await mkdir(join(dir, 'src'), { recursive: true })
  await writeFile(join(dir, 'src', 'a.ts'), content)
  await git(['add', '-A'], { cwd: dir })
  await git(['commit', '-qm', 'base'], { cwd: dir })
  return dir
}

describe('git apply --check 관문', () => {
  it('적용되는 패치를 통과시킨다', async () => {
    const repo = await repoWithFile('const a = 1\nconst b = 2\n')
    expect(await patchApplies(repo, ONE_LINE_PATCH)).toEqual({ ok: true })
  })

  it('내용이 맞지 않으면 거부한다', async () => {
    // 사용자가 버튼 한 번으로 코드를 깨뜨리는 것을 막는 관문이다.
    const repo = await repoWithFile('const a = 1\nconst totally = different\n')
    const r = await patchApplies(repo, ONE_LINE_PATCH)
    expect(r.ok).toBe(false)
  })

  it('파일이 없으면 거부한다', async () => {
    const repo = await repoWithFile('x\n')
    const patch = ONE_LINE_PATCH.replace(/src\/a\.ts/g, 'src/missing.ts')
    expect((await patchApplies(repo, patch)).ok).toBe(false)
  })

  it('끝 개행이 없는 패치도 다룬다', async () => {
    // 개행이 없으면 git 이 corrupt patch 로 거부한다 — 우리가 붙여 준다.
    const repo = await repoWithFile('const a = 1\nconst b = 2\n')
    expect((await patchApplies(repo, ONE_LINE_PATCH.trimEnd())).ok).toBe(true)
  })

  it('쓰레기 입력에 던지지 않는다', async () => {
    const repo = await repoWithFile('x\n')
    expect((await patchApplies(repo, '이건 패치가 아니다')).ok).toBe(false)
  })
})

describe('suggestion 변환', () => {
  it('한 줄 교체를 대체 텍스트로 만든다', () => {
    const r = patchToSuggestion(ONE_LINE_PATCH, finding())
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.suggestion).toBe('const b = 3')
      expect(r.lineStart).toBe(2)
      expect(r.lineEnd).toBe(2)
    }
  })

  it('코멘트 범위와 패치 범위가 다르면 거부한다', () => {
    // GitHub 은 코멘트가 달린 줄들을 suggestion 으로 **대체**한다.
    // 범위가 어긋나면 엉뚱한 줄이 지워진다.
    const r = patchToSuggestion(ONE_LINE_PATCH, finding({ lineStart: 5, lineEnd: 5 }))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toContain('범위')
  })

  it('다른 파일의 패치를 거부한다', () => {
    const r = patchToSuggestion(ONE_LINE_PATCH, finding({ file: 'src/other.ts' }))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toContain('다르다')
  })

  it('여러 파일을 건드리는 패치를 거부한다', () => {
    const two = [
      ONE_LINE_PATCH.trimEnd(),
      'diff --git a/src/b.ts b/src/b.ts',
      'index 1111111..2222222 100644',
      '--- a/src/b.ts',
      '+++ b/src/b.ts',
      '@@ -1 +1 @@',
      '-x',
      '+y',
      '',
    ].join('\n')
    const r = patchToSuggestion(two, finding())
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toContain('2개')
  })

  it('훅이 여러 개면 거부한다 (한 코멘트로 표현할 수 없다)', () => {
    const multi = [
      'diff --git a/src/a.ts b/src/a.ts',
      'index 1..2 100644',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -2 +2 @@',
      '-const b = 2',
      '+const b = 3',
      '@@ -10 +10 @@',
      '-const c = 4',
      '+const c = 5',
      '',
    ].join('\n')
    const r = patchToSuggestion(multi, finding())
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toContain('훅이 2개')
  })

  it('순수 추가 패치를 거부한다 (대체할 줄이 없다)', () => {
    const add = [
      'diff --git a/src/a.ts b/src/a.ts',
      'index 1..2 100644',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -0,0 +1 @@',
      '+const brand = new',
      '',
    ].join('\n')
    const r = patchToSuggestion(add, finding())
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toContain('순수 추가')
  })

  it('문맥 줄을 유지하고 삭제 줄을 뺀다', () => {
    const withContext = [
      'diff --git a/src/a.ts b/src/a.ts',
      'index 1..2 100644',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -1,3 +1,3 @@',
      ' const a = 1',
      '-const b = 2',
      '+const b = 3',
      ' const c = 4',
      '',
    ].join('\n')
    const r = patchToSuggestion(withContext, finding({ lineStart: 1, lineEnd: 3 }))
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.suggestion).toBe('const a = 1\nconst b = 3\nconst c = 4')
  })

  it('파싱할 수 없는 패치를 거부한다', () => {
    expect(patchToSuggestion('쓰레기', finding()).ok).toBe(false)
  })
})

describe('두 관문 통합', () => {
  it('둘 다 통과하면 suggestion 을 만든다', async () => {
    const repo = await repoWithFile('const a = 1\nconst b = 2\n')
    const r = await buildSuggestion(repo, finding({ suggestedPatch: ONE_LINE_PATCH }))
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.suggestion).toBe('const b = 3')
  })

  it('제안 패치가 없으면 만들지 않는다', async () => {
    const repo = await repoWithFile('x\n')
    const r = await buildSuggestion(repo, finding())
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toContain('없다')
  })

  it('apply 가 실패하면 만들지 않는다 (틀린 제안보다 제안 없음이 낫다)', async () => {
    const repo = await repoWithFile('완전히 다른 내용\n')
    const r = await buildSuggestion(repo, finding({ suggestedPatch: ONE_LINE_PATCH }))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toContain('git apply --check 실패')
  })

  it('apply 는 되지만 범위가 어긋나면 만들지 않는다', async () => {
    const repo = await repoWithFile('const a = 1\nconst b = 2\n')
    const r = await buildSuggestion(
      repo,
      finding({ suggestedPatch: ONE_LINE_PATCH, lineStart: 99, lineEnd: 99 }),
    )
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toContain('범위')
  })
})
