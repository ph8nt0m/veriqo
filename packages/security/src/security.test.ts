import type { Finding } from '@veriqo/core'
import { describe, expect, it } from 'vitest'
import { coverage, summarize, validateSchedule, verify } from './deepscan.js'
import { csvCell, toAgentMarkdown, toCsv, toJson, toSarif } from './export.js'
import { appliesTo, canResolve, dismissEffect, resolveScope } from './learnings.js'
import { adjustSecuritySeverity, chainGaps, judgeReachability } from './reachability.js'

const step = (confirmed: boolean, i = 1) => ({
  file: `src/a${i}.ts`,
  line: i,
  symbol: `f${i}`,
  confirmed,
})

const evidence = (over: Record<string, unknown> = {}) => ({
  namedEntryPoint: true,
  endsAtSink: true,
  chain: [step(true, 1), step(true, 2)],
  ...over,
})

describe('reachability 성립 조건', () => {
  it('완전한 체인이면 external 이다', () => {
    const v = judgeReachability(evidence())
    expect(v.reachability).toBe('external')
  })

  it('진입점이 명명되지 않으면 성립하지 않는다', () => {
    const v = judgeReachability(evidence({ namedEntryPoint: false }))
    expect(v.reachability).toBe('unknown')
    expect(v.planningLead).toContain('진입점')
  })

  it('sink 에서 끝나지 않으면 성립하지 않는다', () => {
    expect(judgeReachability(evidence({ endsAtSink: false })).reachability).toBe('unknown')
  })

  it('한 칸이라도 추론이면 체인 전체가 불완전하다', () => {
    const v = judgeReachability(evidence({ chain: [step(true, 1), step(false, 2)] }))
    expect(v.reachability).toBe('unknown')
    expect(v.planningLead).toContain('확인되지 않았다')
  })

  it('불완전해도 버리지 않고 planning lead 로 남긴다', () => {
    const v = judgeReachability(evidence({ chain: [] }))
    expect(v.planningLead).toBeTruthy()
  })

  it('모르는 것을 external 로 올리지 않는다 — severity 가 부푼다', () => {
    const v = judgeReachability(evidence({ namedEntryPoint: false, endsAtSink: false }))
    expect(v.reachability).not.toBe('external')
    expect(v.why).toContain('추측으로 올리지 않는다')
  })

  it('고확신 internal-only 는 internal 이다', () => {
    const v = judgeReachability(evidence({ confirmedInternalOnly: true }))
    expect(v.reachability).toBe('internal')
  })

  it('빈 체인을 결함으로 셈한다', () => {
    expect(chainGaps(evidence({ chain: [] }))).toContain('호출자 체인이 비어 있다')
  })
})

describe('severity 조정 (ADR-0021 표)', () => {
  it('external 은 변화 없다', () => {
    expect(adjustSecuritySeverity({ base: 'critical', reachability: 'external' }).severity).toBe(
      'critical',
    )
  })

  it('unknown 도 변화 없다 — 모르는 것을 깎으면 결함이 사라진다', () => {
    expect(adjustSecuritySeverity({ base: 'critical', reachability: 'unknown' }).severity).toBe(
      'critical',
    )
    expect(adjustSecuritySeverity({ base: 'critical', exploitability: 'unknown' }).severity).toBe(
      'critical',
    )
  })

  it('internal 은 1단계 하향이다', () => {
    expect(adjustSecuritySeverity({ base: 'critical', reachability: 'internal' }).severity).toBe(
      'major',
    )
  })

  it('고확신 internal-only 는 low 상한이다 — 1단계 하향보다 세다', () => {
    const r = adjustSecuritySeverity({
      base: 'critical',
      reachability: 'internal',
      confirmedInternalOnly: true,
    })
    expect(r.severity).toBe('minor')
    expect(r.steps.join()).toContain('low 상한')
  })

  it('unreachable 은 low 상한이다', () => {
    expect(adjustSecuritySeverity({ base: 'critical', reachability: 'unreachable' }).severity).toBe(
      'minor',
    )
  })

  it('difficult 는 1단계 하향이다', () => {
    expect(adjustSecuritySeverity({ base: 'critical', exploitability: 'difficult' }).severity).toBe(
      'major',
    )
  })

  it('theoretical 은 low 상한이다', () => {
    expect(
      adjustSecuritySeverity({ base: 'critical', exploitability: 'theoretical' }).severity,
    ).toBe('minor')
  })

  it('둘 다 걸리면 누적된다', () => {
    const r = adjustSecuritySeverity({
      base: 'critical',
      reachability: 'internal',
      exploitability: 'difficult',
    })
    expect(r.severity).toBe('minor')
    expect(r.steps).toHaveLength(2)
  })

  it('조정 사실을 남긴다 — 원래 등급을 알 수 있어야 한다', () => {
    const r = adjustSecuritySeverity({ base: 'major', reachability: 'internal' })
    expect(r.steps[0]).toContain('major')
    expect(r.steps[0]).toContain('minor')
  })

  it('조정이 없으면 steps 가 비어 있다', () => {
    expect(adjustSecuritySeverity({ base: 'major' }).steps).toEqual([])
  })

  it('이미 낮으면 더 내리지 않는다', () => {
    expect(adjustSecuritySeverity({ base: 'none', reachability: 'internal' }).severity).toBe('none')
  })
})

