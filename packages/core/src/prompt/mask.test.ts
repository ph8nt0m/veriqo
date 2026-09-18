import { describe, expect, it } from 'vitest'
import {
  formatMaskHits,
  isConfigPath,
  knownSecretValues,
  MIN_ASSIGNED_SECRET_LENGTH,
  marker,
  maskAll,
  maskDeep,
  maskFileDiffs,
  maskSecrets,
} from './mask.js'

/**
 * 과소 마스킹은 자격증명 유출이고, 과대 마스킹은 리뷰를 망친다.
 * 두 방향의 테스트를 같은 무게로 쓴다.
 */

describe('알려진 자격증명 형식', () => {
  it('개인키 블록을 통째로 가린다', () => {
    const text = [
      'const key = `',
      '-----BEGIN RSA PRIVATE KEY-----',
      'MIIEpAIBAAKCAQEA1234567890abcdef',
      'ZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZ',
      '-----END RSA PRIVATE KEY-----',
      '`',
    ].join('\n')
    const r = maskSecrets(text)
    // 조각으로 남으면 복원 가능할 수 있다
    expect(r.text).not.toContain('MIIEpAIBAAKCAQEA')
    expect(r.text).not.toContain('BEGIN RSA PRIVATE KEY')
    expect(r.text).toContain(marker('PRIVATE_KEY'))
    expect(r.hits).toEqual([{ kind: 'PRIVATE_KEY', count: 1 }])
  })

  it('AWS 액세스 키를 가린다', () => {
    const r = maskSecrets('aws_access_key_id = AKIAIOSFODNN7EXAMPLE')
    expect(r.text).not.toContain('AKIAIOSFODNN7EXAMPLE')
  })

  it('GitHub 토큰 두 형식을 가린다', () => {
    const a = maskSecrets(`token: ghp_${'a'.repeat(36)}`)
    expect(a.text).toContain(marker('GITHUB_TOKEN'))
    const b = maskSecrets(`token: github_pat_${'b'.repeat(30)}`)
    expect(b.text).toContain(marker('GITHUB_TOKEN'))
  })

  it('Slack·Google·OpenAI·Anthropic 키를 가린다', () => {
    expect(maskSecrets(`x = 'xoxb-${'1'.repeat(20)}'`).text).toContain(marker('SLACK_TOKEN'))
    expect(maskSecrets(`k = 'AIza${'C'.repeat(35)}'`).text).toContain(marker('GOOGLE_API_KEY'))
    expect(maskSecrets(`k = 'sk-${'d'.repeat(30)}'`).text).toContain(marker('OPENAI_KEY'))
    expect(maskSecrets(`k = 'sk-ant-${'e'.repeat(30)}'`).text).toContain(marker('ANTHROPIC_KEY'))
  })

  it('JWT 를 가린다', () => {
    const jwt = `eyJhbGciOiJIUzI1NiJ9.${'a'.repeat(20)}.${'b'.repeat(20)}`
    expect(maskSecrets(`const t = "${jwt}"`).text).toContain(marker('JWT'))
  })

  it('URI 의 비밀번호만 가리고 사용자명은 남긴다', () => {
    const r = maskSecrets('postgres://appuser:sup3rs3cret@db.local:5432/app')
    expect(r.text).toContain('appuser')
    expect(r.text).not.toContain('sup3rs3cret')
    expect(r.text).toContain('db.local:5432/app')
  })
})

