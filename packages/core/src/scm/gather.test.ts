import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { git } from '../git/run.js'
import { configuredReviewersFrom, type GatherDeps, gatherSuggestions } from './gather.js'

describe('설정에 적힌 리뷰어', () => {
  it('조건 없는 항목만 쓴다 — 조건은 판정하지 않는다', () => {
    const r = configuredReviewersFrom({
      reviews: {
        suggested_reviewers_instructions: [
          { reviewers: [{ handle: 'alice', type: 'user' }], instructions: '' },
          // **조건이 붙었으면 쓰지 않는다.** 무시하고 제안하면 이 사람이
          // 레지스트리와 무관한 모든 PR 에 붙는다.
          {
            reviewers: [{ handle: 'bob', type: 'user' }],
            instructions: 'Windows 레지스트리 변경이 있을 때',
          },
        ],
      },
    })
    expect(r).toEqual(['alice'])
  })

  it('팀은 제안하지 않는다 — CODEOWNERS 팀을 빼는 것과 같은 이유다', () => {
    const r = configuredReviewersFrom({
      reviews: {
        suggested_reviewers_instructions: [
          { reviewers: [{ handle: 'security-pdl', type: 'group' }], instructions: '' },
        ],
      },
    })
    expect(r).toEqual([])
  })

  it('`@` 접두를 떼고 중복을 지운다', () => {
    const r = configuredReviewersFrom({
      reviews: {
        suggested_reviewers_instructions: [
          { reviewers: [{ handle: '@alice' }, { handle: 'alice' }], instructions: '' },
        ],
      },
    })
    expect(r).toEqual(['alice'])
  })

  it('설정이 없으면 빈 배열이다', () => {
    expect(configuredReviewersFrom({})).toEqual([])
  })
})

describe('근거 수집', () => {
  let dir: string
  const base = (over: Partial<GatherDeps> = {}): GatherDeps => ({
    repoRoot: dir,
    owner: 'acme',
    repo: 'web',
    prNumber: 1,
    prTitle: 't',
    prBody: 'b',
    files: ['docs/guide.md', 'src/api/x.ts'],
    ...over,
  })

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'veriqo-gather-'))
    await git(['init', '-q', '-b', 'main', '.'], { cwd: dir })
    await mkdir(join(dir, '.github'), { recursive: true })
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('**CODEOWNERS 이메일 소유자를 로그인으로 쓰지 않는다**', async () => {
    // CODEOWNERS 는 이메일을 허용하지만 GitHub 이 계정에 매핑해 주지 않는다.
    // 예전에는 `/` 만 걸러서 `@dev@example.com` 같은 없는 핸들이 찍혔다.
    await writeFile(join(dir, '.github', 'CODEOWNERS'), 'docs/ dev@example.com\n')
    const s = await gatherSuggestions(base())
    expect(s.suggestedReviewers).toBeUndefined()
  })

  it('팀 소유자도 쓰지 않는다', async () => {
    await writeFile(join(dir, '.github', 'CODEOWNERS'), 'docs/ @acme/docs-team\n')
    const s = await gatherSuggestions(base())
    expect(s.suggestedReviewers).toBeUndefined()
  })

  it('`@login` 소유자는 쓴다', async () => {
    await writeFile(join(dir, '.github', 'CODEOWNERS'), 'docs/ @alice\n')
    const s = await gatherSuggestions(base())
    expect(s.suggestedReviewers?.map((r) => r.login)).toEqual(['alice'])
  })

  it('PR 작성자는 소유자여도 제안하지 않는다', async () => {
    await writeFile(join(dir, '.github', 'CODEOWNERS'), 'docs/ @alice\n')
    const s = await gatherSuggestions(base({ prAuthor: 'alice' }))
    expect(s.suggestedReviewers).toBeUndefined()
  })

  it('**`selfLogin` 도 제안하지 않는다** — 나에게 리뷰를 요청하지 않는다', async () => {
    await writeFile(join(dir, '.github', 'CODEOWNERS'), 'docs/ @alice\n')
    const s = await gatherSuggestions(base({ selfLogin: 'alice' }))
    expect(s.suggestedReviewers).toBeUndefined()
  })

  it('설정 리뷰어가 근거가 된다 — 배선이 끊겨 있던 자리다', async () => {
    const s = await gatherSuggestions(base({ configuredReviewers: ['carol'] }))
    expect(s.suggestedReviewers?.map((r) => r.login)).toEqual(['carol'])
  })

  describe('꺼진 섹션', () => {
    it('**GitHub 을 조회하지 않는다** — 렌더러가 버릴 것을 위해 쓰지 않는다', async () => {
      let called = 0
      const s = await gatherSuggestions(
        base({
          want: { relatedIssues: false, relatedPrs: false, suggestedReviewers: false },
          listIssues: async () => {
            called += 1
            return []
          },
          currentReviewers: async () => {
            called += 1
            return ['dave']
          },
          commitAuthors: async () => {
            called += 1
            return []
          },
          configuredReviewers: ['carol'],
        }),
      )
      expect(called).toBe(0)
      expect(s).toEqual({})
    })

    it('켜진 섹션만 모은다', async () => {
      const s = await gatherSuggestions(
        base({
          want: { relatedIssues: false, relatedPrs: false, suggestedReviewers: true },
          configuredReviewers: ['carol'],
        }),
      )
      expect(s.relatedIssues).toBeUndefined()
      expect(s.suggestedReviewers?.map((r) => r.login)).toEqual(['carol'])
    })

    it('`want` 를 안 주면 전부 모은다', async () => {
      const s = await gatherSuggestions(base({ configuredReviewers: ['carol'] }))
      expect(s.suggestedReviewers?.map((r) => r.login)).toEqual(['carol'])
    })
  })
})
