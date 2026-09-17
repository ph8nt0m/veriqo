import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type {
  DiffFile,
  HeldFindingView,
  LearningEntry,
  MergeReadiness,
  OrgEntry,
  RepoEntry,
  ReviewListItem,
  StackLayer,
  StackResponse,
  Triaged,
  ViewableFinding,
  ViewStatus,
} from '../types'
import { formatProgress } from '../useEvents'
import { Banner, StaleBuildBanner } from './Banner'
import { Changes, countLines, FileBlock, type FindingMark, marksFor } from './Changes'
import { Detail, Diff, diffClass, splitPatchLines } from './Detail'
import { Empty } from './Empty'
import { Filters } from './Filters'
import { optionLabel } from './Header'
import { Held } from './Held'
import { Learnings, metaOf } from './Learnings'
import { Orgs, stateOf } from './Orgs'
import { Peek, symbolFromSelection } from './Peek'
import { Readiness } from './Readiness'
import { Runs } from './Runs'
import { Stack } from './Stack'
import { Triage } from './Triage'

/**
 * 표시 컴포넌트를 서버 렌더해 **런타임 크래시를 브라우저 없이 잡는다.**
 *
 * jsdom 을 붙이지 않는 이유: 여기서 확인하려는 것은 상호작용이 아니라
 * "빠진 필드나 undefined 접근으로 트리가 터지지 않는가"다. 정적 렌더가 그것을
 * 잡고, 상호작용 로직은 `select.ts`·`route.ts`·`api.ts` 에서 순수 함수로 검사한다.
 */

const finding = (over: Partial<ViewableFinding> = {}): ViewableFinding =>
  ({
    id: 'f1',
    file: 'packages/core/src/review/run.ts',
    lineStart: 712,
    lineEnd: 719,
    type: 'Potential issue',
    severity: 'critical',
    category: 'security and privacy',
    effort: { effort: 'low', reward: 'high' },
    confidence: 0.92,
    verdict: 'CONFIRMED',
    shortSummary: 'CSRF 토큰이 타이밍 안전 비교를 쓰지 않는다',
    summary: '토큰 비교가 === 이므로 응답 시간이 달라진다',
    failureScenario: '토큰 후보를 반복 전송하면 응답 시간 차이로 앞 바이트를 알아낼 수 있다',
    agentPrompt: 'timingSafeEqual 로 바꾸라',
    provenance: { dimension: 'security' },
    ...over,
  }) as ViewableFinding

const triaged = (over: Partial<Triaged> = {}): Triaged => ({
  blockers: [],
  highPriority: [],
  pending: [],
  advisory: [],
  ...over,
})

const readiness = (over: Partial<MergeReadiness> = {}): MergeReadiness => ({
  band: 'Blocked',
  confidence: 'medium',
  drivers: [
    { severity: 'critical', status: 'open', summary: '토큰 비교', findingId: 'f1' },
    { severity: 'minor', status: 'superseded', summary: '삼항 연산자', findingId: 'f2' },
  ],
  rationale: 'critical 1개가 머지를 막는다',
  ...over,
})

const noop = (): void => {}

describe('배너 렌더', () => {
  it('success 는 아무것도 그리지 않는다', () => {
    expect(renderToStaticMarkup(<Banner status="success" />)).toBe('')
  })

  it('나머지 다섯 상태가 모두 렌더된다', () => {
    for (const s of ['error', 'skipped', 'rate_limited', 'cancelled', 'running'] as ViewStatus[]) {
      const html = renderToStaticMarkup(<Banner status={s} statusDetail="상세" />)
      expect(html, s).toContain('banner')
      expect(html, s).toContain('상세')
    }
  })

  it('실패한 런의 배너는 alert 로 알린다 — 진행 중은 status 다', () => {
    expect(renderToStaticMarkup(<Banner status="error" />)).toContain('role="alert"')
    expect(renderToStaticMarkup(<Banner status="running" />)).toContain('role="status"')
  })
})

describe('readiness 렌더', () => {
  it('밴드·confidence·rationale·drivers 를 모두 그린다', () => {
    const html = renderToStaticMarkup(<Readiness readiness={readiness()} />)
    expect(html).toContain('Blocked')
    expect(html).toContain('confidence medium')
    expect(html).toContain('머지를 막는다')
    expect(html).toContain('superseded')
  })

  it('confidence 가 무엇을 수식하는지 적는다', () => {
    const html = renderToStaticMarkup(
      <Readiness readiness={readiness({ band: 'Ready', confidence: 'low' })} />,
    )
    // low-confidence Ready 를 "괜찮다"로 읽게 두면 안 된다. **전문을 확인한다** —
    // 토글 버튼에도 "근거"라는 글자가 있어서, 부분 문자열로 보면 카드가 접혀
    // 주석이 아예 없어도 이 테스트가 통과한다.
    expect(html).toContain('판단할 근거를 충분히 보지 못했다')
  })

  it('Ready + high 일 때만 접힌다 — 접기가 나쁜 소식을 덮으면 안 된다', () => {
    const open = (over: Partial<MergeReadiness>): boolean =>
      renderToStaticMarkup(<Readiness readiness={readiness(over)} />).includes(
        'aria-expanded="true"',
      )
    expect(open({ band: 'Ready', confidence: 'high' }), 'Ready+high').toBe(false)
    expect(open({ band: 'Ready', confidence: 'low' }), 'Ready+low').toBe(true)
    expect(open({ band: 'Ready', confidence: 'medium' }), 'Ready+medium').toBe(true)
    expect(open({ band: 'Blocked', confidence: 'high' }), 'Blocked+high').toBe(true)
  })

  it('접혀 있어도 밴드와 rationale 은 보인다 — 판정을 숨기지 않는다', () => {
    const html = renderToStaticMarkup(
      <Readiness readiness={readiness({ band: 'Ready', confidence: 'high' })} />,
    )
    expect(html).toContain('Ready')
    expect(html).toContain('머지를 막는다')
    // 주석과 driver 는 토글 뒤에 있다.
    expect(html).not.toContain('판정 근거를 충분히 봤다')
  })

  it('drivers 가 없어도 터지지 않는다', () => {
    expect(renderToStaticMarkup(<Readiness readiness={readiness({ drivers: [] })} />)).toContain(
      'Blocked',
    )
  })

  it('drivers 가 많으면 접고 나머지 수를 적는다', () => {
    const many = Array.from({ length: 9 }, (_, i) => ({
      severity: 'minor' as const,
      status: 'open' as const,
      summary: `d${i}`,
      findingId: `f${i}`,
    }))
    expect(renderToStaticMarkup(<Readiness readiness={readiness({ drivers: many })} />)).toContain(
      '그 밖에 3개',
    )
  })
})