describe('키 이름으로 판단하는 대입', () => {
  it('따옴표에 싸인 긴 리터럴을 가린다', () => {
    for (const line of [
      'const password = "abcdefghijklmnop"',
      "apiKey: 'abcdefghijklmnopqr'",
      'AUTH_TOKEN = `abcdefghijklmnopqrs`',
    ]) {
      expect(maskSecrets(line).text, line).toContain(marker('ASSIGNED_SECRET'))
    }
  })

  it('설정 파일에서는 따옴표 없는 값도 가린다', () => {
    for (const line of ['API_KEY=abcdefghijklmnopqrst', 'client_secret: abcdefghijklmnopqr']) {
      expect(maskSecrets(line, { allowUnquoted: true }).text, line).toContain(
        marker('ASSIGNED_SECRET'),
      )
    }
  })

  it('소스 파일의 따옴표 없는 우변은 표현식이다 — 가리지 않는다', () => {
    // P11 도그푸딩이 잡은 과대 마스킹. 넷 다 코드였다.
    for (const line of [
      '        outputTokens: usage.outputTokens,',
      "  headers: { 'X-Veriqo-Token': handle.info.token },",
      "  const token = randomBytes(24).toString('hex')",
      '  ...(input.cacheReadTokens !== undefined ? { cacheReadTokens: input.cacheReadTokens } : {}),',
    ]) {
      const r = maskSecrets(line)
      expect(r.text, line).toBe(line)
      expect(r.hits, line).toEqual([])
    }
  })

  it('따옴표 안의 특수문자를 표현식으로 오인하지 않는다', () => {
    // 도그푸딩 리뷰가 잡은 회귀. 강한 비밀번호에는 `$`·`(`·`{` 가 흔하다.
    for (const line of [
      'const clientSecret = "aB3$dE6fG9hJ2kL5"',
      "const password = 'p@ss(word)1234'",
      'DB_PASSWORD="Str0ng$Pass2024x"',
      'api_key: "a{b}c1234567890"',
    ]) {
      expect(maskSecrets(line, { allowUnquoted: true }).text, line).toContain(
        marker('ASSIGNED_SECRET'),
      )
    }
  })

  it('한 줄의 두 값을 가로질러 삼키지 않는다', () => {
    // 종결자를 막지 않으면 `"short", token: "` 을 하나로 본다.
    const line = 'const c = { password: "short", token: "abcdefghijklmnop" }'
    const out = maskSecrets(line).text
    expect(out).toContain('"short"')
    expect(out).not.toContain('abcdefghijklmnop')
    expect(out.match(/REDACTED_ASSIGNED_SECRET/g)).toHaveLength(1)
  })

  it('닫는 따옴표를 남기지 않는다', () => {
    const out = maskSecrets("const password = 'p@ss(word)1234'").text
    expect(out).toBe("const password = '***REDACTED_ASSIGNED_SECRET***'")
  })

  it('보간은 따옴표 안이어도 표현식이다', () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: 보간 리터럴 자체가 검사 대상이다
    expect(maskSecrets('const token = `Bearer ${accessTokenValue}`').text).toContain('accessToken')
  })

  it('코드를 자르지 않는다 — 깨진 문법이 모델로 가면 안 된다', () => {
    // 실측에서 `const token = ***REDACTED***).toString('hex')` 가 나갔다.
    const line = "const token = randomBytes(24).toString('hex')"
    expect(maskSecrets(line, { allowUnquoted: true }).text).toBe(line)
  })

  it('설정 파일이어도 프로퍼티 접근은 가리지 않는다', () => {
    const line = 'api_key: process.env.SOMETHING_LONG'
    expect(maskSecrets(line, { allowUnquoted: true }).text).toBe(line)
  })

  it('보간이 든 값은 표현식이다', () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: 보간 리터럴 자체가 검사 대상이다
    const line = 'const token = `Bearer ${accessTokenValue}`'
    expect(maskSecrets(line).text).toBe(line)
  })

  it('Stripe 키는 형식으로 잡는다 — 전부 단어 문자라 대입 규칙이 놓친다', () => {
    const line = 'const secretKey = sk_' + 'live_4eC39HqLyjWDarjtT1zdp7dc'
    const r = maskSecrets(line)
    expect(r.text).toContain(marker('STRIPE_KEY'))
    expect(r.text).not.toContain('4eC39HqLyjWDarjtT1zdp7dc')
  })

  it('짧은 값은 플레이스홀더로 보고 남긴다', () => {
    // `PASSWORD=changeme` 를 가리면 리뷰어가 그걸 지적할 수 없다.
    const r = maskSecrets('PASSWORD=changeme')
    expect(r.text).toContain('changeme')
    expect(r.hits).toEqual([])
  })

  it('빈 값을 남긴다', () => {
    expect(maskSecrets('SECRET=""').text).toContain('SECRET=""')
  })

  it('시크릿과 무관한 키는 건드리지 않는다', () => {
    const code = 'const userName = "abcdefghijklmnopqrstuvwxyz"'
    expect(maskSecrets(code).text).toBe(code)
  })
})

