import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { closeDb, type Db, listLearnings, openDb } from '@veriqo/store'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildImportService, resolveInRepo } from './learning-service.js'

let db: Db
let dir: string
let repo: string
const R = 'github.com/acme/app'
const PR = { owner: 'acme', repo: 'app', number: 7 }

const gh = () =>
  ({
    fetchPrMeta: vi.fn(async () => ({
      number: 7,
      title: 't',
      body: '',
      headSha: 'h',
      baseRef: 'main',
      linkedIssues: [],
    })),
    // biome-ignore lint/suspicious/noExplicitAny: 테스트용 부분 구현이다
  }) as any

const service = (over: Record<string, unknown> = {}) =>
  buildImportService({ gh: gh(), pr: PR, repoId: R, repoRoot: repo, db, ...over })

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'veriqo-learnsvc-'))
  db = openDb({ path: join(dir, 'test.db') })
  repo = join(dir, 'repo')
  await mkdir(join(repo, 'docs'), { recursive: true })
  await writeFile(join(dir, 'outside-secret.md'), '- 리포 밖의 비밀 규약이다')
})
afterEach(async () => {
  closeDb(db)
  await rm(dir, { recursive: true, force: true })
})

describe('경로 가두기', () => {
  it('리포 안의 상대 경로를 받는다', () => {
    const r = resolveInRepo('/repo', 'docs/a.md')
    expect('path' in r && r.path).toBe('/repo/docs/a.md')
  })

  it('`./` 접두어를 받는다', () => {
    expect('path' in resolveInRepo('/repo', './docs/a.md')).toBe(true)
  })

  it('절대 경로를 거부한다 — PR 코멘트는 누구나 쓴다', () => {
    const r = resolveInRepo('/repo', '/etc/passwd')
    expect('error' in r && r.error).toContain('상대 경로만')
  })

  it('홈 디렉터리를 거부한다', () => {
    expect('error' in resolveInRepo('/repo', '~/.ssh/id_rsa')).toBe(true)
  })

  it('상위 탈출을 거부한다', () => {
    const r = resolveInRepo('/repo', '../../../.ssh/id_rsa')
    expect('error' in r && r.error).toContain('리포 밖')
  })

  it('중간에 낀 상위 탈출도 거부한다', () => {
    expect('error' in resolveInRepo('/repo', 'docs/../../outside.md')).toBe(true)
  })

  it('리포 루트 자체를 거부한다 — 디렉터리는 읽을 것이 아니다', () => {
    expect('error' in resolveInRepo('/repo', '.')).toBe(true)
  })

  it('빈 경로를 거부한다', () => {
    expect('error' in resolveInRepo('/repo', '   ')).toBe(true)
  })
})

describe('임포트', () => {
  const call = (path: string, format: 'text' | 'csv' = 'text') =>
    service()({ prNumber: 7, path, format, by: 'dongjun' })

  it('마크다운에서 규약을 넣는다', async () => {
    await writeFile(
      join(repo, 'docs/std.md'),
      '# 표준\n\n- 에러를 삼키지 마라\n- 테스트를 지우지 마라',
    )
    const r = await call('docs/std.md')
    expect(r.added).toBe(2)
    expect(listLearnings(db)).toHaveLength(2)
  })

  it('출처와 작성자를 남긴다', async () => {
    await writeFile(join(repo, 'docs/std.md'), '- 에러를 삼키지 마라')
    await call('docs/std.md')
    const l = listLearnings(db)[0]
    expect(l?.source).toBe('file')
    expect(l?.createdBy).toBe('dongjun')
    expect(l?.sourcePrNumber).toBe(7)
  })

  it('열린 PR 에서 만든 것은 그 PR 에만 적용된다', async () => {
    await writeFile(join(repo, 'docs/std.md'), '- 에러를 삼키지 마라')
    await call('docs/std.md')
    expect(listLearnings(db)[0]?.prScoped).toBe(true)
  })

  it('PR 이 닫혀 있으면 PR 한정이 아니다', async () => {
    await writeFile(join(repo, 'docs/std.md'), '- 에러를 삼키지 마라')
    await service({ prOpen: false })({ prNumber: 7, path: 'docs/std.md', format: 'text', by: 'x' })
    expect(listLearnings(db)[0]?.prScoped).toBe(false)
  })

  it('approval_delay 가 0 이면 바로 승인이다', async () => {
    await writeFile(join(repo, 'docs/std.md'), '- 에러를 삼키지 마라')
    await call('docs/std.md')
    expect(listLearnings(db)[0]?.status).toBe('approved')
  })

  it('approval_delay 가 있으면 대기 상태다', async () => {
    await writeFile(
      join(repo, '.coderabbit.yaml'),
      'knowledge_base:\n  learnings:\n    approval_delay: 7\n',
    )
    await writeFile(join(repo, 'docs/std.md'), '- 에러를 삼키지 마라')
    const r = await call('docs/std.md')
    expect(listLearnings(db)[0]?.status).toBe('pending')
    expect(r.section).toContain('7일 뒤')
  })

  it('opt_out 이면 저장하지 않는다 — 비활성화가 아니라 갖지 않는 것이다', async () => {
    await writeFile(join(repo, '.coderabbit.yaml'), 'knowledge_base:\n  opt_out: true\n')
    await writeFile(join(repo, 'docs/std.md'), '- 에러를 삼키지 마라')
    const r = await call('docs/std.md')
    expect(r.added).toBe(0)
    expect(listLearnings(db)).toHaveLength(0)
  })

  it('CSV 를 읽는다', async () => {
    await writeFile(join(repo, 'docs/r.csv'), 'text,path\n"에러를, 삼키지 마라",src/api')
    const r = await call('docs/r.csv', 'csv')
    expect(r.added).toBe(1)
    expect(listLearnings(db)[0]?.filePattern).toBe('src/api')
  })

  it('리포 밖 파일을 읽지 않는다', async () => {
    const r = await call('../outside-secret.md')
    expect(r.added).toBe(0)
    expect(r.error).toContain('리포 밖')
    expect(listLearnings(db)).toHaveLength(0)
  })

  it('없는 파일을 조용히 넘기지 않는다', async () => {
    const r = await call('docs/nope.md')
    expect(r.error).toContain('읽지 못했다')
  })

  it('건너뛴 줄을 보고한다', async () => {
    await writeFile(join(repo, 'docs/std.md'), '- 짧다\n- 에러를 삼키지 마라')
    const r = await call('docs/std.md')
    expect(r.added).toBe(1)
    expect(r.skipped).toHaveLength(1)
  })

  it('Learnings Added 섹션을 돌려준다', async () => {
    await writeFile(join(repo, 'docs/std.md'), '- 에러를 삼키지 마라')
    const r = await call('docs/std.md')
    expect(r.section).toContain('Learnings Added')
    expect(r.section).toContain('이 PR(#7)에만')
  })

  it('자격증명을 가리고 그 사실을 알린다', async () => {
    await writeFile(
      join(repo, 'docs/std.md'),
      '- 배포에는 ghp_abcdefghijklmnopqrstuvwxyz0123456789 를 쓴다',
    )
    const r = await call('docs/std.md')
    expect(listLearnings(db)[0]?.text).toContain('***REDACTED_GITHUB_TOKEN***')
    expect(r.section).toContain('자격증명을 가렸다')
  })
})