describe('필터 렌더', () => {
  it('버킷과 토글을 그리고 숨긴 수를 적는다', () => {
    const html = renderToStaticMarkup(
      <Filters
        buckets={[
          { severity: 'critical', count: 2 },
          { severity: 'minor', count: 5 },
        ]}
        total={7}
        visible={5}
        severity="minor"
        hideResolved={false}
        hideOutdated
        onSeverity={noop}
        onHideResolved={noop}
        onHideOutdated={noop}
      />,
    )
    expect(html).toContain('전체 7')
    expect(html).toContain('critical 2')
    expect(html).toContain('2개 숨김')
    expect(html).toContain('<legend')
  })

  it('스냅샷 데이터가 없으면 토글을 잠근다', () => {
    // 동작하는 것처럼 보이는 토글은 없는 토글보다 나쁘다 — 켜 놓고
    // "해결된 것이 없구나"로 잘못 읽는다.
    const html = renderToStaticMarkup(
      <Filters
        buckets={[]}
        total={0}
        visible={0}
        hideResolved={false}
        hideOutdated={false}
        onSeverity={noop}
        onHideResolved={noop}
        onHideOutdated={noop}
      />,
    )
    expect(html).toContain('disabled')
    expect(html).toContain('P16')
  })

  it('스냅샷이 준비되면 잠금을 푼다', () => {
    const html = renderToStaticMarkup(
      <Filters
        buckets={[]}
        total={0}
        visible={0}
        hideResolved={false}
        hideOutdated={false}
        snapshotsReady
        onSeverity={noop}
        onHideResolved={noop}
        onHideOutdated={noop}
      />,
    )
    expect(html).not.toContain('disabled')
  })

  it('버킷이 없어도 전체 버튼은 남는다', () => {
    const html = renderToStaticMarkup(
      <Filters
        buckets={[]}
        total={0}
        visible={0}
        hideResolved={false}
        hideOutdated={false}
        onSeverity={noop}
        onHideResolved={noop}
        onHideOutdated={noop}
      />,
    )
    expect(html).toContain('전체 0')
  })
})

describe('triage 렌더', () => {
  it('4섹션을 triage 순서로 그린다 — 빈 섹션도 그린다', () => {
    const html = renderToStaticMarkup(
      <Triage triaged={triaged({ blockers: [finding()] })} onSelect={noop} />,
    )
    for (const label of ['Blockers', 'High priority', 'Pending', 'Advisory']) {
      expect(html, label).toContain(label)
    }
    expect(html.indexOf('Blockers')).toBeLessThan(html.indexOf('Advisory'))
  })

  it('빈 섹션에 독립 빈 화면 스타일을 씌우지 않는다', () => {
    // `.empty` 를 그대로 쓰면 점선 테두리와 가운데 정렬이 함께 걸려
    // 섹션이 커다란 상자로 그려진다.
    const html = renderToStaticMarkup(<Triage triaged={triaged()} onSelect={noop} />)
    expect(html).toContain('section section-empty')
    expect(html).not.toContain('class="section empty"')
  })

  it('PLAUSIBLE 에만 배지를 붙인다', () => {
    const withPlausible = renderToStaticMarkup(
      <Triage
        triaged={triaged({ pending: [finding({ verdict: 'PLAUSIBLE' })] })}
        onSelect={noop}
      />,
    )
    expect(withPlausible).toContain('plausible')
    const confirmed = renderToStaticMarkup(
      <Triage triaged={triaged({ blockers: [finding()] })} onSelect={noop} />,
    )
    expect(confirmed).not.toContain('>plausible<')
  })

  it('해결됨·오래됨 라벨을 그린다', () => {
    const html = renderToStaticMarkup(
      <Triage
        triaged={triaged({ advisory: [finding({ resolved: true, outdated: true })] })}
        onSelect={noop}
      />,
    )
    expect(html).toContain('해결됨')
    expect(html).toContain('오래됨')
  })

  it('한 줄짜리 finding 은 범위를 쓰지 않는다', () => {
    const html = renderToStaticMarkup(
      <Triage
        triaged={triaged({ blockers: [finding({ lineStart: 5, lineEnd: 5 })] })}
        onSelect={noop}
      />,
    )
    expect(html).toContain(':5')
    expect(html).not.toContain(':5-5')
  })
})

