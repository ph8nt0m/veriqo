import { describe, expect, it } from 'vitest'
import { parseVerdict } from './run.js'

/**
 * `runPreMergeChecks` 자체는 `claude` 를 띄우므로 여기서 돌리지 않는다.
 * 검사할 것은 **모델 출력을 믿지 않는 경계**다.
 */
describe('판정 파싱', () => {
  it('세 값만 받는다', () => {
    for (const status of ['passed', 'violated', 'inconclusive']) {
      expect(parseVerdict({ status, explanation: 'e' })?.status).toBe(status)
    }
  })

  it('모르는 status 를 버린다 — 표에 undefined 가 뜨면 안 된다', () => {
    expect(parseVerdict({ status: 'ok', explanation: 'e' })).toBeUndefined()
    expect(parseVerdict({ explanation: 'e' })).toBeUndefined()
  })

  it('설명이 없거나 비면 버린다 — 근거 없는 판정이다', () => {
    expect(parseVerdict({ status: 'passed' })).toBeUndefined()
    expect(parseVerdict({ status: 'passed', explanation: '   ' })).toBeUndefined()
    expect(parseVerdict({ status: 'passed', explanation: 12 })).toBeUndefined()
  })

  it('객체가 아니면 버린다', () => {
    expect(parseVerdict(null)).toBeUndefined()
    expect(parseVerdict('passed')).toBeUndefined()
    expect(parseVerdict(undefined)).toBeUndefined()
  })

  it('resolution 이 비면 키를 만들지 않는다', () => {
    expect(parseVerdict({ status: 'passed', explanation: 'e', resolution: '' })).not.toHaveProperty(
      'resolution',
    )
    expect(
      parseVerdict({ status: 'violated', explanation: 'e', resolution: 'x' })?.resolution,
    ).toBe('x')
  })

  it('resolution 이 문자열이 아니면 무시한다', () => {
    expect(parseVerdict({ status: 'passed', explanation: 'e', resolution: 1 })).not.toHaveProperty(
      'resolution',
    )
  })
})
