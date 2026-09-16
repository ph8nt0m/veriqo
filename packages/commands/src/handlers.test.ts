import { describe, expect, it, vi } from 'vitest'
import { dispatch } from './dispatch.js'
import { buildHandlers, type CommandServices, formatQuota, type TouchRequest } from './handlers.js'
import { parseCommand } from './parse.js'
import type { CommandSite } from './registry.js'

const base = {
  site: 'pr_comment' as CommandSite,
  commentId: 1,
  prNumber: 7,
  author: 'dongjun',
  raw: '',
}

const run = async (
  text: string,
  services: CommandServices,
  site: CommandSite = 'pr_comment',
  raw = text,
) =>
  await dispatch(
    parseCommand(text, { site }),
    { ...base, site, raw },
    {
      handlers: buildHandlers(services),
    },
  )

describe('주입', () => {
  it('주입하지 않은 명령은 맵에 없다 — 디스패처가 아직 없다고 답한다', async () => {
    const r = await run('@veriqo review', {})
    expect(r?.acted).toBe(false)
    expect(r?.reply).toContain('핸들러가 등록되지 않았다')
  })
})

describe('review / full review', () => {
  it('증분과 전체를 구분해 넘긴다', async () => {
    const review = vi.fn(async () => ({ findings: 3 }))
    await run('@veriqo review', { review })
    expect(review).toHaveBeenCalledWith({ prNumber: 7, full: false })
    await run('@veriqo full review', { review })
    expect(review).toHaveBeenLastCalledWith({ prNumber: 7, full: true })
  })

  it('결함이 없으면 그렇다고 말한다', async () => {
    const r = await run('@veriqo review', { review: async () => ({ findings: 0 }) })
    expect(r?.reply).toContain('결함이 없다')
    expect(r?.acted).toBe(true)
  })

  it('건너뛴 것과 결함이 없는 것을 구분한다', async () => {
    // 조용한 결과를 "문제 없음"으로 읽게 두면 안 된다 (ADR-0020).
    const r = await run('@veriqo review', {
      review: async () => ({ findings: 0, skipped: '문서만 바뀌었다' }),
    })
    expect(r?.acted).toBe(false)
    expect(r?.reply).toContain('건너뛰었다')
    expect(r?.reply).toContain('문서만')
    expect(r?.reply).not.toContain('결함이 없다')
  })
})

describe('pause / resume / ignore', () => {
  it('상태를 저장하고 되돌리는 법을 알린다', async () => {
    const setPaused = vi.fn(async () => {})
    const paused = await run('@veriqo pause', { setPaused })
    expect(setPaused).toHaveBeenCalledWith({ prNumber: 7, paused: true })
    expect(paused?.reply).toContain('resume')

    await run('@veriqo resume', { setPaused })
    expect(setPaused).toHaveBeenLastCalledWith({ prNumber: 7, paused: false })
  })

  it('ignore 는 언제 되돌아오는지와 무엇이 계속 되는지를 말한다', async () => {
    const r = await run('@veriqo ignore', { setIgnored: async () => {} }, 'pr_description')
    expect(r?.reply).toContain('다음 커밋')
    expect(r?.reply).toContain('chat')
  })
})

describe('resolve / approve', () => {
  it('resolve 는 수락이 아니라고 못 박는다', async () => {
    // 메트릭이 이 구분에 기댄다 (ADR-0008).
    const r = await run('@veriqo resolve', { resolveAll: async () => 5 })
    expect(r?.reply).toContain('5개')
    expect(r?.reply).toContain('수락으로 세지 않는다')
  })

  it('approve 를 부른다', async () => {
    const approve = vi.fn(async () => {})
    await run('@veriqo approve', { approve })
    expect(approve).toHaveBeenCalledWith(7)
  })
})