describe('security learnings', () => {
  const learning = (over: Record<string, unknown> = {}) =>
    ({
      id: 1,
      repoId: 'r',
      guidance: '이 패턴은 의도된 것이다',
      scope: 'current_file' as const,
      filePath: 'src/a.ts',
      createdAt: 0,
      ...over,
    }) as Parameters<typeof appliesTo>[0]['learning']

  it('auto 는 불확실하면 현재 파일이다 — 리포 전체로 넓히면 되돌리기 전까지 모른다', () => {
    const r = resolveScope('auto', { repoWide: undefined })
    expect(r.scope).toBe('current_file')
    expect(r.why).toContain('확신할 수 없어')
  })

  it('auto 가 리포 전체로 판단되면 그렇게 푼다', () => {
    expect(resolveScope('auto', { repoWide: true }).scope).toBe('entire_repository')
  })

  it('동작과 스코프가 모두 맞아야 적용된다', () => {
    expect(appliesTo({ learning: learning(), file: 'src/a.ts', behaviorMatches: true }).apply).toBe(
      true,
    )
  })

  it('동작이 다르면 적용하지 않는다', () => {
    const r = appliesTo({ learning: learning(), file: 'src/a.ts', behaviorMatches: false })
    expect(r.apply).toBe(false)
    expect(r.apply === false && r.reason).toContain('동작')
  })

  it('파일이 다르면 적용하지 않는다 — 같은 패턴이 다른 파일에서 꺼지면 안 된다', () => {
    const r = appliesTo({ learning: learning(), file: 'src/b.ts', behaviorMatches: true })
    expect(r.apply).toBe(false)
  })

  it('리포 전체 스코프는 어느 파일에나 적용된다', () => {
    const l = learning({ scope: 'entire_repository' })
    expect(appliesTo({ learning: l, file: 'anywhere.ts', behaviorMatches: true }).apply).toBe(true)
  })

  it('파일 한정인데 경로가 비면 적용하지 않는다 — 전 리포에 걸리는 것과 같아진다', () => {
    const l = learning({ filePath: '' })
    expect(appliesTo({ learning: l, file: 'src/a.ts', behaviorMatches: true }).apply).toBe(false)
  })

  it('auto 가 안 풀린 채로 오면 적용하지 않는다', () => {
    const l = learning({ scope: 'auto' })
    const r = appliesTo({ learning: l, file: 'src/a.ts', behaviorMatches: true })
    expect(r.apply).toBe(false)
    expect(r.apply === false && r.reason).toContain('풀리지 않았다')
  })
})

describe('Dismiss ≠ Resolve', () => {
  it('learning 생성이 finding 을 닫지 않는다 — 규약 적기가 결함 은폐가 되면 안 된다', () => {
    const r = dismissEffect('create_learning')
    expect(r.dismissed).toBe(false)
    expect(r.createsLearning).toBe(true)
    expect(r.why).toContain('그대로 열려 있다')
  })

  it('path instruction 생성도 닫지 않는다', () => {
    expect(dismissEffect('create_path_instruction').dismissed).toBe(false)
  })

  it('ignore 만 닫는다', () => {
    expect(dismissEffect('ignore').dismissed).toBe(true)
  })

  it('resolve 는 근거를 요구한다 — 없으면 dismiss 를 다른 이름으로 부른 것이다', () => {
    const r = canResolve({ context: '   ', alreadyResolved: false })
    expect(r.ok).toBe(false)
    expect(r.ok === false && r.reason).toContain('dismiss')
  })

  it('근거가 있으면 resolve 된다', () => {
    expect(canResolve({ context: '이 경로는 내부 전용이다', alreadyResolved: false }).ok).toBe(true)
  })

  it('이미 resolve 된 것을 다시 못 한다', () => {
    expect(canResolve({ context: 'x', alreadyResolved: true }).ok).toBe(false)
  })

  it('10,000자를 넘으면 거부한다', () => {
    expect(canResolve({ context: 'x'.repeat(10_001), alreadyResolved: false }).ok).toBe(false)
  })
})

