import { describe, expect, it } from 'vitest'
import { parseUnifiedDiff } from '../diff/parse.js'
import { buildAnchorIndex, resolveAnchor } from './anchor.js'

/**
 * `acme-infra#10` 의 실제 hunk 배치를 재현한다.
 * `docs/ci-runners.md` 의 hunk 는 170-179 와 183-190 이고, 사이에 180-182 가 비어 있다.
 */
const diff = parseUnifiedDiff(
  [
    'diff --git a/docs/ci-runners.md b/docs/ci-runners.md',
    '--- a/docs/ci-runners.md',
    '+++ b/docs/ci-runners.md',
    '@@ -170,10 +170,10 @@',
    ...Array.from({ length: 10 }, (_, i) => (i === 3 ? '+바뀐 줄' : ' 문맥')),
    '@@ -183,8 +183,8 @@',
    ...Array.from({ length: 8 }, (_, i) => (i === 2 ? '+또 바뀐 줄' : ' 문맥')),
  ].join('\n'),
)

const index = buildAnchorIndex(diff)

describe('앵커 인덱스', () => {
  it('hunk 단위로 구간을 나눈다 — 파일 하나로 접으면 간격을 못 본다', () => {
    const ranges = index.get('docs/ci-runners.md')
    expect(ranges).toHaveLength(2)
    expect(ranges?.[0]).toEqual({ start: 170, end: 179 })
    expect(ranges?.[1]).toEqual({ start: 183, end: 190 })
  })

  it('바이너리 파일은 넣지 않는다', () => {
    const bin = parseUnifiedDiff(
      ['diff --git a/x.png b/x.png', 'Binary files a/x.png and b/x.png differ'].join('\n'),
    )
    expect(buildAnchorIndex(bin).size).toBe(0)
  })
})

describe('앵커 해석', () => {
  it('hunk 안의 한 줄은 그대로 쓴다', () => {
    const r = resolveAnchor(index, 'docs/ci-runners.md', 173, 173)
    expect(r).toEqual({ ok: true, line: 173 })
  })

  it('hunk 안의 범위는 그대로 쓴다', () => {
    const r = resolveAnchor(index, 'docs/ci-runners.md', 173, 176)
    expect(r).toEqual({ ok: true, line: 176, startLine: 173 })
  })

  it('hunk 를 가로지르는 범위를 좁힌다 — GitHub 이 거부한다', () => {
    // acme-infra#10 을 떨어뜨린 바로 그 범위다: 169-187.
    // 169 는 diff 밖이고 범위가 두 hunk 를 가로지른다.
    const r = resolveAnchor(index, 'docs/ci-runners.md', 169, 187)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.line).toBe(187)
    // 187 이 든 hunk(183-190) 안으로 시작이 당겨졌다
    expect(r.startLine).toBe(183)
  })

  it('시작이 diff 밖이면 hunk 경계로 당긴다', () => {
    const r = resolveAnchor(index, 'docs/ci-runners.md', 165, 175)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.startLine).toBe(170)
  })

  it('끝이 밖이고 시작이 안이면 시작 hunk 로 옮긴다', () => {
    const r = resolveAnchor(index, 'docs/ci-runners.md', 175, 250)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.line).toBe(175)
    expect(r.startLine).toBeUndefined()
  })

  it('둘 다 밖이면 거부하고 구간을 알려준다', () => {
    const r = resolveAnchor(index, 'docs/ci-runners.md', 1, 5)
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.reason).toContain('diff 밖')
    // 어디에 달 수 있는지 말해 준다
    expect(r.reason).toContain('170-179')
  })

  it('diff 에 없는 파일은 거부한다', () => {
    const r = resolveAnchor(index, 'src/other.ts', 10, 10)
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.reason).toContain('diff 에 없다')
  })

  it('hunk 간격에 든 줄은 거부한다', () => {
    // 180-182 는 어느 hunk 에도 없다.
    const r = resolveAnchor(index, 'docs/ci-runners.md', 181, 181)
    expect(r.ok).toBe(false)
  })
})