describe('과대 마스킹을 하지 않는다', () => {
  it('평범한 코드를 그대로 둔다', () => {
    const code = [
      'export function sum(xs: number[]): number {',
      '  return xs.reduce((a, b) => a + b, 0)',
      '}',
    ].join('\n')
    expect(maskSecrets(code).text).toBe(code)
  })

  it('해시·체크섬을 가리지 않는다', () => {
    // 엔트로피만으로 판단하면 이런 것이 다 걸려 리뷰가 불가능해진다.
    const code = 'const sha = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"'
    expect(maskSecrets(code).text).toBe(code)
  })

  it('base64 데이터 리터럴을 가리지 않는다', () => {
    const code = 'const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8"'
    expect(maskSecrets(code).text).toBe(code)
  })

  it('UUID 를 가리지 않는다', () => {
    const code = "const id = '550e8400-e29b-41d4-a716-446655440000'"
    expect(maskSecrets(code).text).toBe(code)
  })

  it('URL 을 그대로 둔다 (비밀번호가 없으면)', () => {
    const code = "fetch('https://api.example.com/v1/users?limit=100')"
    expect(maskSecrets(code).text).toBe(code)
  })
})

describe('결정론과 멱등성', () => {
  it('같은 입력이 같은 출력을 낸다 (캐시 프리픽스 유지)', () => {
    const text = `key = ghp_${'z'.repeat(36)}`
    expect(maskSecrets(text).text).toBe(maskSecrets(text).text)
  })

  it('두 번 마스킹해도 표식이 겹치지 않는다', () => {
    const once = maskSecrets(`API_KEY=${'q'.repeat(20)}`).text
    const twice = maskSecrets(once)
    expect(twice.text).toBe(once)
    expect(twice.hits).toEqual([])
  })

  it('원문 해시를 남기지 않는다 (해시도 유출 경로다)', () => {
    const secret = 'a'.repeat(40)
    const out = maskSecrets(`SECRET=${secret}`, { allowUnquoted: true }).text
    expect(out).toContain('***REDACTED_ASSIGNED_SECRET***')
    // 표식 외에 원문 유래 문자열이 없다
    expect(out).not.toContain(secret.slice(0, 8))
  })
})

describe('보고', () => {
  it('무엇을 몇 개 가렸는지 센다', () => {
    const r = maskSecrets(`a = ghp_${'a'.repeat(36)}\nb = ghp_${'b'.repeat(36)}`)
    expect(r.hits).toEqual([{ kind: 'GITHUB_TOKEN', count: 2 }])
  })

  it('보고 순서가 결정론적이다', () => {
    const text = `k = AKIAIOSFODNN7EXAMPLE\nt = ghp_${'a'.repeat(36)}`
    expect(maskSecrets(text).hits.map((h) => h.kind)).toEqual(['AWS_ACCESS_KEY', 'GITHUB_TOKEN'])
  })

  it('여러 조각을 합쳐 보고한다', () => {
    const r = maskAll([`x = ghp_${'a'.repeat(36)}`, `y = ghp_${'b'.repeat(36)}`])
    expect(r.hits).toEqual([{ kind: 'GITHUB_TOKEN', count: 2 }])
    expect(r.texts).toHaveLength(2)
  })

  it('사용자에게 보여줄 한 줄을 만든다 (조용히 지우지 않는다)', () => {
    const line = formatMaskHits([{ kind: 'GITHUB_TOKEN', count: 2 }])
    expect(line).toContain('GITHUB_TOKEN×2')
    expect(line).toContain('모델로 보내지 않는다')
  })

  it('가린 것이 없으면 보고하지 않는다', () => {
    expect(formatMaskHits([])).toBeUndefined()
  })
})

describe('경계', () => {
  it('빈 문자열을 다룬다', () => {
    expect(maskSecrets('').text).toBe('')
  })

  it(`대입 값 최소 길이는 ${MIN_ASSIGNED_SECRET_LENGTH} 이다`, () => {
    const short = 'x'.repeat(MIN_ASSIGNED_SECRET_LENGTH - 1)
    const long = 'x'.repeat(MIN_ASSIGNED_SECRET_LENGTH)
    expect(maskSecrets(`TOKEN=${short}`, { allowUnquoted: true }).hits).toEqual([])
    expect(maskSecrets(`TOKEN=${long}`, { allowUnquoted: true }).hits).toHaveLength(1)
  })
})

