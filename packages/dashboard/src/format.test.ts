import { describe, expect, it } from 'vitest'
import {
  BAND_TONE,
  CONFIDENCE_NOTE,
  effortText,
  formatCost,
  formatDuration,
  formatRelative,
  percent,
  SEVERITY_TONE,
  STATUS_TONE,
  shortenPath,
} from './format'

describe('비용 표시', () => {
  it('1센트 미만도 0 으로 만들지 않는다', () => {
    // 라운딩으로 0 을 만들면 총합이 실제 지출과 벌어진다.
    expect(formatCost(0.0004)).toBe('$0.0004')
    expect(formatCost(0.0004)).not.toBe('$0.00')
  })

  it('구간별로 자릿수를 바꾼다', () => {
    expect(formatCost(0.5)).toBe('$0.500')
    expect(formatCost(22.7)).toBe('$22.70')
  })

  it('0 과 비정상 입력은 $0 이다', () => {
    expect(formatCost(0)).toBe('$0')
    expect(formatCost(Number.NaN)).toBe('$0')
    expect(formatCost(-1)).toBe('$0')
  })
})

describe('소요 시간', () => {
  it('모르는 것은 대시로 남긴다 — 0 으로 추측하지 않는다', () => {
    expect(formatDuration(undefined)).toBe('—')
  })

  it('밀리초·초·분 단위를 쓴다', () => {
    expect(formatDuration(320)).toBe('320ms')
    expect(formatDuration(28_800)).toBe('28.8s')
    expect(formatDuration(84_800)).toBe('1m 25s')
  })

  it('없는 시각을 만들지 않는다', () => {
    // 분을 자른 뒤 나머지를 반올림하면 `1m 60s` 가 나온다.
    expect(formatDuration(119_600)).toBe('2m 00s')
    expect(formatDuration(91_500)).toBe('1m 32s')
    expect(formatDuration(59_600)).toBe('59.6s')
    for (let ms = 60_000; ms < 200_000; ms += 100) {
      expect(formatDuration(ms), String(ms)).not.toContain('60s')
    }
  })
})

describe('상대 시각', () => {
  const now = Date.parse('2026-09-14T12:00:00Z')

  it('미래 시각을 NaN 으로 만들지 않는다', () => {
    // 시계 차이가 있는 행이 `NaN전` 으로 보이면 데이터를 의심하게 된다.
    expect(formatRelative(now / 1000 + 500, now)).toBe('방금')
  })

  it('구간마다 단위를 바꾼다', () => {
    expect(formatRelative(now / 1000 - 30, now)).toBe('30초 전')
    expect(formatRelative(now / 1000 - 180, now)).toBe('3분 전')
    expect(formatRelative(now / 1000 - 7200, now)).toBe('2시간 전')
    expect(formatRelative(now / 1000 - 86_400 * 3, now)).toBe('3일 전')
  })

  it('한 달보다 오래된 것은 날짜로 쓴다', () => {
    expect(formatRelative(Date.parse('2026-01-02T00:00:00Z') / 1000, now)).toBe('2026-01-02')
  })

  it('없는 값은 대시다', () => {
    expect(formatRelative(0, now)).toBe('—')
  })
})

describe('경로 줄이기', () => {
  it('짧으면 그대로 둔다', () => {
    expect(shortenPath('src/a.ts')).toBe('src/a.ts')
  })

  it('파일명은 자르지 않는다 — 왼쪽을 버린다', () => {
    const p = 'packages/core/src/review/very/deep/nested/run.ts'
    const out = shortenPath(p, 24)
    expect(out.endsWith('run.ts')).toBe(true)
    expect(out.startsWith('…')).toBe(true)
    expect(out.length).toBeLessThanOrEqual(25)
  })

  it('파일명 자체가 한계보다 길면 뒤를 남긴다', () => {
    const out = shortenPath('a/extremely-long-single-file-name.ts', 12)
    expect(out.endsWith('name.ts')).toBe(true)
  })
})

describe('effort 2×2', () => {
  it('네 칸 모두 다른 이름을 갖는다', () => {
    const names = [
      effortText({ effort: 'low', reward: 'high' }),
      effortText({ effort: 'high', reward: 'high' }),
      effortText({ effort: 'low', reward: 'low' }),
      effortText({ effort: 'high', reward: 'low' }),
    ]
    expect(new Set(names).size).toBe(4)
    expect(names[0]).toBe('quick win')
  })
})

describe('톤 매핑', () => {
  it('Ready 만 초록 톤이다 — 밴드 4개를 2색으로 줄이지 않는다', () => {
    expect(BAND_TONE.Ready).toBe('ready')
    expect(new Set(Object.values(BAND_TONE)).size).toBe(4)
  })

  it('severity·상태 매핑에 빠진 키가 없다', () => {
    expect(Object.keys(SEVERITY_TONE)).toHaveLength(6)
    expect(Object.keys(STATUS_TONE)).toHaveLength(6)
  })

  it('confidence 는 변경이 아니라 주장을 수식한다', () => {
    // low 를 "문제 있음" 으로 읽히게 쓰면 안 된다 — 근거 부재라는 뜻이다.
    expect(CONFIDENCE_NOTE.low).toContain('근거')
    expect(CONFIDENCE_NOTE.high).not.toContain('근거를 충분히 보지')
  })
})

describe('백분율', () => {
  it('0..1 을 자르고 반올림한다', () => {
    expect(percent(0.856)).toBe('86%')
    expect(percent(1.4)).toBe('100%')
    expect(percent(-1)).toBe('0%')
    expect(percent(Number.NaN)).toBe('—')
  })
})