describe('상세 렌더', () => {
  it('실패 시나리오·provenance·수정 지시문을 모두 그린다', () => {
    const html = renderToStaticMarkup(
      <Detail finding={finding()} onClose={noop} onDismiss={noop} dismissing={false} />,
    )
    expect(html).toContain('실패 시나리오')
    expect(html).toContain('응답 시간 차이')
    expect(html).toContain('provenance')
    expect(html).toContain('수정 지시문')
    expect(html).toContain('security')
  })

  it('선택 필드가 없어도 터지지 않는다', () => {
    const html = renderToStaticMarkup(
      <Detail finding={finding()} onClose={noop} onDismiss={noop} dismissing={false} />,
    )
    expect(html).not.toContain('undefined')
  })

  it('보안 신호와 패치가 있으면 그린다', () => {
    const html = renderToStaticMarkup(
      <Detail
        finding={finding({
          reachability: 'internal',
          exploitability: 'difficult',
          estimatedReviewMinutes: 4,
          suggestedPatch: '--- a/x\n+++ b/x\n@@ -1 +1 @@\n-old\n+new\n',
          comment: '사람이 읽는 코멘트',
          provenance: {
            dimension: 'security',
            ruleSource: '.veriqo/rules.md:12',
            linterSource: 'eslint:no-eval',
            verifiedBy: 'adversarial-verify',
          },
        })}
        onClose={noop}
        onDismiss={noop}
        dismissing={false}
      />,
    )
    expect(html).toContain('internal')
    expect(html).toContain('difficult')
    expect(html).toContain('.veriqo/rules.md:12')
    expect(html).toContain('eslint:no-eval')
    expect(html).toContain('4분')
    expect(html).toContain('class="add"')
    expect(html).toContain('class="del"')
  })

  it('무시 중에는 버튼을 잠근다', () => {
    const html = renderToStaticMarkup(
      <Detail finding={finding()} onClose={noop} onDismiss={noop} dismissing />,
    )
    expect(html).toContain('disabled')
    expect(html).toContain('무시 중')
  })
})

describe('diff 색칠', () => {
  it('헤더를 추가·삭제로 착각하지 않는다', () => {
    // 순서를 뒤집으면 모든 패치의 첫 두 줄이 초록·빨강이 된다.
    expect(diffClass('+++ b/x.ts')).toBe('')
    expect(diffClass('--- a/x.ts')).toBe('')
    expect(diffClass('@@ -1 +1 @@')).toBe('hunk')
    expect(diffClass('+added')).toBe('add')
    expect(diffClass('-removed')).toBe('del')
    expect(diffClass(' context')).toBe('')
  })
})

describe('런 목록 렌더', () => {
  const run = (over: Partial<ReviewListItem> = {}): ReviewListItem => ({
    id: 1,
    reviewKey: 'k',
    patchId: 'p',
    status: 'success',
    trigger: 'cli',
    startedAt: Math.floor(Date.now() / 1000) - 120,
    costUsd: 6.85,
    durationMs: 84_800,
    findings: 7,
    bySeverity: { critical: 2, major: 3, minor: 1, trivial: 1 },
    ...over,
  })

  it('success 는 severity 분포를 보여준다', () => {
    const html = renderToStaticMarkup(<Runs reviews={[run()]} onSelect={noop} />)
    expect(html).toContain('2분 전')
    expect(html).toContain('$6.85')
    expect(html).toContain('sev-chips')
  })

  it('success 가 아닌 런은 개수를 쓰지 않는다', () => {
    // 0 이 "결함 없음"으로 읽히는 자리다.
    const html = renderToStaticMarkup(
      <Runs reviews={[run({ status: 'error', findings: 0, bySeverity: {} })]} onSelect={noop} />,
    )
    expect(html).toContain('오류')
    expect(html).not.toContain('sev-chips')
    expect(html).not.toContain('깨끗')
  })

  it('결함이 없는 success 는 깨끗하다고 쓴다', () => {
    const html = renderToStaticMarkup(
      <Runs reviews={[run({ findings: 0, bySeverity: {} })]} onSelect={noop} />,
    )
    expect(html).toContain('깨끗')
  })

  it('빈 목록을 설명한다', () => {
    expect(renderToStaticMarkup(<Runs reviews={[]} onSelect={noop} />)).toContain(
      '아직 리뷰가 없다',
    )
  })
})

