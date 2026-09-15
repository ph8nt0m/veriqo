import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { closeDb, type Db, openDb, setTrusted, upsertRepo } from '@veriqo/store'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { pathInstructionText, runTouch, type TouchDeps } from './touch-service.js'

const run = promisify(execFile)
let db: Db
let dir: string
let repo: string

const REPO = 'github.com/acme/app'
const PR = { owner: 'acme', repo: 'app', number: 7 }

const gh = (over: Record<string, unknown> = {}) =>
  ({
    fetchPrMeta: vi.fn(async () => ({
      number: 7,
      title: '로그인 리팩터링',
      body: '',
      headSha: 'head-1',
      baseRef: 'main',
      linkedIssues: [],
    })),
    fetchFailingChecks: vi.fn(async () => []),
    ...over,
    // biome-ignore lint/suspicious/noExplicitAny: 테스트용 부분 구현이다
  }) as any

const deps = (over: Partial<TouchDeps> = {}): TouchDeps => ({
  gh: gh(),
  pr: PR,
  repoId: REPO,
  repoRoot: repo,
  db,
  ...over,
})

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'veriqo-touch-'))
  db = openDb({ path: join(dir, 'test.db') })
  repo = join(dir, 'repo')
  await run('git', ['init', '-b', 'main', repo])
  await run('git', ['config', 'user.email', 't@t'], { cwd: repo })
  await run('git', ['config', 'user.name', 't'], { cwd: repo })
  await writeFile(join(repo, 'a.ts'), 'export const a = 1\n')
  await run('git', ['add', '-A'], { cwd: repo })
  await run('git', ['commit', '-m', 'init'], { cwd: repo })
  // **실제 PR 체크아웃 모양을 맞춘다.** `baseRefFor` 가 `origin/<base>` 를
  // 쓰므로 원격 추적 ref 가 없으면 diff 도 머지 시뮬레이션도 돌지 않는다.
  await syncOrigin()
})

/** 로컬 main 을 원격 추적 ref 로 복사한다 */
const syncOrigin = async () => {
  const sha = (await run('git', ['rev-parse', 'main'], { cwd: repo })).stdout.trim()
  await run('git', ['update-ref', 'refs/remotes/origin/main', sha], { cwd: repo })
}
afterEach(async () => {
  closeDb(db)
  await rm(dir, { recursive: true, force: true })
})

const yaml = async (body: string) => {
  await writeFile(join(repo, '.coderabbit.yaml'), body)
}

describe('꺼진 액션', () => {
  it('어디를 고치면 되는지 가리킨다 — 기능이 없는 것과 꺼 둔 것은 다르다', async () => {
    await yaml('reviews:\n  finishing_touches:\n    autofix:\n      enabled: false\n')
    const d = deps()
    const r = await runTouch(
      { prNumber: 7, action: 'autofix', site: 'pr_comment', commentId: 1, by: 'me' },
      d,
    )
    expect(r.changed).toBe(false)
    expect(r.report).toContain('finishing_touches.autofix.enabled')
    // **SCM 을 부르지 않는다.** 꺼진 액션에 왕복을 쓸 이유가 없다.
    expect(d.gh.fetchPrMeta).not.toHaveBeenCalled()
  })

  it('simplify 는 기본이 꺼져 있다', async () => {
    const r = await runTouch(
      { prNumber: 7, action: 'simplify', site: 'pr_comment', commentId: 1, by: 'me' },
      deps(),
    )
    expect(r.report).toContain('꺼져 있다')
  })
})

describe('커스텀 레시피', () => {
  it('없는 이름이면 조용히 넘기지 않고 있는 것을 알려 준다', async () => {
    await yaml(
      [
        'reviews:',
        '  finishing_touches:',
        '    custom:',
        '      - name: Tidy Imports',
        '        instructions: import 를 정리한다',
        '        enabled: true',
      ].join('\n'),
    )
    const r = await runTouch(
      { prNumber: 7, action: 'recipe', recipe: 'tidy', site: 'pr_comment', commentId: 1, by: 'me' },
      deps(),
    )
    expect(r.changed).toBe(false)
    expect(r.report).toContain('Tidy Imports')
  })

  it('레시피가 하나도 없으면 어디에 등록하는지 말한다', async () => {
    const r = await runTouch(
      { prNumber: 7, action: 'recipe', recipe: 'x', site: 'pr_comment', commentId: 1, by: 'me' },
      deps(),
    )
    expect(r.report).toContain('finishing_touches.custom')
  })

  it('대소문자를 무시해 찾는다', async () => {
    await yaml(
      [
        'reviews:',
        '  finishing_touches:',
        '    custom:',
        '      - name: Tidy Imports',
        '        instructions: import 를 정리한다',
        '        enabled: true',
      ].join('\n'),
    )
    const r = await runTouch(
      {
        prNumber: 7,
        action: 'recipe',
        recipe: 'TIDY IMPORTS',
        site: 'pr_comment',
        commentId: 1,
        by: 'me',
      },
      deps(),
    )
    // 찾았으므로 "레시피가 없다"가 아니다. 신뢰 관문에서 멈춘다.
    expect(r.report).not.toContain('레시피가 없다')
    expect(r.report).toContain('신뢰하지 않는')
  })
})

describe('관문', () => {
  it('신뢰하지 않는 리포에서는 수정하지 않는다', async () => {
    const r = await runTouch(
      { prNumber: 7, action: 'autofix', site: 'pr_comment', commentId: 1, by: 'me' },
      deps(),
    )
    expect(r.changed).toBe(false)
    // finding 이 없으므로 그쪽에서 먼저 멈춘다 — 둘 다 "안 고쳤다"이면 된다.
    expect(r.report).toMatch(/신뢰하지 않는|미해결 finding 이 없다/)
  })
})