describe('rate limit', () => {
  it('리뷰를 소모하지 않는다 — acted 가 false 다', async () => {
    const r = await run('@veriqo rate limit', { quota: async () => ({ remaining: 12 }) })
    expect(r?.acted).toBe(false)
    expect(r?.reply).toContain('12')
  })

  it('모르면 모른다고 쓴다 — 0 도 무제한도 거짓이다', () => {
    expect(formatQuota({})).toContain('알 수 없다')
    expect(formatQuota(undefined)).toContain('조회하지 못했다')
  })

  it('한도와 초기화 시각이 있으면 함께 쓴다', () => {
    const t = formatQuota({ remaining: 3, limit: 50, resetsAt: '2026-09-14T18:00:00Z' })
    expect(t).toContain('3/50')
    expect(t).toContain('초기화')
  })

  it('설명이 있으면 덧붙인다', () => {
    expect(formatQuota({ remaining: 1, note: '구독 한도다' })).toContain('구독 한도다')
  })
})

describe('configuration override', () => {
  const body = (yaml: string) =>
    ['@veriqo configuration override', '', '```yaml', yaml, '```'].join('\n')

  it('허용 키만 있으면 적용한다', async () => {
    const applyOverride = vi.fn(async () => {})
    const text = body('reviews:\n  review_details: verbose')
    const r = await run(text, { applyOverride }, 'pr_description', text)
    expect(applyOverride).toHaveBeenCalledOnce()
    expect(r?.acted).toBe(true)
    expect(r?.reply).toContain('reviews.review_details')
  })

  it('다른 키가 있으면 전체를 거부하고 이름을 댄다', async () => {
    const applyOverride = vi.fn(async () => {})
    const text = body('reviews:\n  profile: assertive')
    const r = await run(text, { applyOverride }, 'pr_description', text)
    expect(applyOverride).not.toHaveBeenCalled()
    expect(r?.acted).toBe(false)
    expect(r?.reply).toContain('reviews.profile')
  })

  it('펜스가 없으면 그렇다고 말한다', async () => {
    const text = '@veriqo configuration override'
    const r = await run(text, { applyOverride: async () => {} }, 'pr_description', text)
    expect(r?.reply).toContain('YAML')
  })
})

describe('configuration', () => {
  it('출처 주석이 든 텍스트를 그대로 보여준다', async () => {
    const r = await run('@veriqo configuration', {
      configurationText: async () => '# Repository YAML\nlanguage: ko',
    })
    expect(r?.reply).toContain('Repository YAML')
    expect(r?.acted).toBe(false)
  })

  it('generate configuration 은 어디에 열렸는지 말한다', async () => {
    const r = await run('@veriqo generate configuration', {
      exportConfiguration: async () => '#42',
    })
    expect(r?.reply).toContain('#42')
    expect(r?.acted).toBe(true)
  })
})