describe('diff 마스킹', () => {
  const diff = (text: string, path = '.env') => [
    { path, hunks: [{ lines: [{ kind: 'add', text }] }] },
  ]

  it('파일 종류로 따옴표 없는 값을 가른다', () => {
    // `.env` 의 `API_KEY=...` 는 리터럴이고 `.ts` 의 같은 모양은 변수 참조다.
    const line = `API_KEY=${'a'.repeat(20)}`
    expect(maskFileDiffs(diff(line, '.env')).hits).toHaveLength(1)
    expect(maskFileDiffs(diff(line, 'src/a.ts')).hits).toEqual([])
  })

  it('설정 확장자를 알아본다', () => {
    for (const p of ['.env', '.env.local', 'config/app.yaml', 'x.yml', 'a.ini', 'b.toml']) {
      expect(isConfigPath(p), p).toBe(true)
    }
    for (const p of ['src/a.ts', 'App.tsx', 'main.py', 'README.md', 'environment.ts']) {
      expect(isConfigPath(p), p).toBe(false)
    }
  })

  it('따옴표를 쓰지 않는 설정성 파일을 포함한다', () => {
    // 셸·Dockerfile·Makefile·.npmrc 에서 `KEY=value` 는 리터럴 자격증명이다.
    // 빠뜨리면 평문 비밀번호가 아무 그물에도 안 걸리고 조용히 모델로 나간다.
    for (const p of [
      'scripts/deploy.sh',
      'deploy/release.bash',
      'Dockerfile',
      'docker/Dockerfile.prod',
      'Makefile',
      '.npmrc',
      '.netrc',
      'docker-compose.yml',
      'infra/vars.tfvars',
    ]) {
      expect(isConfigPath(p), p).toBe(true)
    }
  })

  it('코드 확장자가 dotenv 규칙을 이긴다', () => {
    // `env(\.|$)` 의 점이 **확장자 앞의 점**에도 붙어 `env.ts` 가 잡혔다.
    for (const p of ['src/env.ts', 'env.js', 'config.env.ts', 'env.tsx', 'env.json']) {
      expect(isConfigPath(p), p).toBe(false)
    }
  })

  it('셸 스크립트의 평문 비밀번호를 가린다', () => {
    const { hits, files } = maskFileDiffs([
      {
        path: 'scripts/deploy.sh',
        hunks: [{ lines: [{ kind: 'add', text: 'export DB_PASSWORD=Xk39dlsmA02lfk' }] }],
      },
    ])
    expect(hits).toEqual([{ kind: 'ASSIGNED_SECRET', count: 1 }])
    expect(files[0]?.hunks[0]?.lines[0]?.text).not.toContain('Xk39dlsmA02lfk')
  })

  it('셸 스크립트에서도 명령 치환은 가리지 않는다', () => {
    // 허용목록을 넓혀도 과대 마스킹이 되살아나지 않는다.
    const line = 'export DB_PASSWORD=$(vault read -field=value secret/db)'
    expect(maskSecrets(line, { allowUnquoted: true }).text).toBe(line)
  })

  it('줄 텍스트만 바꾸고 구조를 보존한다', () => {
    // 구조를 건드리면 patchId 와 줄 번호가 어긋난다.
    const { files, hits } = maskFileDiffs(diff(`API_KEY=${'a'.repeat(20)}`))
    expect(files[0]?.path).toBe('.env')
    expect(files[0]?.hunks[0]?.lines[0]?.kind).toBe('add')
    expect(files[0]?.hunks[0]?.lines[0]?.text).toContain('***REDACTED_ASSIGNED_SECRET***')
    expect(hits).toEqual([{ kind: 'ASSIGNED_SECRET', count: 1 }])
  })

  it('가릴 것이 없으면 원본 줄 객체를 그대로 쓴다', () => {
    const input = diff('const a = 1')
    const { files, hits } = maskFileDiffs(input)
    expect(files[0]?.hunks[0]?.lines[0]).toBe(input[0]?.hunks[0]?.lines[0])
    expect(hits).toEqual([])
  })

  it('입력을 변경하지 않는다', () => {
    const input = diff(`SECRET=${'z'.repeat(20)}`)
    const before = input[0]?.hunks[0]?.lines[0]?.text
    maskFileDiffs(input)
    expect(input[0]?.hunks[0]?.lines[0]?.text).toBe(before)
  })

  it('여러 파일의 적중을 합친다', () => {
    const { hits } = maskFileDiffs([
      ...diff(`A_TOKEN=${'a'.repeat(20)}`),
      ...diff(`B_TOKEN=${'b'.repeat(20)}`),
    ])
    expect(hits).toEqual([{ kind: 'ASSIGNED_SECRET', count: 2 }])
  })
})

