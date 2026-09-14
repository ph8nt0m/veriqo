import { describe, expect, it } from 'vitest'
import {
  applySummary,
  DEFAULT_SUMMARY_PLACEHOLDER,
  DEFAULT_TITLE_PLACEHOLDER,
  SUMMARY_BEGIN,
  shouldWriteSummary,
  shouldWriteTitle,
  stripSummary,
  summaryPlaceholder,
  titlePlaceholder,
} from './description.js'

describe('플레이스홀더', () => {
  it('기본값을 쓴다', () => {
    expect(summaryPlaceholder({})).toBe(DEFAULT_SUMMARY_PLACEHOLDER)
    expect(titlePlaceholder({})).toBe(DEFAULT_TITLE_PLACEHOLDER)
  })

  it('설정으로 바꿀 수 있다', () => {
    expect(summaryPlaceholder({ reviews: { high_level_summary_placeholder: '@요약' } })).toBe(
      '@요약',
    )
  })

  it('빈 문자열은 기본값으로 되돌린다', () => {
    expect(summaryPlaceholder({ reviews: { high_level_summary_placeholder: '  ' } })).toBe(
      DEFAULT_SUMMARY_PLACEHOLDER,
    )
  })
})

describe('요약을 쓸지 판단', () => {
  it('기본은 쓴다', () => {
    expect(shouldWriteSummary({}, 'PR 본문')).toBe(true)
  })

  it('끄면 쓰지 않는다', () => {
    expect(shouldWriteSummary({ reviews: { high_level_summary: false } }, 'PR 본문')).toBe(false)
  })

  it('꺼져 있어도 플레이스홀더가 있으면 쓴다 (문서 명시)', () => {
    // 사용자가 자리를 지정했다면 그게 더 강한 의사표시다.
    expect(
      shouldWriteSummary(
        { reviews: { high_level_summary: false } },
        `본문 ${DEFAULT_SUMMARY_PLACEHOLDER}`,
      ),
    ).toBe(true)
  })

  it('워크스루로 옮기면 설명에는 쓰지 않는다', () => {
    expect(
      shouldWriteSummary({ reviews: { high_level_summary_in_walkthrough: true } }, '본문'),
    ).toBe(false)
  })
})

describe('요약 삽입', () => {
  it('플레이스홀더 자리에 치환한다', () => {
    const body = `앞\n${DEFAULT_SUMMARY_PLACEHOLDER}\n뒤`
    const out = applySummary(body, '내 요약', {})
    expect(out).toContain('앞')
    expect(out).toContain('뒤')
    expect(out).toContain('내 요약')
    expect(out).not.toContain(DEFAULT_SUMMARY_PLACEHOLDER)
    // 플레이스홀더 위치를 지켰다
    expect(out.indexOf('내 요약')).toBeGreaterThan(out.indexOf('앞'))
    expect(out.indexOf('내 요약')).toBeLessThan(out.indexOf('뒤'))
  })

  it('플레이스홀더가 없으면 하단에 붙인다', () => {
    const out = applySummary('원래 본문', '내 요약', {})
    expect(out.startsWith('원래 본문')).toBe(true)
    expect(out).toContain('내 요약')
  })

  it('빈 본문도 다룬다', () => {
    expect(applySummary('', '내 요약', {})).toContain('내 요약')
  })

  it('재생성 시 우리 구간만 교체한다', () => {
    // 사용자가 구간 밖에 쓴 내용을 지우면 안 된다.
    const first = applySummary('사용자 본문', '요약 v1', {})
    const second = applySummary(first, '요약 v2', {})
    expect(second).toContain('사용자 본문')
    expect(second).toContain('요약 v2')
    expect(second).not.toContain('요약 v1')
    // 구간이 하나만 남는다
    expect(second.split(SUMMARY_BEGIN)).toHaveLength(2)
  })

  it('여러 번 재생성해도 구간이 늘어나지 않는다', () => {
    let body = 'x'
    for (let i = 0; i < 5; i += 1) body = applySummary(body, `v${i}`, {})
    expect(body.split(SUMMARY_BEGIN)).toHaveLength(2)
    expect(body).toContain('v4')
  })

  it('플레이스홀더가 여러 개면 첫 자리만 쓴다', () => {
    const ph = DEFAULT_SUMMARY_PLACEHOLDER
    const out = applySummary(`${ph} 중간 ${ph}`, '요약', {})
    expect(out.split(ph)).toHaveLength(2)
  })

  it('커스텀 플레이스홀더를 존중한다', () => {
    const config = { reviews: { high_level_summary_placeholder: '@요약자리' } }
    const out = applySummary('앞 @요약자리 뒤', '내용', config)
    expect(out).not.toContain('@요약자리')
    expect(out).toContain('내용')
  })
})

describe('요약 제거', () => {
  it('우리 구간만 지운다', () => {
    const body = applySummary('사용자 본문', '요약', {})
    expect(stripSummary(body).trim()).toBe('사용자 본문')
  })

  it('구간이 없으면 그대로 둔다', () => {
    expect(stripSummary('그냥 본문')).toBe('그냥 본문')
  })
})

describe('제목 자동생성', () => {
  it('플레이스홀더일 때만 건드린다', () => {
    // 제목은 사용자가 신중히 쓴 것일 가능성이 높고 덮어쓰면 되돌리기 번거롭다.
    expect(shouldWriteTitle({}, DEFAULT_TITLE_PLACEHOLDER)).toBe(true)
    expect(shouldWriteTitle({}, '실제 제목')).toBe(false)
  })

  it('공백을 무시한다', () => {
    expect(shouldWriteTitle({}, `  ${DEFAULT_TITLE_PLACEHOLDER}  `)).toBe(true)
  })

  it('플레이스홀더를 포함만 해도 건드리지 않는다', () => {
    expect(shouldWriteTitle({}, `${DEFAULT_TITLE_PLACEHOLDER} 추가 설명`)).toBe(false)
  })
})