describe('pre-merge 체크 명령', () => {
  it('다시 돌리고 요약을 알린다', async () => {
    const r = await run('@veriqo run pre-merge checks', {
      runChecks: async () => ({ summary: '✅ Passed 3', blocking: 0 }),
    })
    expect(r?.acted).toBe(true)
    expect(r?.reply).toContain('✅ Passed 3')
  })

  it('막는 체크가 있으면 그 사실을 말한다', async () => {
    const r = await run('@veriqo run pre-merge checks', {
      runChecks: async () => ({ summary: '❌ Error 2', blocking: 2 }),
    })
    expect(r?.reply).toContain('2개가 머지를 막는다')
  })

  it('시험에는 이름과 지시문이 모두 필요하다', async () => {
    // 하나만 주고 돌리면 무엇을 시험했는지 알 수 없다.
    const r = await run('@veriqo evaluate custom pre-merge check --name X', {
      evaluateCheck: async () => ({ status: 'passed', explanation: 'e' }),
    })
    expect(r?.acted).toBe(false)
    expect(r?.reply).toContain('--instructions')
  })

  it('시험 결과는 저장하지 않는다고 말한다', async () => {
    const r = await run(
      '@veriqo evaluate custom pre-merge check --name "티켓" --instructions "번호 필요" --mode error',
      { evaluateCheck: async () => ({ status: 'violated', explanation: '번호가 없다' }) },
    )
    expect(r?.acted).toBe(false)
    expect(r?.reply).toContain('저장하지 않았다')
    expect(r?.reply).toContain('번호가 없다')
  })

  it('mode 를 넘긴다', async () => {
    let seen: string | undefined
    await run('@veriqo evaluate custom pre-merge check --name a --instructions b --mode warning', {
      evaluateCheck: async (i) => {
        seen = i.mode
        return { status: 'passed', explanation: 'e' }
      },
    })
    expect(seen).toBe('warning')
  })

  it('무시는 이 PR 에만 적용된다고 말한다', async () => {
    // 설정을 바꾼 것으로 오해하면 안 된다.
    const r = await run('@veriqo ignore pre-merge checks', {
      ignoreChecks: async () => ({ ignored: 2 }),
    })
    expect(r?.acted).toBe(true)
    expect(r?.reply).toContain('이 PR 에만')
    expect(r?.reply).toContain('[IGNORED]')
  })

  it('무시할 것이 없으면 그렇게 말한다', async () => {
    const r = await run('@veriqo ignore pre-merge checks', {
      ignoreChecks: async () => ({ ignored: 0 }),
    })
    expect(r?.acted).toBe(false)
    expect(r?.reply).toContain('없다')
  })

  it('무시한 사람을 넘긴다', async () => {
    let by: string | undefined
    await run('@veriqo ignore pre-merge checks', {
      ignoreChecks: async (i) => {
        by = i.by
        return { ignored: 1 }
      },
    })
    expect(by).toBe('dongjun')
  })
})

describe('post-merge skip', () => {
  it('이름을 넘긴다', async () => {
    let names: string[] | undefined
    await run('@veriqo skip post-merge actions --name "Deploy Docs" --name "Notify"', {
      skipPostMerge: async (i) => {
        names = i.names
        return { skipped: 2, unmatched: [] }
      },
    })
    expect(names).toEqual(['Deploy Docs', 'Notify'])
  })

  it('이름이 없으면 전부 건너뛴다', async () => {
    let names: string[] | undefined
    const r = await run('@veriqo skip post-merge actions', {
      skipPostMerge: async (i) => {
        names = i.names
        return { skipped: 3, unmatched: [] }
      },
    })
    expect(names).toEqual([])
    expect(r?.reply).toContain('3개')
  })

  it('맞지 않은 이름을 조용히 버리지 않는다', async () => {
    const r = await run('@veriqo skip post-merge actions --name "오타"', {
      skipPostMerge: async () => ({ skipped: 0, unmatched: ['오타'] }),
    })
    expect(r?.acted).toBe(false)
    expect(r?.reply).toContain('오타')
    expect(r?.reply).toContain('대소문자를 구분한다')
  })
})

