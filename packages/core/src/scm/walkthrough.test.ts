import { describe, expect, it } from 'vitest'
import type { Finding } from '../finding.js'
import { readMarker, WALKTHROUGH_MARKER } from './render.js'
import {
  FILE_CHANGE_LIMIT,
  overFileLimit,
  partitionByProfile,
  profileOf,
  renderFullWalkthrough,
  togglesFrom,
  type WalkthroughData,
} from './walkthrough.js'

const finding = (over: Partial<Finding> = {}): Finding => ({
  id: 'f1',
  fingerprint: 'fp1',
  file: 'src/a.ts',
  lineStart: 10,
  lineEnd: 10,
  type: 'Potential issue',
  severity: 'major',
  category: 'functional correctness',
  effort: { effort: 'low', reward: 'high' },
  confidence: 0.9,
  verdict: 'CONFIRMED',
  shortSummary: '요약',
  summary: 'summary',
  failureScenario: 'fs',
  agentPrompt: 'ap',
  provenance: { dimension: 'correctness' },
  ...over,
})

const render = (over: Partial<Parameters<typeof renderFullWalkthrough>[0]> = {}): string =>
  renderFullWalkthrough({ reviewKey: 'k', findings: [], files: ['a.ts'], ...over })

const fullData: WalkthroughData = {
  highLevelSummary: '요약 본문',
  changedFilesSummary: [{ files: ['src/a.ts'], summary: '로직 변경' }],
  sequenceDiagrams: ['sequenceDiagram\n  A->>B: call'],
  effort: { score: 3, minutes: 12, rationale: '교차 파일 변경' },
  relatedIssues: [{ ref: '#9', title: '관련', why: '같은 모듈' }],
  linkedIssueAssessment: [{ ref: '#3', addressed: false, gap: 'B 경로 미수정' }],
  relatedPrs: [{ ref: '#7', title: '이전 PR', why: '같은 파일' }],
  suggestedLabels: ['bug', 'core'],
  suggestedReviewers: [{ login: 'alice', reason: '이 파일 최근 기여자' }],
  reviewStatus: ['테스트 파일은 건너뛰었다'],
  poem: '시 한 줄',
  fortune: '운세',
}

describe('설정 토글 기본값', () => {
  it('스키마 기본값을 따른다', () => {
    const t = togglesFrom({})
    expect(t.changedFilesSummary).toBe(true)
    expect(t.sequenceDiagrams).toBe(true)
    expect(t.estimateEffort).toBe(true)
    expect(t.relatedIssues).toBe(true)
    expect(t.assessLinkedIssues).toBe(true)
    expect(t.relatedPrs).toBe(true)
    expect(t.suggestedLabels).toBe(true)
    expect(t.suggestedReviewers).toBe(true)
    expect(t.reviewStatus).toBe(true)
    expect(t.fortune).toBe(true)
    expect(t.collapse).toBe(true)
  })

  it('poem 만 기본 false 다 (스키마가 정본 — 문서 본문과 어긋난다)', () => {
    expect(togglesFrom({}).poem).toBe(false)
  })

  it('설정으로 끌 수 있다', () => {
    const t = togglesFrom({ reviews: { sequence_diagrams: false, poem: true } })
    expect(t.sequenceDiagrams).toBe(false)
    expect(t.poem).toBe(true)
  })
})

describe('profile', () => {
  it('기본은 chill', () => {
    expect(profileOf({})).toBe('chill')
  })

  it('quiet·assertive 를 읽는다', () => {
    expect(profileOf({ reviews: { profile: 'quiet' } })).toBe('quiet')
    expect(profileOf({ reviews: { profile: 'assertive' } })).toBe('assertive')
  })
})

describe('quiet 은 finding 을 버리지 않고 옮긴다', () => {
  const fs = [
    finding({ id: 'c', severity: 'critical' }),
    finding({ id: 'm', severity: 'major' }),
    finding({ id: 'n', severity: 'minor' }),
    finding({ id: 't', severity: 'trivial' }),
  ]

  it('chill 은 전부 인라인이다', () => {
    const { inline, collapsed } = partitionByProfile(fs, 'chill')
    expect(inline).toHaveLength(4)
    expect(collapsed).toHaveLength(0)
  })

  it('quiet 은 critical·major 만 인라인에 두고 나머지를 옮긴다', () => {
    // 게이트는 버리고 profile 은 재배치한다 (ADR-0009).
    const { inline, collapsed } = partitionByProfile(fs, 'quiet')
    expect(inline.map((f) => f.id)).toEqual(['c', 'm'])
    expect(collapsed.map((f) => f.id)).toEqual(['n', 't'])
    // 합이 원래 개수와 같다 — 하나도 잃지 않았다
    expect(inline.length + collapsed.length).toBe(fs.length)
  })

  it('quiet 워크스루가 접힌 섹션에 낮은 심각도를 싣는다', () => {
    const body = render({ findings: fs, config: { reviews: { profile: 'quiet' } } })
    expect(body).toContain('낮은 심각도 2개 (quiet 프로파일)')
    // 옮겨진 finding 도 본문에 남아 있다
    expect(body).toContain('<details>')
  })
})