describe('충돌 선검사', () => {
  it('충돌이 있으면 수정하지 않고 푸는 법을 안내한다', async () => {
    upsertRepo(db, { repoId: REPO, path: repo })
    setTrusted(db, REPO, true)
    await run('git', ['checkout', '-b', 'feature'], { cwd: repo })
    await writeFile(join(repo, 'a.ts'), 'export const a = 2\n')
    await run('git', ['commit', '-am', 'f'], { cwd: repo })
    await run('git', ['checkout', 'main'], { cwd: repo })
    await writeFile(join(repo, 'a.ts'), 'export const a = 3\n')
    await run('git', ['commit', '-am', 'm'], { cwd: repo })
    await syncOrigin()
    await run('git', ['checkout', 'feature'], { cwd: repo })

    const r = await runTouch(
      { prNumber: 7, action: 'unit_tests', site: 'pr_comment', commentId: 1, by: 'me' },
      deps(),
    )
    expect(r.changed).toBe(false)
    expect(r.report).toContain('머지 충돌')
    expect(r.report).toContain('resolve merge conflict')
  })

  it('충돌 해결 자신은 선검사에 막히지 않는다', async () => {
    await run('git', ['checkout', '-b', 'feature'], { cwd: repo })
    await writeFile(join(repo, 'a.ts'), 'export const a = 2\n')
    await run('git', ['commit', '-am', 'f'], { cwd: repo })
    await run('git', ['checkout', 'main'], { cwd: repo })
    await writeFile(join(repo, 'a.ts'), 'export const a = 3\n')
    await run('git', ['commit', '-am', 'm'], { cwd: repo })
    await syncOrigin()
    await run('git', ['checkout', 'feature'], { cwd: repo })

    const r = await runTouch(
      {
        prNumber: 7,
        action: 'resolve_merge_conflict',
        site: 'pr_comment',
        commentId: 1,
        by: 'me',
      },
      deps(),
    )
    // 선검사에 걸렸다면 "먼저 충돌을 푸는 것이 좋다"가 나온다.
    expect(r.report).not.toContain('먼저 충돌을 푸는')
  })

  it('충돌이 없으면 풀 것이 없다고 말한다', async () => {
    const r = await runTouch(
      {
        prNumber: 7,
        action: 'resolve_merge_conflict',
        site: 'pr_comment',
        commentId: 1,
        by: 'me',
      },
      deps(),
    )
    expect(r.report).toContain('풀 것이 없다')
  })
})

describe('fix-ci', () => {
  it('실패한 체크가 없으면 그렇게 말한다', async () => {
    const r = await runTouch(
      { prNumber: 7, action: 'fix_ci', site: 'pr_comment', commentId: 1, by: 'me' },
      deps(),
    )
    expect(r.report).toContain('실패한 체크가 없다')
  })

  it('우리 체크만 실패했으면 고치지 않는다 — 리뷰 결과를 지우게 된다', async () => {
    const d = deps({
      gh: gh({
        fetchFailingChecks: vi.fn(async () => [
          { name: 'veriqo/review', conclusion: 'failure', log: '', own: true },
        ]),
      }),
    })
    const r = await runTouch(
      { prNumber: 7, action: 'fix_ci', site: 'pr_comment', commentId: 1, by: 'me' },
      d,
    )
    expect(r.changed).toBe(false)
    expect(r.report).toContain('Veriqo 자신의 것')
  })

  it('체크를 조회할 수 없으면 성공으로 두지 않는다', async () => {
    const d = deps({ gh: gh({ fetchFailingChecks: undefined }) })
    const r = await runTouch(
      { prNumber: 7, action: 'fix_ci', site: 'pr_comment', commentId: 1, by: 'me' },
      d,
    )
    expect(r.report).toContain('조회하지 못했다')
  })
})

describe('docstrings', () => {
  it('문서가 없는 함수가 없으면 그렇게 말한다', async () => {
    const r = await runTouch(
      { prNumber: 7, action: 'docstrings', site: 'pr_comment', commentId: 1, by: 'me' },
      deps(),
    )
    expect(r.changed).toBe(false)
    expect(r.report).toMatch(/문서가 있다|판정하지 못했다/)
  })
})

describe('path instructions', () => {
  const rules = [
    { path: '**/*.ts', instructions: 'TSDoc 을 쓴다' },
    { path: 'src/api/**', instructions: '에러 코드를 문서화한다' },
  ]

  it('걸리는 규칙만 모은다', () => {
    expect(pathInstructionText(['lib/a.ts'], rules)).toBe('- `**/*.ts`: TSDoc 을 쓴다')
  })

  it('여러 규칙이 걸리면 선언 순서대로 전부 들어간다', () => {
    const t = pathInstructionText(['src/api/user.ts'], rules)
    expect(t).toBe('- `**/*.ts`: TSDoc 을 쓴다\n- `src/api/**`: 에러 코드를 문서화한다')
  })

  it('같은 규칙을 두 번 넣지 않는다', () => {
    const t = pathInstructionText(['a.ts', 'b.ts'], rules)
    expect(t).toBe('- `**/*.ts`: TSDoc 을 쓴다')
  })

  it('걸리는 것이 없으면 undefined 다 — 빈 섹션을 프롬프트에 넣지 않는다', () => {
    expect(pathInstructionText(['README.md'], rules)).toBeUndefined()
    expect(pathInstructionText(['a.ts'], [])).toBeUndefined()
    expect(pathInstructionText(['a.ts'], undefined)).toBeUndefined()
  })
})