describe('조직 감시 설정', () => {
  const org = (over: Partial<OrgEntry> = {}): OrgEntry => ({
    org: 'acme',
    enabled: true,
    intervalSeconds: 60,
    maxPerCycle: 5,
    commands: true,
    ...over,
  })

  it('감시 루프가 꺼져 있으면 알린다 — 켜 놓고 기다리게 두지 않는다', () => {
    const html = renderToStaticMarkup(
      <Orgs
        orgs={[org()]}
        watching={false}
        running={[]}
        busy={false}
        onToggle={noop}
        onFailOn={noop}
        onAdd={noop}
        onRemove={noop}
      />,
    )
    expect(html).toContain('감시 루프가 꺼져 있다')
    expect(html).toContain('저장되지만')
  })

  it('돌고 있으면 경고하지 않는다', () => {
    const html = renderToStaticMarkup(
      <Orgs
        orgs={[org()]}
        watching
        running={[]}
        busy={false}
        onToggle={noop}
        onFailOn={noop}
        onAdd={noop}
        onRemove={noop}
      />,
    )
    expect(html).not.toContain('감시 루프가 꺼져 있다')
  })

  it('조직이 없으면 그렇게 쓴다', () => {
    const html = renderToStaticMarkup(
      <Orgs
        orgs={[]}
        watching
        busy={false}
        running={[]}
        onToggle={noop}
        onFailOn={noop}
        onAdd={noop}
        onRemove={noop}
      />,
    )
    expect(html).toContain('감시 중인 조직이 없다')
    // 조직이 없으면 루프 경고도 의미가 없다
    expect(html).not.toContain('감시 루프가 꺼져 있다')
  })

  it('켜면 실제로 게시된다고 경고한다', () => {
    // 추가하는 순간 리뷰가 돌고 PR 에 코멘트가 달린다 — 모르고 켜면 안 된다.
    const html = renderToStaticMarkup(
      <Orgs
        orgs={[]}
        watching
        busy={false}
        running={[]}
        onToggle={noop}
        onFailOn={noop}
        onAdd={noop}
        onRemove={noop}
      />,
    )
    expect(html).toContain('실제 리뷰가 돌고')
    expect(html).toContain('나중에 켤 수 있다')
  })

  it('전부 꺼져 있으면 그렇게 알린다 — 켠 줄 알고 기다리면 안 된다', () => {
    const html = renderToStaticMarkup(
      <Orgs
        orgs={[org({ enabled: false })]}
        watching
        busy={false}
        running={[]}
        onToggle={noop}
        onFailOn={noop}
        onAdd={noop}
        onRemove={noop}
      />,
    )
    expect(html).toContain('체크박스를 켜야 리뷰가 돈다')
  })

  it('하나라도 켜져 있으면 그 안내를 내리지 않는다', () => {
    const html = renderToStaticMarkup(
      <Orgs
        orgs={[org()]}
        watching
        busy={false}
        running={[]}
        onToggle={noop}
        onFailOn={noop}
        onAdd={noop}
        onRemove={noop}
      />,
    )
    expect(html).not.toContain('체크박스를 켜야')
  })

  it('설정을 요약해 보여준다', () => {
    const html = renderToStaticMarkup(
      <Orgs
        orgs={[org({ intervalSeconds: 30, maxPerCycle: 3 })]}
        watching
        running={[]}
        busy={false}
        onToggle={noop}
        onFailOn={noop}
        onAdd={noop}
        onRemove={noop}
      />,
    )
    expect(html).toContain('30초마다')
    expect(html).toContain('3개')
    expect(html).toContain('명령 감지')
  })

  it('오류를 마지막 폴링 시각보다 먼저 보여준다', () => {
    // "3분 전 폴링" 만 보이면 실패하고 있다는 사실이 묻힌다.
    expect(stateOf(org({ lastPolledAt: 1, lastError: 'gh 실패' }), [])).toContain('실패')
  })

  it('폴링 중을 표시한다', () => {
    expect(stateOf(org(), ['acme'])).toContain('폴링 중')
  })

  it('꺼진 조직은 꺼짐이다', () => {
    expect(stateOf(org({ enabled: false }), ['acme'])).toBe('꺼짐')
  })

  it('아직 안 돌았으면 그렇게 쓴다 — 0 으로 추측하지 않는다', () => {
    expect(stateOf(org(), [])).toContain('아직 돌지 않았다')
  })
})

describe('진행 이벤트 포맷', () => {
  it('정적분석 도구 수를 개수로 쓴다 — 이름을 늘어놓지 않는다', () => {
    const line = formatProgress(
      JSON.stringify({
        kind: 'analysis_done',
        ran: ['tsc', 'biome', 'eslint', 'knip'],
        diagnostics: 12,
      }),
    )
    expect(line).toBe('정적분석 4종 — 진단 12개')
  })

  it('깨진 이벤트를 버린다 — 진행 표시가 화면을 막으면 안 된다', () => {
    expect(formatProgress('{not json')).toBeUndefined()
  })
})

describe('리포 선택기', () => {
  it('마지막 런 상태를 드러낸다', () => {
    // 개수만 보이면 마지막 런이 오류인 리포가 정상 리포와 똑같이 보인다.
    const bad = optionLabel({
      repoId: 'github.com/acme/two',
      trusted: false,
      reviews: 12,
      lastStartedAt: 1,
      lastStatus: 'error',
    })
    expect(bad).toContain('오류')
    expect(
      optionLabel({
        repoId: 'github.com/acme/one',
        trusted: false,
        reviews: 12,
        lastStartedAt: 1,
        lastStatus: 'success',
      }),
    ).toBe('github.com/acme/one (12)')
  })
})

describe('빈 화면 렌더', () => {
  it('성공한 빈 화면과 실패한 빈 화면이 다른 말을 한다', () => {
    const okHtml = renderToStaticMarkup(
      <Empty status="success" total={0} filtered={false} onClearFilter={noop} />,
    )
    const badHtml = renderToStaticMarkup(
      <Empty status="error" total={0} filtered={false} onClearFilter={noop} />,
    )
    expect(okHtml).not.toBe(badHtml)
    expect(badHtml).toContain('확인되지 않았다')
  })

  it('필터가 걸렀으면 해제 버튼을 준다', () => {
    const html = renderToStaticMarkup(
      <Empty status="success" total={14} filtered onClearFilter={noop} />,
    )
    expect(html).toContain('필터 해제')
  })

  it('필터가 없으면 해제 버튼을 주지 않는다', () => {
    const html = renderToStaticMarkup(
      <Empty status="success" total={0} filtered={false} onClearFilter={noop} />,
    )
    expect(html).not.toContain('필터 해제')
  })
})

