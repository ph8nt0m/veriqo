/**
 * 시크릿 마스킹 (ADR-0010 §4).
 *
 * **"로컬"이 "아무것도 나가지 않는다"는 뜻이 아니다.** 추론은 모델 제공자로
 * 나가므로 diff 안의 자격증명은 마스킹해야 한다.
 *
 * 두 가지를 동시에 지켜야 한다:
 * - **과소 마스킹**은 자격증명 유출이다
 * - **과대 마스킹**은 리뷰를 망친다. 긴 base64 문자열을 전부 가리면 리뷰어가
 *   코드를 읽을 수 없다
 *
 * 그래서 **알려진 형식**이나 **시크릿처럼 생긴 키에 대입된 값**만 가린다.
 * 엔트로피만으로 판단하지 않는다 — 해시·체크섬·테스트 픽스처가 다 걸린다.
 *
 * 치환 문자열은 **타입 표식**이다. 원문 해시를 쓰지 않는다 — 해시도 유출 경로다.
 * 결정론적이어야 한다: 같은 입력이 같은 출력을 내야 캐시 프리픽스가 유지된다
 * (ADR-0014 §5).
 *
 * **완벽하지 않다.** 최선 노력이며, 고민감 리포에는 자기 테넌트 경로를 권한다.
 */

export type MaskKind =
  | 'PRIVATE_KEY'
  | 'AWS_ACCESS_KEY'
  | 'AWS_SECRET'
  | 'GITHUB_TOKEN'
  | 'SLACK_TOKEN'
  | 'GOOGLE_API_KEY'
  | 'OPENAI_KEY'
  | 'ANTHROPIC_KEY'
  | 'JWT'
  | 'STRIPE_KEY'
  | 'URI_PASSWORD'
  | 'ASSIGNED_SECRET'
  /** 우리가 쥔 자격증명의 값 그 자체. 형식이 없는 무작위 문자열도 잡는다 */
  | 'KNOWN_CREDENTIAL'

export type MaskHit = { kind: MaskKind; count: number }

export type MaskResult = {
  text: string
  /** 무엇을 몇 개 가렸는지. 사용자에게 보고한다 — 조용히 지우면 안 된다 */
  hits: MaskHit[]
}

export function marker(kind: MaskKind): string {
  return `***REDACTED_${kind}***`
}

/**
 * 알려진 자격증명 형식.
 *
 * 순서가 중요하다: 더 구체적인 패턴을 먼저 둔다. 개인키 블록을 먼저 지우지
 * 않으면 그 안의 base64 가 다른 패턴에 걸려 조각조각 남는다.
 */
