import { describe, expect, it } from 'vitest'
import { formatIssue, schemaDefaults, validateConfig } from './schema.js'

describe('스키마 기본값', () => {
  const d = schemaDefaults()

  it('중첩 객체까지 캐스케이드한다 (모든 객체에 default:{} 가 있는 덕분)', () => {
    expect(d.reviews?.auto_review?.enabled).toBe(true)
    expect(d.reviews?.finishing_touches?.autofix?.enabled).toBe(true)
    expect(d.reviews?.tools?.eslint?.enabled).toBe(true)
    expect(d.knowledge_base?.learnings?.scope).toBe('auto')
  })

  // research/05에 "설계 오류"로 기록한 6건을 스키마로 직접 검증한다.
  it('research/05 정정 6건이 스키마와 일치한다', () => {
    expect(d.reviews?.poem).toBe(false) // 문서 본문은 true라고 썼다 — 스키마가 권위
    expect(d.reviews?.review_details).toBe(false)
    expect(d.reviews?.abort_on_close).toBe(true)
    expect(d.reviews?.finishing_touches?.simplify?.enabled).toBe(false) // 7종 중 유일하게 false
    expect(d.knowledge_base?.automatic_linking_mode).toBe('disabled')
    expect(d.issue_enrichment?.auto_enrich?.enabled).toBe(false)
  })

  it('finishing_touches는 simplify만 빼고 전부 기본 활성이다', () => {
    const ft = d.reviews?.finishing_touches
    expect([
      ft?.docstrings?.enabled,
      ft?.unit_tests?.enabled,
      ft?.autofix?.enabled,
      ft?.fix_ci?.enabled,
      ft?.resolve_merge_conflict?.enabled,
    ]).toEqual([true, true, true, true, true])
    expect(ft?.simplify?.enabled).toBe(false)
  })

  it('핵심 스칼라 기본값', () => {
    expect(d.language).toBe('en-US')
    expect(d.inheritance).toBe(false)
    expect(d.reviews?.profile).toBe('chill')
    expect(d.reviews?.request_changes_workflow).toBe(false)
    expect(d.reviews?.enable_prompt_for_ai_agents).toBe(true) // Autofix의 전제
    expect(d.reviews?.auto_review?.auto_pause_after_reviewed_commits).toBe(5)
    expect(d.reviews?.pre_merge_checks?.docstrings?.threshold).toBe(80)
    expect(d.knowledge_base?.learnings?.approval_delay).toBe(0)
    expect(d.chat?.allow_non_org_members).toBe(true)
  })
})

describe('검증 오류', () => {
  it('enum 위반에 허용 값과 라인을 붙인다', () => {
    const src = 'reviews:\n  profile: aggressive\n'
    const r = validateConfig({ reviews: { profile: 'aggressive' } }, src)
    expect(r.ok).toBe(false)
    const i = r.issues.find((x) => x.path === 'reviews.profile')
    expect(i?.expected).toContain('"quiet"')
    expect(i?.expected).toContain('"assertive"')
    expect(i?.line).toBe(2)
  })

  it('알 수 없는 키를 거부한다 (additionalProperties:false)', () => {
    const r = validateConfig({ reviwes: {} })
    expect(r.ok).toBe(false)
    expect(r.issues.some((i) => i.path.includes('reviwes'))).toBe(true)
  })

  it('maxLength를 강제한다 — tone_instructions 250자', () => {
    const r = validateConfig({ tone_instructions: 'ㄱ'.repeat(251) })
    expect(r.ok).toBe(false)
    expect(r.issues[0]?.expected).toBe('최대 길이 250')
  })

  it('maxItems를 강제한다 — post_merge_actions 5개', () => {
    const r = validateConfig({
      reviews: {
        post_merge_actions: Array.from({ length: 6 }, (_, n) => ({ name: `a${n}`, prompt: 'x' })),
      },
    })
    expect(r.ok).toBe(false)
    expect(r.issues.some((i) => i.expected === '최대 항목 수 5')).toBe(true)
  })

  it('중첩 배열 항목의 라인을 찾아낸다', () => {
    const src = [
      'reviews:',
      '  path_instructions:',
      '    - path: "src/**"',
      '      instructions: "ok"',
      '    - path: "api/**"',
      '      instructions: 123',
      '',
    ].join('\n')
    const r = validateConfig(
      {
        reviews: {
          path_instructions: [
            { path: 'src/**', instructions: 'ok' },
            { path: 'api/**', instructions: 123 },
          ],
        },
      },
      src,
    )
    expect(r.ok).toBe(false)
    const i = r.issues.find((x) => x.path === 'reviews.path_instructions.1.instructions')
    if (i === undefined) throw new Error('기대한 오류가 없다')
    expect(i.line).toBe(6)
    expect(formatIssue(i)).toContain('6:')
  })

  it('입력을 변형하지 않는다 (useDefaults는 사본에만 적용)', () => {
    const input = { reviews: {} }
    const r = validateConfig(input)
    expect(r.ok).toBe(true)
    expect(input).toEqual({ reviews: {} })
    expect(r.value?.reviews?.profile).toBe('chill')
  })
})
