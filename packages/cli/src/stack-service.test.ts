import type { FileDiff } from '@veriqo/core'
import { describe, expect, it } from 'vitest'
import { priority, renderBudgeted } from './stack-service.js'

const file = (path: string, lines: number): FileDiff => ({
  path,
  kind: 'modified',
  binary: false,
  hunks: [
    {
      oldStart: 1,
      oldCount: lines,
      newStart: 1,
      newCount: lines,
      heading: '',
      lines: Array.from({ length: lines }, (_, i) => ({
        kind: 'add' as const,
        text: `${'x'.repeat(40)} ${i}`,
        newLine: i + 1,
      })),
    },
  ],
})

describe('파일 우선순위', () => {
  it('소스가 먼저다', () => {
    expect(priority('src/a.ts')).toBe(1)
  })

  it('테스트는 소스보다 뒤다 — 계약을 이해하는 데는 구현이 먼저다', () => {
    expect(priority('src/a.test.ts')).toBeGreaterThan(priority('src/a.ts'))
    expect(priority('tests/a.ts')).toBeGreaterThan(priority('src/a.ts'))
    expect(priority('src/__tests__/a.ts')).toBeGreaterThan(priority('src/a.ts'))
  })

  it('락파일·생성물이 마지막이다', () => {
    for (const p of ['pnpm-lock.yaml', 'package-lock.json', 'Cargo.lock', 'go.sum']) {
      expect(priority(p), p).toBe(3)
    }
    expect(priority('packages/a/dist/index.js')).toBe(3)
    expect(priority('web/app.min.js')).toBe(3)
  })

  it('이름에 test 가 들어간 소스를 테스트로 보지 않는다', () => {
    expect(priority('src/testing-utils.ts')).toBe(1)
    expect(priority('src/contest.ts')).toBe(1)
  })
})

describe('예산 렌더', () => {
  it('다 들어가면 자르지 않는다', () => {
    const r = renderBudgeted([file('a.ts', 2)], 100_000)
    expect(r.truncated).toBe(false)
    expect(r.unseen).toEqual([])
  })

  it('무엇이 잘렸는지 돌려준다 — 안 알려주면 모델 탓이 된다', () => {
    const r = renderBudgeted([file('a.ts', 40), file('b.ts', 40)], 1500)
    expect(r.truncated).toBe(true)
    expect(r.unseen.length).toBeGreaterThan(0)
  })

  it('락파일을 소스보다 먼저 버린다', () => {
    const r = renderBudgeted([file('pnpm-lock.yaml', 40), file('src/a.ts', 40)], 2200)
    expect(r.unseen).toEqual(['pnpm-lock.yaml'])
    expect(r.text).toContain('src/a.ts')
  })

  it('테스트를 소스보다 먼저 버린다', () => {
    const r = renderBudgeted([file('src/a.test.ts', 40), file('src/a.ts', 40)], 2200)
    expect(r.unseen).toEqual(['src/a.test.ts'])
  })

  it('출력은 원래 파일 순서다 — 우선순위가 읽는 순서까지 바꾸면 안 된다', () => {
    const r = renderBudgeted([file('z.test.ts', 2), file('a.ts', 2)], 100_000)
    expect(r.text.indexOf('z.test.ts')).toBeLessThan(r.text.indexOf('a.ts'))
  })
})