describe('Learnings', () => {
  const stats = { total: 3, active: 1, neverUsed: 2, createdThisWeek: 3 }
  const l = (over: Partial<LearningEntry> = {}): LearningEntry => ({
    id: 1,
    repoId: 'r',
    text: '에러를 삼키지 마라',
    scope: 'auto',
    status: 'approved',
    source: 'chat',
    prScoped: false,
    usageCount: 0,
    createdAt: 1,
    updatedAt: 1,
    ...over,
  })
  const noop = () => {}
  const render = (learnings: LearningEntry[], filter = {}) =>
    renderToStaticMarkup(
      <Learnings
        learnings={learnings}
        stats={stats}
        filter={filter}
        busy={false}
        onFilter={noop}
        onEdit={noop}
        onDelete={noop}
        onStatus={noop}
        onPurge={noop}
      />,
    )

  it('KPI 4개를 낸다', () => {
    const h = render([])
    for (const label of ['전체', '30일 내 사용', '한 번도 안 씀', '이번 주 생성']) {
      expect(h).toContain(label)
    }
  })

  it('안 쓴 것이 있으면 강조한다', () => {
    expect(render([])).toContain('kpi warn')
  })

  it('path instructions 가 이긴다는 것을 말한다 — 안 먹는 이유 1위다', () => {
    expect(render([])).toContain('path instructions')
  })

  it('필터가 걸렸으면 빈 상태 문구가 다르다', () => {
    expect(render([])).toContain('learning 이 아직 없다')
    expect(render([], { status: 'pending' as const })).toContain('이 필터에 맞는')
  })

  it('상태를 글자로 낸다 — 색만으로 구분하면 색각 이상에서 사라진다', () => {
    expect(render([l({ status: 'pending' })])).toContain('대기')
    expect(render([l({ status: 'approved' })])).toContain('적용')
  })

  it('대기 중인 것만 승인 버튼을 낸다', () => {
    expect(render([l({ status: 'pending' })])).toContain('승인')
    expect(render([l({ status: 'approved' })])).not.toContain('>승인<')
  })

  it('learning 이 없으면 전부 삭제를 내지 않는다', () => {
    const h = renderToStaticMarkup(
      <Learnings
        learnings={[]}
        stats={{ total: 0, active: 0, neverUsed: 0, createdThisWeek: 0 }}
        filter={{}}
        busy={false}
        onFilter={noop}
        onEdit={noop}
        onDelete={noop}
        onStatus={noop}
        onPurge={noop}
      />,
    )
    expect(h).not.toContain('전부 삭제')
  })
})

describe('learning 메타', () => {
  const base: LearningEntry = {
    id: 1,
    repoId: 'r',
    text: 't',
    scope: 'auto',
    status: 'approved',
    source: 'chat',
    prScoped: false,
    usageCount: 0,
    createdAt: 1,
    updatedAt: 1,
  }

  it('한 번도 안 쓴 것을 시각으로 위장하지 않는다 — "56년 전"이 나오면 거짓이다', () => {
    const m = metaOf(base)
    expect(m).toContain('한 번도 안 씀')
    expect(m).not.toContain('전')
  })

  it('쓴 것은 횟수와 시각을 낸다', () => {
    const m = metaOf({ ...base, usageCount: 3, lastUsedAt: Math.floor(Date.now() / 1000) })
    expect(m).toContain('사용 3회')
    expect(m).toContain('사용')
  })

  it('PR 한정을 말한다', () => {
    expect(metaOf({ ...base, prScoped: true, sourcePrNumber: 7 })).toContain('#7 한정')
  })

  it('머지된 뒤에는 PR 한정을 말하지 않는다', () => {
    expect(metaOf({ ...base, prScoped: false, sourcePrNumber: 7 })).not.toContain('한정')
  })
})

describe('Learnings 필터 칩', () => {
  const noop = () => {}
  const stats = { total: 1, active: 0, neverUsed: 1, createdThisWeek: 1 }
  const chips = (filter: { status?: 'pending' | 'approved' | 'rejected' }) =>
    renderToStaticMarkup(
      <Learnings
        learnings={[]}
        stats={stats}
        filter={filter}
        busy={false}
        onFilter={noop}
        onEdit={noop}
        onDelete={noop}
        onStatus={noop}
        onPurge={noop}
      />,
    )

  it('켜짐을 aria-pressed 로 표시한다 — 스크린리더도 읽고 스타일도 붙는다', () => {
    expect(chips({ status: 'pending' })).toContain('aria-pressed="true"')
  })

  it('아무것도 안 골랐으면 켜진 칩이 없다', () => {
    expect(chips({})).not.toContain('aria-pressed="true"')
  })
})