describe('파일 수 한도', () => {
  it('한도를 넘으면 경고한다', () => {
    expect(overFileLimit(FILE_CHANGE_LIMIT + 1)).toBe(true)
    expect(overFileLimit(FILE_CHANGE_LIMIT)).toBe(false)
  })

  it('워크스루에 그 사실을 적는다 (조용히 일부만 리뷰하지 않는다)', () => {
    const body = render({ files: Array.from({ length: 301 }, (_, i) => `f${i}.ts`) })
    expect(body).toContain('한도(300)를 넘었다')
  })
})

describe('11 섹션 렌더', () => {
  it('전부 켜면 전부 나온다', () => {
    const body = render({
      findings: [finding()],
      data: fullData,
      config: { reviews: { poem: true, high_level_summary_in_walkthrough: true } },
    })
    expect(body).toContain('요약 본문')
    expect(body).toContain('변경 파일 요약')
    expect(body).toContain('```mermaid')
    expect(body).toContain('리뷰 난이도 3/5')
    expect(body).toContain('예상 12분')
    expect(body).toContain('링크된 이슈 평가')
    expect(body).toContain('관련 이슈')
    expect(body).toContain('관련 PR')
    expect(body).toContain('제안 라벨')
    expect(body).toContain('제안 리뷰어')
    expect(body).toContain('리뷰 상태')
    expect(body).toContain('🐰 시')
  })

  it('난이도를 시각적으로 표시한다', () => {
    const body = render({ data: { effort: { score: 2 } } })
    expect(body).toContain('●●○○○')
  })

  it('섹션을 끄면 그것만 빠진다', () => {
    const body = render({
      data: fullData,
      config: { reviews: { sequence_diagrams: false, suggested_labels: false } },
    })
    expect(body).not.toContain('```mermaid')
    expect(body).not.toContain('제안 라벨')
    expect(body).toContain('관련 이슈')
  })

  it('데이터가 없는 섹션은 만들지 않는다', () => {
    const body = render({ data: {} })
    expect(body).not.toContain('시퀀스 다이어그램')
    expect(body).not.toContain('제안 리뷰어')
  })

  it('요약은 기본적으로 워크스루에 넣지 않는다 (PR 설명에 쓴다)', () => {
    const body = render({ data: { highLevelSummary: '요약 본문' } })
    expect(body).not.toContain('요약 본문')
  })

  it('collapse_walkthrough 를 끄면 섹션이 펼쳐진다', () => {
    const open = render({ data: fullData, config: { reviews: { collapse_walkthrough: false } } })
    expect(open).toContain('<details open>')
  })

  it('링크된 이슈 미해결을 표시한다', () => {
    const body = render({ data: fullData })
    expect(body).toContain('#3 ⚠️ 미해결')
    expect(body).toContain('B 경로 미수정')
  })

  it('해결된 이슈는 체크로 표시한다', () => {
    const body = render({ data: { linkedIssueAssessment: [{ ref: '#1', addressed: true }] } })
    expect(body).toContain('#1 ✅ 해결됨')
  })

  it('마커를 반드시 심는다', () => {
    expect(readMarker(render({ data: fullData }), WALKTHROUGH_MARKER)).toBe('k')
  })

  it('표를 깨뜨리는 파이프를 이스케이프한다', () => {
    const body = render({ data: { changedFilesSummary: [{ files: ['a.ts'], summary: 'a | b' }] } })
    expect(body).toContain('a \\| b')
  })

  it('여러 파일을 한 행으로 통합한다', () => {
    // "소스 1 + 로컬라이제이션 27 → 2행"
    const body = render({
      data: {
        changedFilesSummary: [{ files: ['a.ts', 'b.ts', 'c.ts'], summary: '로컬라이제이션 갱신' }],
      },
    })
    expect(body).toContain('a.ts 외 2개')
  })
})

describe('진행 중 표시', () => {
  it('fortune 만 내고 끝낸다', () => {
    const body = render({ inProgress: true, data: fullData })
    expect(body).toContain('진행 중')
    expect(body).toContain('운세')
    // 아직 결과가 없으므로 표를 만들지 않는다
    expect(body).not.toContain('리뷰 난이도')
  })

  it('fortune 을 끄면 넣지 않는다', () => {
    const body = render({
      inProgress: true,
      data: fullData,
      config: { reviews: { in_progress_fortune: false } },
    })
    expect(body).not.toContain('운세')
  })

  it('진행 중에도 마커를 심는다 (완료 시 같은 코멘트를 갱신한다)', () => {
    expect(readMarker(render({ inProgress: true }), WALKTHROUGH_MARKER)).toBe('k')
  })
})

