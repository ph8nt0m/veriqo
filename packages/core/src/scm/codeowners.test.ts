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

describe('앵커링 — 뒤의 `/` 는 고정이 아니다', () => {
  /**
   * GitHub CODEOWNERS 문서: `apps/ @octocat` 은 "리포 **어디든** apps
   * 디렉터리의 모든 파일". gitignore 규칙과 같다 — 슬래시가 **앞이나 중간**에
   * 있어야 루트에 고정되고, 맨 뒤의 슬래시는 "디렉터리"라는 뜻일 뿐이다.
   *
   * 처음 구현은 `**` 를 먼저 붙이고 나서 슬래시 유무를 봐서, `apps/` 가
   * `apps/**` 가 되어 "슬래시가 있다"로 판정돼 루트에 고정됐다.
   */
  it('뒤에만 `/` 가 있으면 어느 깊이에서든 걸린다', () => {
    expect(matchesPattern('apps/web/index.ts', 'apps/')).toBe(true)
    expect(matchesPattern('packages/apps/web/index.ts', 'apps/')).toBe(true)
    expect(matchesPattern('services/apps/main.ts', 'apps/')).toBe(true)
    expect(matchesPattern('src/build/x.js', 'build/')).toBe(true)
  })

  it('중간에 `/` 가 있으면 루트에 고정된다', () => {
    expect(matchesPattern('src/api/x.ts', 'src/api/')).toBe(true)
    expect(matchesPattern('x/src/api/y.ts', 'src/api/')).toBe(false)
  })

  it('앞의 `/` 도 루트에 고정된다', () => {
    expect(matchesPattern('a.ts', '/a.ts')).toBe(true)
    expect(matchesPattern('src/a.ts', '/a.ts')).toBe(false)
  })

  it('디렉터리 패턴은 그 디렉터리 자체가 아니라 안의 파일에 걸린다', () => {
    expect(matchesPattern('apps', 'apps/')).toBe(false)
    expect(matchesPattern('apps/x', 'apps/')).toBe(true)
  })
})