describe('Change Stack', () => {
  const layer = (over: Partial<StackLayer> = {}): StackLayer => ({
    number: 1,
    title: '세션 검증 추가',
    rationale: '계약과 구현과 테스트가 한 덩이로 움직인다',
    files: [
      {
        path: 'src/a.ts',
        ranges: [{ start: 1, end: 5, summary: '토큰을 비교한다', complexity: 'low' }],
      },
    ],
    dependsOn: [],
    ...over,
  })

  const data = (over: Partial<StackResponse> = {}): StackResponse => ({
    stack: { snapshotId: 's1', origin: 'generated', layers: [layer()], notes: [] },
    origin: 'generated',
    originLabel: '정상 생성',
    notes: [],
    overview: {
      layers: [
        { number: 1, title: '세션 검증 추가', files: 1, ranges: 1, findings: 0, dependsOn: [] },
      ],
      totalFiles: 1,
      totalFindings: 0,
      unanchored: 0,
      complete: true,
      notes: [],
    },
    blastRadius: {
      nodes: [{ path: 'src/a.ts', layers: [1], findings: 0, ranges: 1 }],
      crossLayer: [],
    },
    architecture: {
      layers: [{ number: 1, title: '세션 검증 추가' }],
      edges: [],
      withDiagram: 0,
      cycles: [],
    },
    anchored: [],
    ...over,
  })

  const render = (over: Partial<StackResponse> = {}) =>
    renderToStaticMarkup(<Stack data={data(over)} />)

  it('primary view 4개를 낸다', () => {
    const h = render()
    for (const v of ['Overview', 'Layer', 'Blast Radius', 'Architecture Impact']) {
      expect(h).toContain(v)
    }
  })

  it('정상 생성이면 배너를 띄우지 않는다', () => {
    expect(render()).not.toContain('banner')
  })

  it('합성이면 경고한다 — 조용한 화면이 좋은 소식으로 읽히면 안 된다', () => {
    const h = render({
      origin: 'synthetic',
      originLabel: '⚠️ 합성 — 생성이 누락되어 대체했다. 내용이 불완전하다',
      notes: ['출력이 스키마를 어겼다'],
    })
    expect(h).toContain('banner bad')
    expect(h).toContain('불완전')
    expect(h).toContain('출력이 스키마를 어겼다')
  })

  it('복구되면 경고하되 bad 는 아니다', () => {
    const h = render({ origin: 'repaired', originLabel: '생성 후 복구됨', notes: ['x.ts 를 뺐다'] })
    expect(h).toContain('banner warn')
    expect(h).not.toContain('banner bad')
  })

  it('못 붙인 finding 을 숨기지 않는다 — 합이 안 맞으면 신뢰를 잃는다', () => {
    const d = data()
    const h = renderToStaticMarkup(
      <Stack data={{ ...d, overview: { ...d.overview, unanchored: 3, totalFindings: 5 } }} />,
    )
    expect(h).toContain('못 붙인 finding 3개')
  })

  it('레이어 목록에 range 수를 낸다 — range 가 요점이다', () => {
    expect(render()).toContain('range 1')
  })

  it('finding 이 없으면 severity 배지를 내지 않는다', () => {
    expect(render()).not.toContain('class="sev')
  })
})

describe('Change Stack — 빈 상태', () => {
  const base = {
    stack: { snapshotId: 's1', origin: 'generated', layers: [], notes: [] },
    origin: 'generated' as const,
    originLabel: '정상 생성',
    notes: [],
    overview: {
      layers: [],
      totalFiles: 0,
      totalFindings: 0,
      unanchored: 0,
      complete: true,
      notes: [],
    },
    blastRadius: { nodes: [], crossLayer: [] },
    architecture: { layers: [], edges: [], withDiagram: 0, cycles: [] },
    anchored: [],
  }

  it('Overview 는 레이어가 없어도 터지지 않는다', () => {
    expect(renderToStaticMarkup(<Stack data={base} />)).toContain('Change Stack')
  })
})

describe('split diff', () => {
  it('삭제와 추가를 같은 행에 짝짓는다', () => {
    const rows = splitPatchLines('-old\n+new')
    expect(rows).toHaveLength(1)
    expect(rows[0]?.left).toBe('-old')
    expect(rows[0]?.right).toBe('+new')
  })

  it('컨텍스트는 양쪽에 같이 둔다 — 한쪽만 두면 아래가 전부 밀린다', () => {
    const rows = splitPatchLines(' same')
    expect(rows[0]?.left).toBe(' same')
    expect(rows[0]?.right).toBe(' same')
  })

  it('짝이 안 맞으면 한쪽만 채운다', () => {
    const rows = splitPatchLines('-a\n-b\n+c')
    expect(rows).toHaveLength(2)
    expect(rows[1]?.right).toBeUndefined()
  })

  it('파일 헤더를 버린다', () => {
    const rows = splitPatchLines('--- a/x\n+++ b/x\n-a\n+b')
    expect(rows).toHaveLength(1)
  })

  it('hunk 헤더는 양쪽에 둔다', () => {
    const rows = splitPatchLines('@@ -1 +1 @@\n-a\n+b')
    expect(rows[0]?.left).toContain('@@')
    expect(rows[0]?.right).toContain('@@')
  })

  it('컨텍스트가 짝짓기를 끊는다', () => {
    const rows = splitPatchLines('-a\n ctx\n+b')
    expect(rows).toHaveLength(3)
    expect(rows[0]?.right).toBeUndefined()
    expect(rows[2]?.left).toBeUndefined()
  })

  it('키가 유일하다 — 같은 내용이 반복돼도 React 가 섞지 않는다', () => {
    const rows = splitPatchLines('-a\n+a\n-a\n+a')
    expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length)
  })

  it('split 을 켜면 split-diff 를 그린다', () => {
    const h = renderToStaticMarkup(<Diff patch="-a\n+b" split />)
    expect(h).toContain('split-diff')
  })

  it('기본은 unified 다', () => {
    expect(renderToStaticMarkup(<Diff patch="-a" />)).not.toContain('split-diff')
  })
})

describe('보류 목록', () => {
  const held = (over: Partial<HeldFindingView> = {}): HeldFindingView => ({
    ...finding(),
    heldReason: '확신 60% 가 임계 70% 미만',
    ...over,
  })

  it('보류가 없으면 아무것도 그리지 않는다 — 빈 상자를 만들지 않는다', () => {
    expect(renderToStaticMarkup(<Held held={[]} onSelect={() => {}} />)).toBe('')
  })

  it('**틀렸다는 뜻이 아님을 말한다**', () => {
    const html = renderToStaticMarkup(<Held held={[held()]} onSelect={() => {}} />)
    expect(html).toContain('확신이 낮다는 뜻')
    expect(html).toContain('보류한 1개')
  })

  it('왜 접혔는지 각각 보여 준다 — 이유 없으면 추측하게 된다', () => {
    const out = renderToStaticMarkup(
      <Held
        held={[held({ id: 'x'.repeat(32), heldReason: 'PLAUSIBLE 이라 보류' })]}
        onSelect={() => {}}
      />,
    )
    expect(out).toContain('PLAUSIBLE 이라 보류')
  })

  it('기본은 접혀 있다 — 게시된 지적과 같은 무게로 읽히면 안 된다', () => {
    const html = renderToStaticMarkup(<Held held={[held()]} onSelect={() => {}} />)
    // `<details>` 에 `open` 이 없으면 접힌 상태다.
    expect(html).toContain('<details')
    expect(html).not.toContain('open=""')
  })

  it('파일과 줄을 보여 준다', () => {
    const html = renderToStaticMarkup(
      <Held held={[held({ file: 'src/pay.ts', lineStart: 42 })]} onSelect={() => {}} />,
    )
    expect(html).toContain('src/pay.ts')
    expect(html).toContain('42')
  })
})

