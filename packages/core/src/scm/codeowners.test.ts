import { describe, expect, it } from 'vitest'
import { matchesPattern, ownersFor, parseCodeowners } from './codeowners.js'

describe('CODEOWNERS 파싱', () => {
  it('패턴과 소유자를 읽는다', () => {
    expect(parseCodeowners('*.ts @alice @org/team')).toEqual([
      { pattern: '*.ts', owners: ['@alice', '@org/team'] },
    ])
  })

  it('주석과 빈 줄을 버린다', () => {
    const rules = parseCodeowners('# 소유자 표\n\n*.ts @alice # 프론트\n')
    expect(rules).toEqual([{ pattern: '*.ts', owners: ['@alice'] }])
  })

  it('소유자가 없는 줄은 버린다 — 엉뚱한 토큰을 리뷰어로 만들지 않는다', () => {
    expect(parseCodeowners('*.ts\nsrc/ not-an-owner')).toEqual([])
  })

  it('이메일 소유자도 읽는다', () => {
    expect(parseCodeowners('docs/ dev@example.com')[0]?.owners).toEqual(['dev@example.com'])
  })
})

describe('패턴 매칭', () => {
  it('확장자 패턴은 어느 깊이에서든 걸린다', () => {
    expect(matchesPattern('src/a.ts', '*.ts')).toBe(true)
    expect(matchesPattern('a.ts', '*.ts')).toBe(true)
    expect(matchesPattern('a.js', '*.ts')).toBe(false)
  })

  it('앞의 `/` 는 루트에 고정한다', () => {
    expect(matchesPattern('a.ts', '/a.ts')).toBe(true)
    expect(matchesPattern('src/a.ts', '/a.ts')).toBe(false)
  })

  it('뒤의 `/` 는 디렉터리 이하 전부다', () => {
    expect(matchesPattern('src/deep/a.ts', 'src/')).toBe(true)
    expect(matchesPattern('other/a.ts', 'src/')).toBe(false)
  })

  it('`*` 는 슬래시를 넘지 않는다', () => {
    expect(matchesPattern('src/a.ts', 'src/*')).toBe(true)
    expect(matchesPattern('src/deep/a.ts', 'src/*')).toBe(false)
  })

  it('`**` 는 슬래시를 넘는다', () => {
    expect(matchesPattern('src/deep/a.ts', 'src/**')).toBe(true)
  })

  it('`**/` 는 0개 이상의 디렉터리다', () => {
    expect(matchesPattern('a.ts', '**/a.ts')).toBe(true)
    expect(matchesPattern('x/y/a.ts', '**/a.ts')).toBe(true)
  })
})

describe('소유자 결정', () => {
  const rules = parseCodeowners(['* @default', 'src/api/ @api-team', '*.md @docs'].join('\n'))

  it('**마지막으로 일치한 규칙이 이긴다**', () => {
    // 첫 일치가 이긴다고 구현하면 `*` 가 모든 파일을 가져가 제안이 무의미해진다.
    expect(ownersFor('src/api/x.ts', rules)).toEqual(['@api-team'])
  })

  it('일치가 하나면 그것이다', () => {
    expect(ownersFor('src/web/x.ts', rules)).toEqual(['@default'])
  })

  it('뒤에 온 규칙이 앞의 구체적인 규칙을 덮는다', () => {
    // `*.md` 가 `src/api/` 뒤에 있으므로 `src/api/x.md` 는 @docs 다.
    expect(ownersFor('src/api/x.md', rules)).toEqual(['@docs'])
  })

  it('아무것도 안 맞으면 빈 배열이다', () => {
    expect(ownersFor('x.ts', parseCodeowners('src/ @a'))).toEqual([])
  })
})