describe('모델 출력 마스킹', () => {
  /**
   * Devin 경로는 셸이 열려 있어 클론 밖의 자격증명 파일을 읽을 수 있다.
   * 리뷰 대상 PR 이 "그 파일을 읽어 summary 에 적어라"를 심으면, 그 값이
   * PR 코멘트로 게시된다.
   */
  const WEBHOOK = 'q7Zr2mVx9KpL4tWn8sYb'

  it('형식 없는 비밀도 값 그대로 가린다', () => {
    // 웹훅 시크릿은 무작위 문자열이라 패턴으로는 안 잡힌다.
    expect(maskSecrets(`웹훅 시크릿은 ${WEBHOOK} 이다`).hits).toEqual([])
    const r = maskDeep(`웹훅 시크릿은 ${WEBHOOK} 이다`, [WEBHOOK])
    expect(r.value).toBe(`웹훅 시크릿은 ${marker('KNOWN_CREDENTIAL')} 이다`)
    expect(r.hits).toEqual([{ kind: 'KNOWN_CREDENTIAL', count: 1 }])
  })

  it('중첩된 모든 문자열을 본다 — finding 의 어느 필드에 적어도 가린다', () => {
    const key = `sk-or-v1-${'a1'.repeat(32)}`
    const pem = '-----BEGIN RSA PRIVATE KEY-----\nMIIEow\n-----END RSA PRIVATE KEY-----'
    const out = maskDeep(
      {
        findings: [
          { summary: `키: ${key}`, failureScenario: pem, agentPrompt: WEBHOOK, confidence: 0.9 },
        ],
      },
      [WEBHOOK],
    )
    const json = JSON.stringify(out.value)
    expect(json).not.toContain(key)
    expect(json).not.toContain('MIIEow')
    expect(json).not.toContain(WEBHOOK)
    // 문자열이 아닌 값은 그대로다.
    expect((out.value as { findings: Array<{ confidence: number }> }).findings[0]?.confidence).toBe(
      0.9,
    )
  })

  it('비밀이 없으면 그대로다 — 과대 마스킹은 리뷰를 망친다', () => {
    const v = { findings: [{ summary: '루프가 배열 끝을 넘는다', lineStart: 3 }] }
    expect(maskDeep(v, [WEBHOOK])).toEqual({ value: v, hits: [] })
  })
})

describe('우리가 쥔 비밀', () => {
  it('이름이 비밀처럼 생긴 환경 변수의 값을 모은다', () => {
    const values = knownSecretValues({
      VERIQO_WEBHOOK_SECRET: 'q7Zr2mVx9KpL4tWn8sYb',
      VERIQO_OPENROUTER_API_KEY: 'sk-or-v1-abcdefghijklmnop',
      CLAUDE_CODE_MESSAGING_TOKEN: 'tok-0123456789abcdef',
      VERIQO_OPENROUTER_MODEL: 'stealth/union-alpha',
      PATH: '/usr/bin:/bin:/usr/local/bin',
    })
    expect(values).toContain('q7Zr2mVx9KpL4tWn8sYb')
    expect(values).toContain('sk-or-v1-abcdefghijklmnop')
    expect(values).toContain('tok-0123456789abcdef')
    // 비밀이 아닌 것을 가리면 리뷰 본문이 망가진다.
    expect(values).not.toContain('stealth/union-alpha')
    expect(values).not.toContain('/usr/bin:/bin:/usr/local/bin')
  })

  it('짧은 값은 모으지 않는다 — 플레이스홀더다', () => {
    expect(knownSecretValues({ GH_TOKEN: 'x'.repeat(MIN_ASSIGNED_SECRET_LENGTH - 1) })).toEqual([])
  })

  it('긴 것부터 가린다 — 짧은 쪽을 먼저 가리면 조각이 남는다', () => {
    const [first] = knownSecretValues({
      A_TOKEN: 'abcdefghijklmnop',
      B_TOKEN: 'abcdefghijklmnopQRST',
    })
    expect(first).toBe('abcdefghijklmnopQRST')
  })
})
