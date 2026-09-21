import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { withTimestamps } from './daemon-command.js'

/**
 * 도움말에 적힌 명령은 **전부** 실제로 받아야 한다.
 *
 * `veriqo status` 를 새로 만들고 도움말에도 적었는데, 허용 목록(`KNOWN`)에 빠뜨려
 * "알 수 없는 커맨드"로 거부됐다. `main` 은 불러오기만 해도 실행되는 구조라, 소스를
 * 읽어 두 목록을 맞춰 본다.
 */
describe('CLI 명령 목록', () => {
  const src = readFileSync(join(__dirname, 'cli.ts'), 'utf8')

  it('도움말의 명령이 모두 허용 목록에 있다', () => {
    const usage = src.slice(src.indexOf('const USAGE'), src.indexOf('스코프 ('))
    const documented = [...usage.matchAll(/^\s+veriqo ([a-z][\w-]*)/gm)].map((m) => m[1])
    const knownBlock = src.slice(
      src.indexOf('const KNOWN = ['),
      src.indexOf(']', src.indexOf('const KNOWN = [')),
    )
    const known = [...knownBlock.matchAll(/'([a-z][\w-]*)'/g)].map((m) => m[1])
    expect(documented.length).toBeGreaterThan(5)
    const missing = [...new Set(documented)].filter((c) => !known.includes(c))
    expect(missing).toEqual([])
  })
})

/**
 * 데몬 로그의 시각.
 *
 * 로그에 시각이 없어서 "푸시부터 리뷰까지 얼마나 걸리나"를 로그로 답할 수 없었고,
 * 리뷰 행 시각만 보다가 자리 대기와 게이팅이 빠진 숫자로 "병목이 없다"고 잘못
 * 판단했다 (2026-09-21).
 */
describe('데몬 로그 시각', () => {
  it('줄마다 시각을 붙인다', () => {
    const out: string[] = []
    const io = withTimestamps({ stdout: (s) => out.push(s), stderr: (s) => out.push(s) })
    io.stderr('리뷰 시작')
    expect(out[0]).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} 리뷰 시작$/)
  })

  it('여러 줄짜리도 줄마다 붙인다 — 한 줄만 붙으면 정렬이 깨진다', () => {
    const out: string[] = []
    const io = withTimestamps({ stdout: (s) => out.push(s), stderr: (s) => out.push(s) })
    io.stdout('첫 줄\n둘째 줄')
    const lines = (out[0] ?? '').split('\n')
    expect(lines).toHaveLength(2)
    for (const l of lines) expect(l).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} /)
  })
})
