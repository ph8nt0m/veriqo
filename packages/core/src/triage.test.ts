import { describe, expect, it } from 'vitest'
import type { Finding, Severity } from './finding.js'
import {
  applyFilter,
  axesOf,
  mergeReadiness,
  producedFindings,
  RUN_STATUS_LABEL,
  type RunStatus,
  ro,
  SECTION_HINT,
  severityBuckets,
  TRIAGE_ORDER,
  triage,
} from './triage.js'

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

describe('4축은 읽는 라벨이다', () => {
  it('네 축을 뽑는다', () => {
    const a = axesOf(finding())
    expect(a.type).toBe('Potential issue')
    expect(a.severity).toBe('major')
    expect(a.category).toBe('functional correctness')
    expect(a.effort).toEqual({ effort: 'low', reward: 'high' })
  })
})

describe('triage 4섹션', () => {
  it('severity 순서가 아니라 triage 순서다', () => {
    expect(TRIAGE_ORDER).toEqual(['blockers', 'highPriority', 'pending', 'advisory'])
  })

  it('critical 은 blockers 다', () => {
    const t = triage([finding({ severity: 'critical' })])
    expect(t.blockers).toHaveLength(1)
  })

  it('major 는 highPriority 다', () => {
    expect(triage([finding({ severity: 'major' })]).highPriority).toHaveLength(1)
  })

  it('minor 이하는 advisory 다', () => {
    const t = triage([finding({ severity: 'minor' }), finding({ severity: 'info' })])
    expect(t.advisory).toHaveLength(2)
  })

  it('PLAUSIBLE 은 severity 와 무관하게 pending 이다', () => {
    // 검증이 실행 경로를 확정하지 못했으므로 "고쳐라"가 아니라 "확인하라"다.
    const t = triage([
      finding({ id: 'a', severity: 'critical', verdict: 'PLAUSIBLE' }),
      finding({ id: 'b', severity: 'minor', verdict: 'PLAUSIBLE' }),
    ])
    expect(t.pending).toHaveLength(2)
    expect(t.blockers).toHaveLength(0)
    expect(t.advisory).toHaveLength(0)
  })

  it('pending 의 설명이 "작업이 아니다"를 말한다', () => {
    expect(SECTION_HINT.pending).toContain('확인 대상')
  })

  it('하나도 잃지 않는다', () => {
    const fs = [
      finding({ id: '1', severity: 'critical' }),
      finding({ id: '2', severity: 'major' }),
      finding({ id: '3', severity: 'minor', verdict: 'PLAUSIBLE' }),
      finding({ id: '4', severity: 'trivial' }),
    ]
    const t = triage(fs)
    const total = TRIAGE_ORDER.reduce((n, k) => n + t[k].length, 0)
    expect(total).toBe(fs.length)
  })

  it('섹션 안에서 severity → 확신 순으로 정렬한다', () => {
    const t = triage([
      finding({ id: 'low', severity: 'minor', confidence: 0.5 }),
      finding({ id: 'high', severity: 'minor', confidence: 0.95 }),
    ])
    expect(t.advisory.map((f) => f.id)).toEqual(['high', 'low'])
  })
})

describe('런 결과 5상태', () => {
  it('success 만 findings 를 생산한다', () => {
    expect(producedFindings('success')).toBe(true)
    for (const s of ['skipped', 'error', 'rate_limited', 'cancelled'] as RunStatus[]) {
      expect(producedFindings(s), s).toBe(false)
    }
  })

  it('다섯 상태 모두 라벨이 있다', () => {
    for (const s of ['success', 'skipped', 'error', 'rate_limited', 'cancelled'] as RunStatus[]) {
      expect(RUN_STATUS_LABEL[s].length, s).toBeGreaterThan(0)
    }
  })

  it('진행 중도 라벨이 있다 — DB 의 6번째 상태다', () => {
    // 좁은 어휘가 rationale 을 `undefined 로 끝났다` 로 만들었던 자리.
    expect(RUN_STATUS_LABEL.running).toBe('진행 중')
    expect(producedFindings('running')).toBe(false)
  })
})