describe('Deep Scan Verify', () => {
  const cand = (over: Record<string, unknown> = {}) =>
    ({
      id: 'c1',
      file: 'a.ts',
      line: 1,
      title: 't',
      severity: 'major' as const,
      fromRule: true,
      verifiedInSource: true,
      ...over,
    }) as Parameters<typeof verify>[0][number]

  it('확인된 것만 보고한다', () => {
    const r = verify([cand()])
    expect(r.reported).toHaveLength(1)
  })

  it('확인 안 된 것을 보고하지 않는다 — 룰 결과는 후보 신호일 뿐이다', () => {
    const r = verify([cand({ verifiedInSource: false })])
    expect(r.reported).toHaveLength(0)
    expect(r.unverified).toHaveLength(1)
  })

  it('기각과 확인 실패를 구분한다 — 전자는 봤고 후자는 못 봤다', () => {
    const r = verify([cand({ rejected: 'dead_code' }), cand({ id: 'c2', verifiedInSource: false })])
    expect(r.rejected).toHaveLength(1)
    expect(r.unverified).toHaveLength(1)
  })

  it('요약이 확인 못 한 것을 강조한다 — 0건이 안전으로 읽히면 안 된다', () => {
    const s = summarize(verify([cand({ verifiedInSource: false })]))
    expect(s).toContain('확인 못 함')
  })

  it('후보가 아예 없으면 그렇게 말한다', () => {
    expect(summarize(verify([]))).toContain('스캔이 돌았고')
  })
})

describe('커버리지', () => {
  const item = (source: 'scanned' | 'declared' | 'inferred') => ({
    lane: 'sinks' as const,
    name: 'x',
    file: 'a.ts',
    line: 1,
    source,
  })

  it('스캔한 것만 분자에 넣는다', () => {
    expect(coverage([item('scanned'), item('inferred')]).percent).toBe(50)
  })

  it('분모가 리포 전체가 아님을 명시한다', () => {
    expect(coverage([item('scanned')]).caveat).toContain('리포 전체가 매핑')
  })

  it('비어 있으면 0% 다', () => {
    expect(coverage([]).percent).toBe(0)
  })
})

describe('스케줄', () => {
  it('유효한 것을 받는다', () => {
    expect(validateSchedule({ weekday: 1, hour: 9, timezone: 'Asia/Seoul' }).ok).toBe(true)
  })

  it('잘못된 타임존을 거부한다 — 엉뚱한 시각에 돌면 왜 안 도는지 모른다', () => {
    const r = validateSchedule({ weekday: 1, hour: 9, timezone: 'Mars/Olympus' })
    expect(r.ok).toBe(false)
    expect(r.ok === false && r.reason).toContain('타임존')
  })

  it('범위 밖 값을 거부한다', () => {
    expect(validateSchedule({ weekday: 7, hour: 9, timezone: 'UTC' }).ok).toBe(false)
    expect(validateSchedule({ weekday: 0, hour: 24, timezone: 'UTC' }).ok).toBe(false)
  })
})

const finding = (over: Partial<Finding> = {}): Finding =>
  ({
    id: 'f1',
    fingerprint: 'fp1',
    file: 'src/auth.ts',
    lineStart: 12,
    lineEnd: 12,
    type: 'Potential issue',
    severity: 'critical',
    category: 'security and privacy',
    effort: { effort: 'low', reward: 'high' },
    confidence: 0.9,
    verdict: 'CONFIRMED',
    shortSummary: '토큰 비교가 상수 시간이 아니다',
    summary: '세션 토큰을 === 로 비교한다',
    failureScenario: '공격자가 응답 시간으로 토큰을 한 바이트씩 알아낸다',
    agentPrompt: 'Use timingSafeEqual',
    provenance: { dimension: 'security' },
    ...over,
  }) as Finding