describe('✨ Finishing Touches 자리', () => {
  const base = { reviewKey: 'k', findings: [], files: ['a.ts'] }

  it('주면 낸다', () => {
    const out = renderFullWalkthrough({ ...base, touchesSection: '### ✨ x\n\n- [ ] y' })
    expect(out).toContain('### ✨ x')
    expect(out).toContain('- [ ] y')
  })

  it('안 주면 빈 섹션을 만들지 않는다', () => {
    expect(renderFullWalkthrough(base)).not.toContain('✨')
  })

  it('빈 문자열도 섹션을 만들지 않는다 — 조건이 안 맞으면 renderTouches 가 빈 문자열을 준다', () => {
    expect(renderFullWalkthrough({ ...base, touchesSection: '   ' })).not.toContain('✨')
  })

  it('마커 앞에 온다 — 마커는 항상 마지막이어야 멱등성이 유지된다', () => {
    const out = renderFullWalkthrough({ ...base, touchesSection: '### ✨ x' })
    expect(out.indexOf('### ✨ x')).toBeLessThan(out.indexOf('veriqo:walkthrough'))
  })

  it('리뷰 상태 뒤, 시 앞이다', () => {
    const out = renderFullWalkthrough({
      ...base,
      touchesSection: '### ✨ x',
      toolsRan: ['biome'],
      config: { reviews: { poem: true } },
      data: { poem: '토끼' },
    })
    expect(out.indexOf('리뷰 상태')).toBeLessThan(out.indexOf('### ✨ x'))
    expect(out.indexOf('### ✨ x')).toBeLessThan(out.indexOf('🐰 시'))
  })
})

describe('마커 위조 방어', () => {
  /**
   * 워크스루에는 리포가 통제하는 문자열이 들어온다 — 커밋 제목(관련 PR),
   * 이슈 제목(관련 이슈), 모델이 리포를 읽고 쓴 요약. 그중 하나가
   * `<!-- veriqo:walkthrough:x -->` 를 담으면 `readMarker` 가 먼저 나온 것을
   * 읽어 마커를 탈취한다. 그러면 다음 리뷰가 자기 코멘트를 못 찾고 중복을 만든다.
   *
   * 실측으로 확인했다: 커밋 제목 하나로 `readMarker` 가 `HIJACKED` 를 돌려줬다.
   */
  const hijack = '<!-- veriqo:walkthrough:HIJACKED -->'

  it('관련 PR 제목의 위조 마커가 통하지 않는다', () => {
    const body = renderFullWalkthrough({
      reviewKey: 'REAL',
      findings: [],
      files: ['a.ts'],
      excludedCount: 0,
      config: {},
      data: { relatedPrs: [{ ref: '#1', title: `chore: cleanup ${hijack}`, why: 'x' }] },
    })
    expect(readMarker(body, 'veriqo:walkthrough')).toBe('REAL')
    expect(body).not.toContain('HIJACKED')
  })

  it('관련 이슈 제목도 마찬가지다', () => {
    const body = renderFullWalkthrough({
      reviewKey: 'REAL',
      findings: [],
      files: ['a.ts'],
      excludedCount: 0,
      config: {},
      data: { relatedIssues: [{ ref: '#2', title: `버그 ${hijack}`, why: 'x' }] },
    })
    expect(readMarker(body, 'veriqo:walkthrough')).toBe('REAL')
  })

  it('모델 요약에 섞여 들어와도 막는다 — 필드마다 막지 않고 통째로 지운다', () => {
    const body = renderFullWalkthrough({
      reviewKey: 'REAL',
      findings: [],
      files: ['a.ts'],
      excludedCount: 0,
      config: { reviews: { high_level_summary_in_walkthrough: true } },
      data: { highLevelSummary: `요약 ${hijack}` },
    })
    expect(readMarker(body, 'veriqo:walkthrough')).toBe('REAL')
  })

  it('본문 끝에 우리 마커가 정확히 하나 남는다', () => {
    const body = renderFullWalkthrough({
      reviewKey: 'REAL',
      findings: [],
      files: ['a.ts'],
      excludedCount: 0,
      config: {},
      data: { relatedPrs: [{ ref: '#1', title: `x ${hijack}`, why: 'y' }] },
    })
    expect(body.match(/<!--/g)?.length).toBe(1)
    expect(body.trimEnd().endsWith('-->')).toBe(true)
  })
})