describe('Finishing Touches 명령', () => {
  const touch = () => vi.fn(async (_req: TouchRequest) => ({ changed: true, report: '커밋했다' }))

  it('명령마다 액션과 전달 방식을 정확히 넘긴다', async () => {
    const cases: Array<[string, string, string | undefined, CommandSite]> = [
      ['@veriqo autofix', 'autofix', undefined, 'pr_comment'],
      ['@veriqo autofix stacked pr', 'autofix', 'stacked_pr', 'pr_comment'],
      ['@veriqo fix-ci', 'fix_ci', undefined, 'pr_comment'],
      ['@veriqo fix-ci commit', 'fix_ci', 'commit', 'pr_comment'],
      ['@veriqo generate docstrings', 'docstrings', undefined, 'pr_comment'],
      ['@veriqo generate unit tests', 'unit_tests', undefined, 'pr_comment'],
      ['@veriqo simplify', 'simplify', undefined, 'pr_comment'],
      ['@veriqo resolve merge conflict', 'resolve_merge_conflict', undefined, 'pr_comment'],
      ['@veriqo local commit', 'autofix', 'commit', 'veriqo_comment_reply'],
    ]
    for (const [text, action, delivery, site] of cases) {
      const t = touch()
      const r = await run(text, { touch: t }, site)
      expect(t, text).toHaveBeenCalledTimes(1)
      const req = t.mock.calls[0]?.[0] as Record<string, unknown> | undefined
      expect(req?.action, text).toBe(action)
      expect(req?.delivery, text).toBe(delivery)
      expect(r?.acted, text).toBe(true)
    }
  })

  it('전달 방식을 말하지 않으면 비워 보낸다 — 기본값은 액션 정의가 갖는다', async () => {
    const t = touch()
    await run('@veriqo autofix', { touch: t })
    const req = t.mock.calls[0]?.[0] as Record<string, unknown> | undefined
    expect(req !== undefined && 'delivery' in req).toBe(false)
  })

  it('스레드 답글이면 그 자리를 그대로 넘긴다 — 스코프 판정이 이것에 기댄다', async () => {
    const t = touch()
    await run('@veriqo autofix', { touch: t }, 'review_thread_reply')
    const req = t.mock.calls[0]?.[0] as Record<string, unknown> | undefined
    expect(req?.site).toBe('review_thread_reply')
    expect(req?.commentId).toBe(1)
    expect(req?.by).toBe('dongjun')
  })

  it('레시피 이름을 넘긴다', async () => {
    const t = touch()
    await run('@veriqo run My Recipe', { touch: t })
    const req = t.mock.calls[0]?.[0] as Record<string, unknown> | undefined
    expect(req?.action).toBe('recipe')
    expect(req?.recipe).toBe('My Recipe')
  })

  it('바꾸지 않았으면 acted 가 아니다 — 안 한 일을 한 것으로 세면 안 된다', async () => {
    const t = vi.fn(async (_req: TouchRequest) => ({
      changed: false,
      report: '이 액션이 설정에서 꺼져 있다',
    }))
    const r = await run('@veriqo autofix', { touch: t })
    expect(r?.acted).toBe(false)
    expect(r?.reply).toContain('꺼져 있다')
  })

  it('주입하지 않으면 실행하지 않는다', async () => {
    const r = await run('@veriqo autofix', {})
    expect(r?.acted).toBe(false)
    expect(r?.reply).toContain('핸들러가 등록되지 않았다')
  })
})