describe('SARIF', () => {
  it('2.1.0 스키마를 낸다', () => {
    const d = JSON.parse(toSarif([finding()], { version: '0.1.0' }))
    expect(d.version).toBe('2.1.0')
    expect(d.runs[0].tool.driver.name).toBe('Veriqo')
  })

  it('severity 를 SARIF level 로 옮긴다', () => {
    const lv = (s: Finding['severity']) =>
      JSON.parse(toSarif([finding({ severity: s })], { version: '0' })).runs[0].results[0].level
    expect(lv('critical')).toBe('error')
    expect(lv('major')).toBe('error')
    expect(lv('minor')).toBe('warning')
    expect(lv('info')).toBe('note')
    expect(lv('none')).toBe('none')
  })

  it('실패 시나리오를 담는다 — 읽는 쪽이 왜 문제인지 알아야 한다', () => {
    const d = JSON.parse(toSarif([finding()], { version: '0' }))
    expect(d.runs[0].results[0].properties.failureScenario).toContain('응답 시간')
  })

  it('지문을 partialFingerprints 로 낸다 — 도구 간 중복 억제가 된다', () => {
    const d = JSON.parse(toSarif([finding()], { version: '0' }))
    expect(d.runs[0].results[0].partialFingerprints.veriqo).toBe('fp1')
  })

  it('규칙에 기본 severity 를 넣지 않는다 — finding 마다 조정되므로 거짓이 된다', () => {
    const d = JSON.parse(toSarif([finding()], { version: '0' }))
    expect(d.runs[0].tool.driver.rules[0]).not.toHaveProperty('defaultConfiguration')
  })

  it('빈 결과도 유효한 SARIF 다', () => {
    const d = JSON.parse(toSarif([], { version: '0' }))
    expect(d.runs[0].results).toEqual([])
  })
})

describe('CSV', () => {
  it('BOM 을 붙인다 — 없으면 Excel 에서 한글이 깨진다', () => {
    expect(toCsv([]).charCodeAt(0)).toBe(0xfeff)
  })

  it('쉼표가 든 값을 감싼다', () => {
    expect(csvCell('가, 나')).toBe('"가, 나"')
  })

  it('따옴표를 이스케이프한다', () => {
    expect(csvCell('그는 "안 된다" 고 했다')).toBe('"그는 ""안 된다"" 고 했다"')
  })

  it('평범한 값은 감싸지 않는다', () => {
    expect(csvCell('평범')).toBe('평범')
  })

  it('헤더와 행을 낸다', () => {
    const lines = toCsv([finding()]).split('\n')
    expect(lines[0]).toContain('failureScenario')
    expect(lines[1]).toContain('src/auth.ts')
  })

  it('없는 등급은 빈 칸이다 — "unknown" 을 지어내지 않는다', () => {
    expect(toCsv([finding()]).split('\n')[1]).toContain(',,')
  })
})

describe('For agents 마크다운', () => {
  it('자기완결적이다 — 파일·시나리오·지시문을 전부 담는다', () => {
    const m = toAgentMarkdown([finding()], { repoId: 'r' })
    expect(m).toContain('src/auth.ts:12')
    expect(m).toContain('응답 시간')
    expect(m).toContain('timingSafeEqual')
  })

  it('빈 결과를 "안전하다"로 말하지 않는다', () => {
    const m = toAgentMarkdown([], { repoId: 'r' })
    expect(m).toContain('"안전하다"가 아니라')
  })

  it('PLAUSIBLE 과 unknown 의 뜻을 적는다 — 받는 쪽이 오해하면 안 된다', () => {
    const m = toAgentMarkdown([finding()], { repoId: 'r' })
    expect(m).toContain('PLAUSIBLE')
    expect(m).toContain('판정하지 못했다는 뜻')
  })

  it('패치가 있으면 담는다', () => {
    const m = toAgentMarkdown([finding({ suggestedPatch: '-a\n+b' })], { repoId: 'r' })
    expect(m).toContain('```diff')
  })

  it('패치가 없으면 빈 블록을 만들지 않는다', () => {
    expect(toAgentMarkdown([finding()], { repoId: 'r' })).not.toContain('```diff')
  })
})

describe('JSON', () => {
  it('findings 를 감싼다', () => {
    expect(JSON.parse(toJson([finding()])).findings).toHaveLength(1)
  })
})

describe('SARIF 지문', () => {
  it('빈 지문을 내보내지 않는다 — 전부 같은 것으로 묶인다', () => {
    const d = JSON.parse(toSarif([finding({ fingerprint: '' })], { version: '0' }))
    expect(d.runs[0].results[0]).not.toHaveProperty('partialFingerprints')
  })

  it('지문이 있으면 넣는다', () => {
    const d = JSON.parse(toSarif([finding({ fingerprint: 'abc' })], { version: '0' }))
    expect(d.runs[0].results[0].partialFingerprints.veriqo).toBe('abc')
  })
})
