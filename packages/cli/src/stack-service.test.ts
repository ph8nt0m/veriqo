import { chmod, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type FileDiff, git, parseUnifiedDiff } from '@veriqo/core'
import { closeDb, findStack, openDb, startReview } from '@veriqo/store'
import { describe, expect, it } from 'vitest'
import { deferStack, generateDeferredStack, priority, renderBudgeted } from './stack-service.js'

const file = (path: string, lines: number): FileDiff => ({
  path,
  kind: 'modified',
  binary: false,
  hunks: [
    {
      oldStart: 1,
      oldCount: lines,
      newStart: 1,
      newCount: lines,
      heading: '',
      lines: Array.from({ length: lines }, (_, i) => ({
        kind: 'add' as const,
        text: `${'x'.repeat(40)} ${i}`,
        newLine: i + 1,
      })),
    },
  ],
})

describe('파일 우선순위', () => {
  it('소스가 먼저다', () => {
    expect(priority('src/a.ts')).toBe(1)
  })

  it('테스트는 소스보다 뒤다 — 계약을 이해하는 데는 구현이 먼저다', () => {
    expect(priority('src/a.test.ts')).toBeGreaterThan(priority('src/a.ts'))
    expect(priority('tests/a.ts')).toBeGreaterThan(priority('src/a.ts'))
    expect(priority('src/__tests__/a.ts')).toBeGreaterThan(priority('src/a.ts'))
  })

  it('락파일·생성물이 마지막이다', () => {
    for (const p of ['pnpm-lock.yaml', 'package-lock.json', 'Cargo.lock', 'go.sum']) {
      expect(priority(p), p).toBe(3)
    }
    expect(priority('packages/a/dist/index.js')).toBe(3)
    expect(priority('web/app.min.js')).toBe(3)
  })

  it('이름에 test 가 들어간 소스를 테스트로 보지 않는다', () => {
    expect(priority('src/testing-utils.ts')).toBe(1)
    expect(priority('src/contest.ts')).toBe(1)
  })
})

describe('예산 렌더', () => {
  it('다 들어가면 자르지 않는다', () => {
    const r = renderBudgeted([file('a.ts', 2)], 100_000)
    expect(r.truncated).toBe(false)
    expect(r.unseen).toEqual([])
  })

  it('무엇이 잘렸는지 돌려준다 — 안 알려주면 모델 탓이 된다', () => {
    const r = renderBudgeted([file('a.ts', 40), file('b.ts', 40)], 1500)
    expect(r.truncated).toBe(true)
    expect(r.unseen.length).toBeGreaterThan(0)
  })

  it('락파일을 소스보다 먼저 버린다', () => {
    const r = renderBudgeted([file('pnpm-lock.yaml', 40), file('src/a.ts', 40)], 2200)
    expect(r.unseen).toEqual(['pnpm-lock.yaml'])
    expect(r.text).toContain('src/a.ts')
  })

  it('테스트를 소스보다 먼저 버린다', () => {
    const r = renderBudgeted([file('src/a.test.ts', 40), file('src/a.ts', 40)], 2200)
    expect(r.unseen).toEqual(['src/a.test.ts'])
  })

  it('출력은 원래 파일 순서다 — 우선순위가 읽는 순서까지 바꾸면 안 된다', () => {
    const r = renderBudgeted([file('z.test.ts', 2), file('a.ts', 2)], 100_000)
    expect(r.text.indexOf('z.test.ts')).toBeLessThan(r.text.indexOf('a.ts'))
  })
})

describe('레이어는 열 때 만든다', () => {
  /**
   * 모든 PR 에 레이어를 미리 만들면 PR 마다 모델 세션이 하나씩 더 든다. 대부분의
   * PR 은 대시보드에서 열리지 않는다.
   */
  it('게시할 때는 자리만 잡고, 열면 그 리뷰의 diff 로 만든다', async () => {
    const repo = await mkdtemp(join(tmpdir(), 'veriqo-stack-repo-'))
    await git(['init', '-q', '.'], { cwd: repo })
    await git(['config', 'user.email', 't@t.t'], { cwd: repo })
    await git(['config', 'user.name', 't'], { cwd: repo })
    await writeFile(join(repo, 'a.ts'), 'export const n = 1\n')
    await git(['add', '-A'], { cwd: repo })
    await git(['commit', '-qm', 'base'], { cwd: repo })
    const base = (await git(['rev-parse', 'HEAD'], { cwd: repo })).trim()
    await writeFile(join(repo, 'b.ts'), 'export const m = 2\n')
    await git(['add', '-A'], { cwd: repo })
    await git(['commit', '-qm', 'head'], { cwd: repo })
    const head = (await git(['rev-parse', 'HEAD'], { cwd: repo })).trim()

    const db = openDb({ path: join(repo, '.test.db') })
    try {
      const { review } = startReview(db, {
        reviewKey: 'k',
        repoId: 'github.com/acme/app',
        patchId: 'snap',
        trigger: 'watch',
        provider: 'devin:swe-2-max',
        headSha: head,
        baseSha: base,
      })
      const files = parseUnifiedDiff(await git(['diff', base, head], { cwd: repo }))
      deferStack(db, {
        repoId: 'github.com/acme/app',
        repoRoot: repo,
        snapshotId: 'snap',
        reviewId: review.id,
        files,
      })
      expect(findStack(db, 'snap')?.origin).toBe('deferred')

      // 모델 대신 형식이 틀린 답을 내는 가짜 — 그러면 합성으로라도 바뀐다.
      const bin = await mkdtemp(join(tmpdir(), 'veriqo-fake-claude-'))
      const exe = join(bin, 'claude')
      const result = JSON.stringify({
        type: 'result',
        subtype: 'success',
        is_error: false,
        num_turns: 1,
        usage: { input_tokens: 1, output_tokens: 1 },
        structured_output: { nope: true },
      })
      await writeFile(exe, ['#!/bin/sh', `echo '${result}'`, ''].join('\n'))
      await chmod(exe, 0o755)

      await generateDeferredStack(db, 'snap', { repoRoot: repo }, undefined, exe)
      const row = findStack(db, 'snap')
      expect(row?.origin).not.toBe('deferred')
      // 그 리뷰의 base..head diff 로 만들었다 — 새로 생긴 b.ts 가 있다.
      expect(JSON.stringify(row?.layers)).toContain('b.ts')
    } finally {
      closeDb(db)
    }
  })

  it('이미 만든 것은 다시 만들지 않는다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-stack-'))
    const db = openDb({ path: join(dir, 't.db') })
    try {
      // 스택이 없거나 이미 만든 것이면 모델을 부르지 않는다 — 없는 실행 파일로도 조용하다.
      await expect(
        generateDeferredStack(db, 'none', { repoRoot: dir }, undefined, '/nonexistent/claude'),
      ).resolves.toBeUndefined()
    } finally {
      closeDb(db)
    }
  })
})
