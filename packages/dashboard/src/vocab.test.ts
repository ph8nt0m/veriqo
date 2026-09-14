import {
  CATEGORIES,
  RUN_STATUS_LABEL as CORE_RUN_STATUS_LABEL,
  SECTION_HINT as CORE_SECTION_HINT,
  SECTION_LABEL as CORE_SECTION_LABEL,
  TRIAGE_ORDER as CORE_TRIAGE_ORDER,
  producedFindings as coreProducedFindings,
  FINDING_TYPES,
  SEVERITIES,
  type ViewStatus,
} from '@veriqo/core'
import { describe, expect, it } from 'vitest'
import {
  CATEGORY_LABEL,
  CATEGORY_TONE,
  producedFindings,
  RUN_STATUS_LABEL,
  SECTION_LABEL,
  SEVERITY_ORDER,
  TRIAGE_ORDER,
  TYPE_LABEL,
} from './vocab'

/**
 * 브라우저 사본이 core 와 벌어지지 않는지 검사한다.
 *
 * 대시보드는 `@veriqo/core` 에서 **값을 임포트할 수 없다** (node:crypto 가 딸려
 * 온다). 그래서 사본을 두고 이 테스트로 고정한다. 이 파일이 없으면 severity 나
 * 섹션 하나가 조용히 빠져 화면에서 사라진다.
 */

describe('닫힌 어휘 드리프트', () => {
  it('severity 6개가 core 와 같은 순서다', () => {
    expect(SEVERITY_ORDER).toEqual([...SEVERITIES])
  })

  it('category 6개의 키가 core 와 일치한다', () => {
    expect(Object.keys(CATEGORY_LABEL).sort()).toEqual([...CATEGORIES].sort())
    expect(Object.keys(CATEGORY_TONE).sort()).toEqual([...CATEGORIES].sort())
  })

  it('type 3개의 키가 core 와 일치한다', () => {
    expect(Object.keys(TYPE_LABEL).sort()).toEqual([...FINDING_TYPES].sort())
  })

  it('상태 라벨이 core 와 글자까지 같다', () => {
    expect(RUN_STATUS_LABEL).toEqual(CORE_RUN_STATUS_LABEL)
  })

  it('triage 순서와 섹션 라벨이 core 와 같다', () => {
    expect(TRIAGE_ORDER).toEqual([...CORE_TRIAGE_ORDER])
    expect(SECTION_LABEL).toEqual(CORE_SECTION_LABEL)
    // 힌트는 마크다운 강조(`**`)를 빼고 쓴다. 같은 섹션 집합인지만 확인한다.
    expect(Object.keys(CORE_SECTION_HINT).sort()).toEqual([...CORE_TRIAGE_ORDER].sort())
  })

  it('producedFindings 가 core 와 같은 판정을 낸다', () => {
    const all: ViewStatus[] = [
      'success',
      'skipped',
      'error',
      'rate_limited',
      'cancelled',
      'running',
    ]
    for (const s of all) {
      expect(producedFindings(s), s).toBe(coreProducedFindings(s))
    }
  })

  it('success 만 findings 를 생산한다', () => {
    expect(producedFindings('success')).toBe(true)
    expect(producedFindings('running')).toBe(false)
  })
})