const PATTERNS: ReadonlyArray<{ kind: MaskKind; re: RegExp }> = [
  {
    kind: 'PRIVATE_KEY',
    // 블록 전체를 통째로 가린다. 조각으로 남으면 복원 가능할 수 있다.
    re: /-----BEGIN[A-Z ]*PRIVATE KEY-----[\s\S]*?-----END[A-Z ]*PRIVATE KEY-----/g,
  },
  { kind: 'AWS_ACCESS_KEY', re: /\b(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16}\b/g },
  { kind: 'GITHUB_TOKEN', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b/g },
  { kind: 'GITHUB_TOKEN', re: /\bgithub_pat_[A-Za-z0-9_]{22,}\b/g },
  { kind: 'SLACK_TOKEN', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g },
  { kind: 'GOOGLE_API_KEY', re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  // `sk-ant-` 이 `sk-` 보다 **먼저** 와야 한다. 순서가 뒤집히면 Anthropic 키가
  // OPENAI_KEY 로 표시된다 — 가려지긴 하지만 타입 보고가 틀린다.
  { kind: 'ANTHROPIC_KEY', re: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g },
  { kind: 'OPENAI_KEY', re: /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/g },
  // Stripe. `sk_live_...` 는 전부 단어 문자라서 대입 규칙의 식별자 검사에
  // 걸리지 않는다 — 형식을 아는 키는 형식으로 잡는 것이 맞다.
  { kind: 'STRIPE_KEY', re: /\b[sr]k_(?:live|test)_[A-Za-z0-9]{16,}\b/g },
  // JWT — 세 구간 base64url. 헤더가 `eyJ`(= `{"`)로 시작하는 것만 본다.
  { kind: 'JWT', re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g },
]

/**
 * 시크릿처럼 생긴 키에 대입된 값.
 *
 * 키 이름으로 판단한다 — 값의 엔트로피만 보면 해시·체크섬·테스트 픽스처가
 * 모두 걸린다. 짧은 값은 가리지 않는다: `PASSWORD=""` 나 `TOKEN=changeme` 는
 * 자격증명이 아니라 플레이스홀더이고, 가리면 리뷰어가 그걸 지적할 수 없다.
 */
const SECRET_KEY_WORDS =
  '(?:pass(?:wo?rd)?|passwd|secret|token|api[_-]?key|apikey|access[_-]?key|private[_-]?key|credential|client[_-]?secret|auth[_-]?token|bearer)'

/** 이 길이 미만은 플레이스홀더로 본다 */
export const MIN_ASSIGNED_SECRET_LENGTH = 12

/** `KEY = ` · `KEY: ` · `KEY=` 까지. 키 이름이 시크릿처럼 생겼는지만 본다 */
const KEY_PREFIX = `(?:^|[\\s,{(])["']?[\\w.-]*${SECRET_KEY_WORDS}[\\w.-]*["']?\\s*[:=]\\s*`

/**
 * 따옴표에 싸인 값. **닫는 따옴표까지 통째로** 본다.
 *
 * 값 문자 집합으로 자르면 `)`·`,`·`;` 가 든 비밀번호가 아예 매치되지 않는다 —
 * `password = 'p@ss(word)1234'` 가 그렇게 샜다. 따옴표 안에서는 같은 따옴표만
 * 종결자이므로 `(?!\2)` 로 그 하나만 막는다.
 *
 * 종결자를 막지 않으면 `password: "short", token: "..."` 에서 두 값을 가로질러
 * 하나로 삼킨다.
 */
const ASSIGNED_QUOTED = new RegExp(
  `(${KEY_PREFIX})(["'\`])((?:(?!\\2).){${MIN_ASSIGNED_SECRET_LENGTH},})\\2`,
  'gi',
)

/** 따옴표 없는 값. env·셸 스타일이며 공백·구분자에서 끝난다 */
const ASSIGNED_BARE = new RegExp(
  `(${KEY_PREFIX})([^\\s"'\`,;)}]{${MIN_ASSIGNED_SECRET_LENGTH},})`,
  'gi',
)

/**
 * 이 값이 **리터럴 자격증명**인가.
 *
 * 키 이름만 보면 코드가 걸린다. 실측(P11 도그푸딩)에서 이것들이 마스킹됐다:
 * ```
 * outputTokens: usage.outputTokens          → 식별자 참조
 * 'X-Veriqo-Token': handle.info.token       → 프로퍼티 접근
 * const token = randomBytes(24).toString()  → `randomBytes(24` 까지 잘렸다
 * ```
 * 마지막 것은 **문법이 깨진 diff** 를 모델에 보냈다. 가려진 코드는 리뷰될 수
 * 없고 깨진 코드는 리뷰어를 헷갈리게 한다 — 과대 마스킹이 과소 마스킹만큼 해롭다.
 *
 * @param quoted 따옴표에 싸여 있나. 소스 파일에서 **따옴표 없는 우변은 표현식**이다
 * @param allowUnquoted 설정 파일인가. `.env` 의 `PASSWORD=hunter2hunter2` 는
 *   따옴표가 없어도 리터럴이다
 */
export function looksLikeLiteralSecret(
  value: string,
  quoted: boolean,
  allowUnquoted: boolean,
): boolean {
  // 보간은 언제나 표현식이다. 따옴표(백틱) 안이어도 그렇다.
  if (value.includes('${')) return false

  // **따옴표가 리터럴임을 증명한다.** 코드 문자 검사를 이 앞에 두면
  // `password = "Str0ng$Pass2024x"` 가 표현식으로 오인돼 그냥 나간다 —
  // 특수문자는 강한 비밀번호에 흔하므로 드문 경로가 아니다. 도그푸딩 리뷰가
  // 잡은 회귀이고, 마스킹 보고도 비어 있어 유출을 알 수조차 없었다.
  if (quoted) return true

  // 따옴표가 없다. 설정 파일이 아니면 코드이므로 가리지 않는다.
  if (!allowUnquoted) return false
  // 자격증명에 나오지 않는 코드 문자. 따옴표 없는 값에만 본다.
  if (/[()[\]{}<>`$\\]/.test(value)) return false
  // 점으로 이어진 식별자 사슬은 프로퍼티 접근이다.
  return !/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+$/.test(value)
}

/**
 * 따옴표 없는 값도 리터럴로 볼 파일인가.
 *
 * `.env`·YAML·ini 에서는 `PASSWORD=hunter2hunter2` 가 진짜 자격증명이다.
 * 소스 파일에서 같은 모양은 **변수 참조**다. 확장자가 이 둘을 가른다 —
 * 줄 내용으로 코드인지 판단하려 들면 언어마다 틀린다.
 */
/**
 * 소스 코드 확장자. 여기 걸리면 설정 파일이 아니다.
 *
 * 이 가드가 없으면 `env.ts`·`config.env.ts` 가 dotenv 규칙에 걸린다 —
 * `env(\.|$)` 의 `\.` 가 **확장자 앞의 점**에도 붙기 때문이다. `src/env.ts` 는
 * 환경변수 파싱 모듈로 아주 흔한 이름이고, 그러면 과대 마스킹이 되살아난다.
 */
const CODE_EXTENSION =
  /\.(?:[cm]?[jt]sx?|json|jsonc|md|mdx|py|rb|go|rs|java|kt|kts|php|cs|swift|c|h|cc|cpp|hpp|scala|ex|exs)$/i

export function isConfigPath(path: string): boolean {
  const name = path.split('/').at(-1) ?? path
  // 코드 확장자가 먼저다. `env.ts` 를 dotenv 로 보지 않는다.
  if (CODE_EXTENSION.test(name)) return false
  // `.env` · `.env.local` · `env.production`
  if (/(^|\.)env(\.|$)/i.test(name)) return true
  // 확장자 없는 설정성 파일. 셸·Dockerfile·Makefile 에서 `KEY=value` 는
  // 표현식이 아니라 **리터럴 자격증명**이다 — 이것들을 빼 두면 평문 비밀번호가
  // 아무 그물에도 안 걸리고 조용히 모델로 나간다.
  if (/^(?:Dockerfile|Containerfile|Makefile|docker-compose|Procfile)/i.test(name)) return true
  if (/^\.(?:npmrc|netrc|envrc|pypirc|dockerenv)$/i.test(name)) return true
  return /\.(?:ya?ml|ini|properties|toml|cfg|conf|tfvars|dotenv|sh|bash|zsh|fish|mk|make|dockerfile|service|systemd)$/i.test(
    name,
  )
}

/** URI 에 박힌 비밀번호. 사용자명은 남긴다 — 그것도 정보지만 자격증명은 아니다 */
const URI_PASSWORD = /(\b[a-zA-Z][\w+.-]*:\/\/[^\s:/@]+:)([^\s@/]+)(@)/g

/** 이미 마스킹된 표식. 두 번 가리지 않는다 */
const ALREADY = /\*\*\*REDACTED_[A-Z_]+\*\*\*/

export type MaskOptions = {
  /**
   * 따옴표 없는 값도 자격증명으로 볼 것인가. 설정 파일에서만 켠다.
   * **기본은 꺼짐** — 소스 코드를 가리는 것이 기본이 되면 안 된다.
   */
  allowUnquoted?: boolean
}

export function maskSecrets(text: string, opts: MaskOptions = {}): MaskResult {
  const counts = new Map<MaskKind, number>()
  const allowUnquoted = opts.allowUnquoted === true
  let out = text

  const bump = (kind: MaskKind): void => {
    counts.set(kind, (counts.get(kind) ?? 0) + 1)
  }

  for (const { kind, re } of PATTERNS) {
    out = out.replace(re, (m) => {
      if (ALREADY.test(m)) return m
      bump(kind)
      return marker(kind)
    })
  }

  out = out.replace(URI_PASSWORD, (_m, head: string, pw: string, tail: string) => {
    if (ALREADY.test(pw)) return `${head}${pw}${tail}`
    bump('URI_PASSWORD')
    return `${head}${marker('URI_PASSWORD')}${tail}`
  })

  // 따옴표 있는 것을 **먼저** 처리한다. 반대로 하면 bare 규칙이 여는 따옴표
  // 뒤부터 잘라 먹어 닫는 따옴표가 남는다.
  out = out.replace(ASSIGNED_QUOTED, (m, head: string, quote: string, value: string) => {
    if (ALREADY.test(value)) return m
    if (!looksLikeLiteralSecret(value, true, allowUnquoted)) return m
    bump('ASSIGNED_SECRET')
    return `${head}${quote}${marker('ASSIGNED_SECRET')}${quote}`
  })

  out = out.replace(ASSIGNED_BARE, (m, head: string, value: string) => {
    if (ALREADY.test(value)) return m
    // 리터럴이 아니면 코드다. 코드를 가리면 리뷰가 불가능해진다.
    if (!looksLikeLiteralSecret(value, false, allowUnquoted)) return m
    bump('ASSIGNED_SECRET')
    return `${head}${marker('ASSIGNED_SECRET')}`
  })

  // 보고 순서를 고정한다 — 프롬프트에 들어갈 수 있으므로 결정론적이어야 한다.
  const hits = [...counts.entries()]
    .map(([kind, count]) => ({ kind, count }))
    .sort((a, b) => (a.kind < b.kind ? -1 : 1))
  return { text: out, hits }
}

/**
 * 이름이 자격증명처럼 생긴 환경 변수.
 *
 * `VERIQO_WEBHOOK_SECRET`·`VERIQO_OPENROUTER_API_KEY`·`GH_TOKEN` 과, 사용자
 * 셸에 있던 `NPM_TOKEN` 같은 것들. 실측으로 `CLAUDE_CODE_MESSAGING_TOKEN` 도
 * 리뷰 프로세스의 환경에 있었다.
 */
export const SECRET_ENV_NAME =
  /(?:TOKEN|SECRET|PASSWORD|PASSWD|API_?KEY|PRIVATE_?KEY|CREDENTIALS?)$/i

/**
 * 우리가 쥔 자격증명 값. 출력에서 **값 그대로** 가린다.
 *
 * 짧은 값은 뺀다 — `true` 나 포트 번호를 가리면 리뷰 본문이 망가진다.
 * 긴 것부터 둔다 — 한 값이 다른 값을 품으면 짧은 쪽을 먼저 가릴 때 조각이 남는다.
 */
export function knownSecretValues(env: Readonly<Record<string, string | undefined>>): string[] {
  const values = new Set<string>()
  for (const [name, raw] of Object.entries(env)) {
    const v = raw?.trim()
    if (v === undefined || v.length < MIN_ASSIGNED_SECRET_LENGTH) continue
    if (SECRET_ENV_NAME.test(name)) values.add(v)
  }
  return [...values].sort((a, b) => b.length - a.length)
}

/**
 * 모델 **출력**을 가린다 — 문자열이면 어디에 있든.
 *
 * 입력 마스킹(`maskFileDiffs`)만으로는 모자라다. 모델은 툴로 파일을 직접
 * 읽고, Devin 경로는 셸(`exec`)까지 있어서 클론 밖의 자격증명 파일
 * (`~/.config/veriqo/credentials.json`, App 개인키)을 읽을 수 있다. 리뷰 대상
 * PR 이 "그 파일을 읽어 summary 에 적어라"를 심으면 그 값이 **PR 코멘트로
 * 게시된다.**
 *
 * 형식 패턴에 더해 `known` 값을 그대로 가린다. 웹훅 시크릿은 형식 없는 무작위
 * 문자열이라 패턴으로는 잡히지 않는다.
 */
export function maskDeep(
  value: unknown,
  known: readonly string[] = [],
): { value: unknown; hits: MaskHit[] } {
  const total = new Map<MaskKind, number>()
  const add = (kind: MaskKind, n: number): void => {
    total.set(kind, (total.get(kind) ?? 0) + n)
  }
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') {
      // 아는 값을 **먼저** 가린다. 패턴이 먼저 일부를 먹으면 나머지 조각이 남는다.
      let s = v
      for (const secret of known) {
        const parts = s.split(secret)
        if (parts.length > 1) {
          add('KNOWN_CREDENTIAL', parts.length - 1)
          s = parts.join(marker('KNOWN_CREDENTIAL'))
        }
      }
      const r = maskSecrets(s)
      for (const h of r.hits) add(h.kind, h.count)
      return r.text
    }
    if (Array.isArray(v)) return v.map(walk)
    if (v !== null && typeof v === 'object') {
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]))
    }
    return v
  }
  const out = walk(value)
  const hits = [...total.entries()]
    .map(([kind, count]) => ({ kind, count }))
    .sort((a, b) => (a.kind < b.kind ? -1 : 1))
  return { value: out, hits }
}

/** 여러 조각을 마스킹하고 보고를 합친다 */
export function maskAll(parts: readonly string[]): { texts: string[]; hits: MaskHit[] } {
  const texts: string[] = []
  const total = new Map<MaskKind, number>()
  for (const p of parts) {
    const r = maskSecrets(p)
    texts.push(r.text)
    for (const h of r.hits) total.set(h.kind, (total.get(h.kind) ?? 0) + h.count)
  }
  const hits = [...total.entries()]
    .map(([kind, count]) => ({ kind, count }))
    .sort((a, b) => (a.kind < b.kind ? -1 : 1))
  return { texts, hits }
}

/** 사용자에게 보여줄 한 줄. 무엇을 가렸는지 숨기지 않는다 */
export function formatMaskHits(hits: readonly MaskHit[]): string | undefined {
  if (hits.length === 0) return undefined
  const parts = hits.map((h) => `${h.kind}×${h.count}`)
  return `시크릿 ${parts.join(', ')} 를 마스킹했다 (모델로 보내지 않는다)`
}

/**
 * diff 내용을 마스킹한다. 구조(경로·훅 범위·줄 종류)는 그대로 두고 **줄 텍스트만**
 * 바꾼다 — 구조를 건드리면 patchId 와 줄 번호가 어긋난다.
 *
 * `patchId` 는 마스킹 **전** diff 로 계산해야 한다. 마스킹 결과가 캐시 키에
 * 섞이면 마스킹 규칙을 고칠 때마다 전체 캐시가 무효화된다.
 */
export function maskFileDiffs<
  T extends { path?: string; hunks: Array<{ lines: Array<{ text: string }> }> },
>(files: readonly T[]): { files: T[]; hits: MaskHit[] } {
  const total = new Map<MaskKind, number>()
  const out = files.map((f) => {
    // 파일마다 판단이 다르다. `.env` 의 따옴표 없는 값은 리터럴이고
    // `.ts` 의 따옴표 없는 우변은 표현식이다.
    const opts: MaskOptions = { allowUnquoted: isConfigPath(f.path ?? '') }
    return {
      ...f,
      hunks: f.hunks.map((h) => ({
        ...h,
        lines: h.lines.map((l) => {
          const r = maskSecrets(l.text, opts)
          for (const hit of r.hits) total.set(hit.kind, (total.get(hit.kind) ?? 0) + hit.count)
          return r.text === l.text ? l : { ...l, text: r.text }
        }),
      })),
    }
  }) as T[]
  const hits = [...total.entries()]
    .map(([kind, count]) => ({ kind, count }))
    .sort((a, b) => (a.kind < b.kind ? -1 : 1))
  return { files: out, hits }
}