describe('learnings 임포트', () => {
  type ImportReq = Parameters<NonNullable<CommandServices['importLearnings']>>[0]
  const ok = () =>
    vi.fn(async (_r: ImportReq) => ({
      added: 3,
      skipped: [] as Array<{ line: number; reason: string }>,
    }))

  it('경로를 넘긴다', async () => {
    const f = ok()
    await run('@veriqo add a learning using docs/standards.md', { importLearnings: f })
    const req = f.mock.calls[0]?.[0] as Record<string, unknown> | undefined
    expect(req?.path).toBe('docs/standards.md')
    expect(req?.format).toBe('text')
  })

  it('CSV 의 `as Learnings data` 꼬리말을 경로에서 뺀다', async () => {
    const f = ok()
    await run('@veriqo import file rules.csv as Learnings data', { importLearnings: f })
    expect((f.mock.calls[0]?.[0] as Record<string, unknown> | undefined)?.path).toBe('rules.csv')
  })

  it('백틱으로 감싼 경로를 받는다', async () => {
    const f = ok()
    await run('@veriqo add a learning using `docs/a.md`', { importLearnings: f })
    expect((f.mock.calls[0]?.[0] as Record<string, unknown> | undefined)?.path).toBe('docs/a.md')
  })

  it('넣은 개수를 말한다', async () => {
    const r = await run('@veriqo add a learning using a.md', { importLearnings: ok() })
    expect(r?.acted).toBe(true)
    expect(r?.reply).toContain('3개')
  })

  it('하나도 못 넣으면 acted 가 아니다', async () => {
    const f = vi.fn(async () => ({ added: 0, skipped: [] }))
    const r = await run('@veriqo add a learning using a.md', { importLearnings: f })
    expect(r?.acted).toBe(false)
    expect(r?.reply).toContain('찾지 못했다')
  })

  it('건너뛴 줄을 조용히 버리지 않는다', async () => {
    const f = vi.fn(async () => ({
      added: 1,
      skipped: [
        { line: 2, reason: '너무 짧다' },
        { line: 5, reason: '500자를 넘는다' },
      ],
    }))
    const r = await run('@veriqo add a learning using a.md', { importLearnings: f })
    expect(r?.reply).toContain('건너뛴 줄 2개')
    expect(r?.reply).toContain('2행: 너무 짧다')
  })

  it('건너뛴 줄이 많으면 앞 5개만 보이고 나머지 수를 말한다', async () => {
    const f = vi.fn(async () => ({
      added: 1,
      skipped: Array.from({ length: 9 }, (_, i) => ({ line: i + 1, reason: '짧다' })),
    }))
    const r = await run('@veriqo add a learning using a.md', { importLearnings: f })
    expect(r?.reply).toContain('그 밖에 4개')
  })

  it('실패 이유를 그대로 돌려준다', async () => {
    const f = vi.fn(async () => ({ added: 0, skipped: [], error: '파일을 찾을 수 없다: a.md' }))
    const r = await run('@veriqo add a learning using a.md', { importLearnings: f })
    expect(r?.acted).toBe(false)
    expect(r?.reply).toBe('파일을 찾을 수 없다: a.md')
  })

  it('Learnings Added 섹션을 붙인다', async () => {
    const f = vi.fn(async () => ({ added: 1, skipped: [], section: '<details>…</details>' }))
    const r = await run('@veriqo add a learning using a.md', { importLearnings: f })
    expect(r?.reply).toContain('<details>')
  })
})

describe('다이어그램', () => {
  const one = {
    layer: 1,
    title: '세션 검증',
    kind: 'sequence',
    mermaid: 'sequenceDiagram\n A->>B: x',
  }

  it('mermaid 블록으로 낸다', async () => {
    const r = await run('@veriqo generate sequence diagram', {
      diagrams: vi.fn(async (_n: number) => ({ diagrams: [one] })),
    })
    expect(r?.acted).toBe(true)
    expect(r?.reply).toContain('```mermaid')
    expect(r?.reply).toContain('sequenceDiagram')
    expect(r?.reply).toContain('L1 세션 검증')
  })

  it('종류를 표시한다 — 변경 성격이 정한다는 것을 말한다', async () => {
    const r = await run('@veriqo generate sequence diagram', {
      diagrams: vi.fn(async (_n: number) => ({ diagrams: [{ ...one, kind: 'class' }] })),
    })
    expect(r?.reply).toContain('`class`')
    expect(r?.reply).toContain('변경 성격이 정한다')
  })

  it('그릴 것이 없으면 이유를 말한다 — 빈 응답을 주지 않는다', async () => {
    const r = await run('@veriqo generate sequence diagram', {
      diagrams: vi.fn(async (_n: number) => ({
        diagrams: [],
        reason: '테스트·설정 변경뿐이라 만들지 않았다',
      })),
    })
    expect(r?.acted).toBe(false)
    expect(r?.reply).toBe('테스트·설정 변경뿐이라 만들지 않았다')
  })

  it('이유가 없어도 침묵하지 않는다', async () => {
    const r = await run('@veriqo generate sequence diagram', {
      diagrams: vi.fn(async (_n: number) => ({ diagrams: [] })),
    })
    expect(r?.reply).toContain('그릴 만한 구조 변경이 없어')
  })

  it('별칭을 받는다', async () => {
    const f = vi.fn(async (_n: number) => ({ diagrams: [one] }))
    await run('@veriqo generate diagrams', { diagrams: f })
    expect(f).toHaveBeenCalled()
  })
})