describe('리포 셀렉터 라벨', () => {
  const repo = (over: Partial<RepoEntry> = {}): RepoEntry => ({
    repoId: 'github.com/acme/web',
    path: '/tmp/web',
    trusted: false,
    reviews: 3,
    lastStartedAt: 0,
    lastStatus: 'success',
    ...over,
  })

  it('리뷰 수를 보여 준다', () => {
    expect(optionLabel(repo())).toBe('github.com/acme/web (3)')
  })

  it('마지막 런이 success 가 아니면 그 사실을 쓴다', () => {
    expect(optionLabel(repo({ lastStatus: 'error' }))).toContain('마지막 오류')
  })

  it('**경로가 사라졌으면 말한다** — 고르면 리뷰가 조용히 실패한다', () => {
    expect(optionLabel(repo({ pathExists: false }))).toContain('경로 없음')
  })

  it('경로가 있으면 표시를 붙이지 않는다', () => {
    expect(optionLabel(repo({ pathExists: true }))).not.toContain('경로 없음')
    // 옛 데몬은 이 필드를 안 준다. 모르는 것을 "없다"로 읽으면 안 된다.
    expect(optionLabel(repo())).not.toContain('경로 없음')
  })
})

describe('옛 빌드 배너', () => {
  it('낡았으면 재시작하라고 말한다', () => {
    const html = renderToStaticMarkup(<StaleBuildBanner stale={true} />)
    expect(html).toContain('옛 빌드로 떠 있다')
    expect(html).toContain('재시작')
  })

  it('최신이면 아무것도 그리지 않는다', () => {
    expect(renderToStaticMarkup(<StaleBuildBanner stale={false} />)).toBe('')
  })

  it('**모르면 그리지 않는다** — 옛 데몬은 이 필드를 주지 않는다', () => {
    // `undefined` 를 "낡았다"로 읽으면 재시작해도 안 사라지는 배너가 되고,
    // 그러면 그 배너를 다시는 안 믿게 된다.
    expect(renderToStaticMarkup(<StaleBuildBanner />)).toBe('')
  })
})