describe('조사 선택', () => {
  it('받침이 없으면 로, 있으면 으로', () => {
    expect(ro('오류')).toBe('로')
    expect(ro('취소')).toBe('로')
    expect(ro('한도 초과')).toBe('로')
    expect(ro('건너뜀')).toBe('으로')
    expect(ro('진행 중')).toBe('으로')
  })

  it('ㄹ 받침은 로다', () => {
    expect(ro('서울')).toBe('로')
  })

  it('한글이 아니면 로로 둔다', () => {
    expect(ro('error')).toBe('로')
    expect(ro('')).toBe('로')
  })

  it('다섯 상태의 문장이 모두 올바른 조사를 쓴다', () => {
    for (const s of ['skipped', 'error', 'rate_limited', 'cancelled'] as RunStatus[]) {
      const r = mergeReadiness({ findings: [], runStatus: s })
      expect(r.rationale, s).not.toContain(' 로 끝났다')
      expect(r.rationale, s).not.toContain('뜀 로')
      expect(r.rationale, s).toContain('끝났다')
    }
  })
})

describe('merge readiness', () => {
  it('결함이 없고 근거가 충분하면 Ready · high', () => {
    const r = mergeReadiness({ findings: [], runStatus: 'success', toolsRan: 2 })
    expect(r.band).toBe('Ready')
    expect(r.confidence).toBe('high')
  })

  it('critical 이 있으면 Blocked', () => {
    const r = mergeReadiness({
      findings: [finding({ severity: 'critical' })],
      runStatus: 'success',
      toolsRan: 1,
    })
    expect(r.band).toBe('Blocked')
    expect(r.rationale).toContain('critical 1개')
  })

  it('major 2개 이상이면 Risky', () => {
    const fs = [finding({ id: 'a' }), finding({ id: 'b' })]
    expect(mergeReadiness({ findings: fs, runStatus: 'success', toolsRan: 1 }).band).toBe('Risky')
  })

  it('major 1개면 Caution', () => {
    expect(mergeReadiness({ findings: [finding()], runStatus: 'success', toolsRan: 1 }).band).toBe(
      'Caution',
    )
  })

  it('낮은 severity 만 있어도 Ready 가 아니다', () => {
    expect(
      mergeReadiness({
        findings: [finding({ severity: 'minor' })],
        runStatus: 'success',
        toolsRan: 1,
      }).band,
    ).toBe('Caution')
  })

  it('런이 실패하면 근거가 없으므로 low confidence 다', () => {
    // 조용한 화면을 좋은 소식으로 읽지 않게 한다.
    for (const s of ['skipped', 'error', 'rate_limited', 'cancelled'] as RunStatus[]) {
      const r = mergeReadiness({ findings: [], runStatus: s })
      expect(r.confidence, s).toBe('low')
      expect(r.rationale, s).toContain('아무것도 말해주지 않았다')
    }
  })

  it('진행 중이면 끝났다고 말하지 않는다', () => {
    const r = mergeReadiness({ findings: [], runStatus: 'running' })
    expect(r.confidence).toBe('low')
    expect(r.rationale).toContain('진행 중')
    expect(r.rationale).not.toContain('undefined')
    expect(r.rationale).not.toContain('끝났다')
  })

  it('confidence 는 주장을 수식한다 — 근거가 얕으면 Ready 도 low 다', () => {
    const r = mergeReadiness({ findings: [], runStatus: 'success', heldCount: 3, toolsRan: 0 })
    expect(r.band).toBe('Ready')
    expect(r.confidence).toBe('low')
    expect(r.rationale).toContain('직접 읽으라')
  })

  it('정적분석이 안 돌면 confidence 가 내려간다', () => {
    const r = mergeReadiness({ findings: [], runStatus: 'success', toolsRan: 0 })
    expect(r.confidence).toBe('medium')
  })

  it('drivers 는 이 스냅샷에서 전부 open 이다', () => {
    // addressed·superseded 는 스냅샷 비교가 채운다 — 여기서 추측하지 않는다.
    const r = mergeReadiness({ findings: [finding()], runStatus: 'success', toolsRan: 1 })
    expect(r.drivers).toHaveLength(1)
    expect(r.drivers[0]?.status).toBe('open')
    expect(r.drivers[0]?.findingId).toBe('f1')
  })

  it('driver severity 는 3값으로 좁힌다', () => {
    const r = mergeReadiness({
      findings: [finding({ severity: 'trivial' }), finding({ id: 'b', severity: 'info' })],
      runStatus: 'success',
      toolsRan: 1,
    })
    expect(r.drivers.every((d) => ['critical', 'major', 'minor'].includes(d.severity))).toBe(true)
  })
})

describe('필터는 severity 하나뿐', () => {
  const fs = [finding({ id: 'a', severity: 'critical' }), finding({ id: 'b', severity: 'minor' })]

  it('severity 한 버킷만 본다', () => {
    expect(applyFilter(fs, { severity: 'critical' }).map((f) => f.id)).toEqual(['a'])
  })

  it('필터가 없으면 전부 본다', () => {
    expect(applyFilter(fs)).toHaveLength(2)
  })

  it('resolved 를 숨긴다', () => {
    const withResolved = [{ ...finding({ id: 'r' }), resolved: true }, finding({ id: 'o' })]
    expect(applyFilter(withResolved, { hideResolved: true }).map((f) => f.id)).toEqual(['o'])
  })

  it('outdated 를 숨긴다', () => {
    const withOutdated = [{ ...finding({ id: 'x' }), outdated: true }, finding({ id: 'y' })]
    expect(applyFilter(withOutdated, { hideOutdated: true }).map((f) => f.id)).toEqual(['y'])
  })

  it('severity 버킷에 개수를 붙인다', () => {
    const buckets = severityBuckets(fs)
    expect(buckets).toEqual([
      { severity: 'critical', count: 1 },
      { severity: 'minor', count: 1 },
    ])
  })

  it('0개인 버킷은 내지 않는다', () => {
    expect(severityBuckets([finding({ severity: 'major' })])).toEqual([
      { severity: 'major', count: 1 },
    ])
  })

  it('버킷 순서가 severity 내림차순이다', () => {
    const order = severityBuckets([
      finding({ id: '1', severity: 'info' }),
      finding({ id: '2', severity: 'critical' }),
    ]).map((b) => b.severity as Severity)
    expect(order).toEqual(['critical', 'info'])
  })
})

describe('Caution 인데 major 가 0 인 경우', () => {
  const f = (severity: Severity, id: string): Finding =>
    ({
      id,
      fingerprint: `fp-${id}`,
      file: 'a.ts',
      lineStart: 1,
      lineEnd: 1,
      type: 'Potential issue',
      severity,
      category: 'functional correctness',
      effort: { effort: 'low', reward: 'high' },
      confidence: 0.9,
      verdict: 'CONFIRMED',
      shortSummary: 's',
      summary: 'x',
      failureScenario: 'y',
      agentPrompt: 'z',
      provenance: { dimension: 'correctness' },
    }) as Finding

  /**
   * `worst > 0` 이면 minor 만 있어도 Caution 이다. 예전에는 rationale 이
   * major 개수만 말해서 화면에 **`major 0개를 확인해야 한다`** 가 찍혔다 —
   * 0개인데 확인하라는 말이라 무엇을 보라는 건지 알 수 없다. 실물 화면에서 봤다.
   */
  it('**`major 0개` 라고 말하지 않는다**', () => {
    const r = mergeReadiness({ findings: [f('minor', 'a')], runStatus: 'success' })
    expect(r.band).toBe('Caution')
    expect(r.rationale).not.toContain('major 0')
    expect(r.rationale).toContain('minor')
  })

  it('가장 높은 severity **그것의 개수**를 말한다 — 전체 개수가 아니다', () => {
    // minor 1 + trivial 5 를 `minor 6개` 라고 하면 거짓이다.
    const findings = [f('minor', 'a'), ...['b', 'c', 'd', 'e', 'g'].map((id) => f('trivial', id))]
    expect(mergeReadiness({ findings, runStatus: 'success' }).rationale).toContain('minor 1개')
  })

  it('major 가 있으면 예전 문구를 그대로 쓴다', () => {
    const r = mergeReadiness({ findings: [f('major', 'a')], runStatus: 'success' })
    expect(r.rationale).toBe('major 1개를 확인해야 한다')
  })

  it('critical 이 있으면 그것이 이긴다', () => {
    const r = mergeReadiness({
      findings: [f('critical', 'a'), f('minor', 'b')],
      runStatus: 'success',
    })
    expect(r.rationale).toContain('critical 1개가 머지를 막는다')
  })

  it('결함이 없으면 Ready 다 — 이 갈래를 타지 않는다', () => {
    const r = mergeReadiness({ findings: [], runStatus: 'success', toolsRan: 1 })
    expect(r.band).toBe('Ready')
  })
})