describe('변경 뷰', () => {
  const hunk = {
    oldStart: 1,
    oldCount: 5,
    newStart: 1,
    newCount: 7,
    heading: '',
    lines: [
      { kind: 'context' as const, text: 'export function sum(xs){', oldLine: 1, newLine: 1 },
      { kind: 'del' as const, text: '  for(let i=0;i<xs.length;i++)', oldLine: 3 },
      { kind: 'add' as const, text: '  for(let i=0;i<=xs.length;i++)', newLine: 3 },
    ],
  }
  const file = (over: Partial<DiffFile> = {}): DiffFile => ({
    path: 'a.js',
    kind: 'modified',
    binary: false,
    whitespaceOnly: false,
    rich: 'code',
    hunks: [hunk],
    ...over,
  })
  const mark = (over: Partial<FindingMark> = {}): FindingMark => ({
    id: 'f1',
    file: 'a.js',
    lineStart: 3,
    lineEnd: 3,
    severity: 'critical',
    shortSummary: 'off-by-one',
    ...over,
  })

  it('**"못 준다"와 "변경 없음"을 구별한다**', () => {
    const html = renderToStaticMarkup(
      <Changes diff={{ available: false, reason: '비교 대상을 기록하지 않았다' }} />,
    )
    expect(html).toContain('보여 줄 수 없다')
    expect(html).toContain('비교 대상을 기록하지 않았다')
  })

  it('검증에 실패하면 근거로 읽지 말라고 쓴다', () => {
    const html = renderToStaticMarkup(
      <Changes
        diff={{
          available: true,
          verified: false,
          reason: '워킹 트리가 바뀌었다',
          baseSha: 'a'.repeat(40),
          files: [file()],
        }}
      />,
    )
    expect(html).toContain('리뷰된 것과 다르다')
    expect(html).toContain('근거로 읽지 마라')
  })

  it('검증에 성공하면 경고를 띄우지 않는다', () => {
    const html = renderToStaticMarkup(
      <Changes
        diff={{ available: true, verified: true, baseSha: 'a'.repeat(40), files: [file()] }}
      />,
    )
    expect(html).not.toContain('리뷰된 것과 다르다')
  })

  it('추가·삭제 줄 수를 센다', () => {
    expect(countLines([hunk])).toEqual({ add: 1, del: 1 })
  })

  it('**공백만 바뀐 파일은 접어 둔다** — 포매터가 돌면 진짜 변경이 묻힌다', () => {
    const open = renderToStaticMarkup(<FileBlock file={file()} split={false} />)
    const collapsed = renderToStaticMarkup(
      <FileBlock file={file({ whitespaceOnly: true })} split={false} />,
    )
    expect(open).toContain('open')
    expect(collapsed).not.toContain('open=""')
    expect(collapsed).toContain('공백만')
  })

  it('바이너리는 줄을 그리지 않는다', () => {
    const html = renderToStaticMarkup(<FileBlock file={file({ binary: true })} split={false} />)
    expect(html).toContain('바이너리')
    expect(html).not.toContain('diff-line')
  })

  describe('지적 ↔ 줄 연결', () => {
    it('경로 표기가 달라도 맞춘다 — 안 맞추면 지적 없는 파일처럼 보인다', () => {
      expect(marksFor([mark({ file: './a.js' })], 'a.js')).toHaveLength(1)
      expect(marksFor([mark({ file: 'a.js' })], './a.js')).toHaveLength(1)
      expect(marksFor([mark({ file: 'b.js' })], 'a.js')).toEqual([])
    })

    it('**변경 후 줄 번호**에 붙는다 — 삭제된 줄에는 못 붙인다', () => {
      const html = renderToStaticMarkup(<FileBlock file={file()} split={false} marks={[mark()]} />)
      // 추가된 3번 줄에 표식이 하나 있다.
      expect(html.match(/class="mark /g) ?? []).toHaveLength(1)
    })

    it('한 줄에 여럿이면 개수를 쓴다', () => {
      const html = renderToStaticMarkup(
        <FileBlock
          file={file()}
          split={false}
          marks={[mark(), mark({ id: 'f2', shortSummary: '다른 지적' })]}
        />,
      )
      expect(html).toContain('>2<')
    })

    it('고른 지적의 줄을 표시한다', () => {
      const html = renderToStaticMarkup(
        <FileBlock file={file()} split={false} marks={[mark()]} selectedId="f1" />,
      )
      expect(html).toContain('marked')
    })

    it('지적이 없으면 표식 자리만 비워 둔다 — 코드가 들쭉날쭉하면 안 된다', () => {
      const html = renderToStaticMarkup(<FileBlock file={file()} split={false} />)
      expect(html).toContain('mark-gap')
      expect(html).not.toContain('class="mark ')
    })
  })
})

describe('컨텍스트 확장', () => {
  const hunk = {
    oldStart: 5,
    oldCount: 1,
    newStart: 5,
    newCount: 2,
    heading: '',
    lines: [
      { kind: 'context' as const, text: 'line5', oldLine: 5, newLine: 5 },
      { kind: 'add' as const, text: 'line6', newLine: 6 },
    ],
  }
  const file: DiffFile = {
    path: 'a.js',
    kind: 'modified',
    binary: false,
    whitespaceOnly: false,
    rich: 'code',
    hunks: [hunk],
  }

  it('**로더가 없으면 버튼을 내지 않는다** — 눌러도 아무 일 없는 버튼을 두지 않는다', () => {
    const html = renderToStaticMarkup(<FileBlock file={file} split={false} />)
    expect(html).not.toContain('위 20줄')
    expect(html).not.toContain('아래 20줄')
  })

  it('로더가 있으면 위아래 버튼을 낸다', () => {
    const html = renderToStaticMarkup(
      <FileBlock file={file} split={false} loadFile={async () => []} />,
    )
    expect(html).toContain('위 20줄')
    expect(html).toContain('아래 20줄')
  })
})

describe('Code Peek', () => {
  it('심볼이 없으면 아무것도 그리지 않는다', () => {
    expect(renderToStaticMarkup(<Peek onClose={() => {}} />)).toBe('')
  })

  it('찾는 중임을 말한다 — 빈 결과와 구별된다', () => {
    const html = renderToStaticMarkup(<Peek symbol="createOrder" onClose={() => {}} />)
    expect(html).toContain('찾는 중')
    expect(html).toContain('createOrder')
  })

  it('**"없다"가 아니라 방법의 한계를 쓴다**', () => {
    const html = renderToStaticMarkup(
      <Peek
        symbol="createOrder"
        result={{ hits: [], approximate: true, note: '정의를 찾지 못했다' }}
        onClose={() => {}}
      />,
    )
    expect(html).toContain('정의를 찾지 못했다')
  })

  it('결과와 함께 근사임을 늘 쓴다 — 정답처럼 보이면 잘못된 파일을 읽는다', () => {
    const html = renderToStaticMarkup(
      <Peek
        symbol="createOrder"
        result={{
          hits: [{ path: 'src/order.ts', line: 12, text: 'export function createOrder() {' }],
          approximate: true,
          note: '문자열 매칭이다 — 같은 이름의 다른 심볼이 섞일 수 있다',
        }}
        onClose={() => {}}
      />,
    )
    expect(html).toContain('src/order.ts')
    expect(html).toContain('12')
    expect(html).toContain('같은 이름의 다른 심볼')
  })
})

describe('더블클릭으로 고른 단어', () => {
  it('식별자를 받는다', () => {
    expect(symbolFromSelection('createOrder')).toBe('createOrder')
    expect(symbolFromSelection('  sumAll  ')).toBe('sumAll')
    expect(symbolFromSelection('_private$x')).toBe('_private$x')
  })

  it('**키워드는 거른다** — `const` 를 찾으면 파일 전체가 걸린다', () => {
    for (const k of ['const', 'function', 'class', 'return', 'import']) {
      expect(symbolFromSelection(k), k).toBeUndefined()
    }
  })

  it('짧은 이름은 거른다 — 후보가 너무 많아 쓸모가 없다', () => {
    expect(symbolFromSelection('i')).toBeUndefined()
    expect(symbolFromSelection('xs')).toBeUndefined()
  })

  it('식별자가 아니면 거른다 — 데몬이 400 을 주고 화면에는 아무 일도 없다', () => {
    expect(symbolFromSelection('')).toBeUndefined()
    expect(symbolFromSelection('123')).toBeUndefined()
    expect(symbolFromSelection('a.b')).toBeUndefined()
    expect(symbolFromSelection('two words')).toBeUndefined()
  })
})
