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
  | 'URI_PASSWORD'
  | 'ASSIGNED_SECRET'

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

const ASSIGNED = new RegExp(
  // `KEY = "value"` · `KEY: value` · `KEY=value`
  `((?:^|[\\s,{(])["']?[\\w.-]*${SECRET_KEY_WORDS}[\\w.-]*["']?\\s*[:=]\\s*)(["'\`]?)([^\\s"'\`,;)}]{${MIN_ASSIGNED_SECRET_LENGTH},})(\\2)`,
  'gi',
)

/** URI 에 박힌 비밀번호. 사용자명은 남긴다 — 그것도 정보지만 자격증명은 아니다 */
const URI_PASSWORD = /(\b[a-zA-Z][\w+.-]*:\/\/[^\s:/@]+:)([^\s@/]+)(@)/g

/** 이미 마스킹된 표식. 두 번 가리지 않는다 */
const ALREADY = /\*\*\*REDACTED_[A-Z_]+\*\*\*/

export function maskSecrets(text: string): MaskResult {
  const counts = new Map<MaskKind, number>()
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

  out = out.replace(ASSIGNED, (m, head: string, quote: string, value: string) => {
    if (ALREADY.test(value)) return m
    bump('ASSIGNED_SECRET')
    return `${head}${quote}${marker('ASSIGNED_SECRET')}${quote}`
  })

  // 보고 순서를 고정한다 — 프롬프트에 들어갈 수 있으므로 결정론적이어야 한다.
  const hits = [...counts.entries()]
    .map(([kind, count]) => ({ kind, count }))
    .sort((a, b) => (a.kind < b.kind ? -1 : 1))
  return { text: out, hits }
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
export function maskFileDiffs<T extends { hunks: Array<{ lines: Array<{ text: string }> }> }>(
  files: readonly T[],
): { files: T[]; hits: MaskHit[] } {
  const total = new Map<MaskKind, number>()
  const out = files.map((f) => ({
    ...f,
    hunks: f.hunks.map((h) => ({
      ...h,
      lines: h.lines.map((l) => {
        const r = maskSecrets(l.text)
        for (const hit of r.hits) total.set(hit.kind, (total.get(hit.kind) ?? 0) + hit.count)
        return r.text === l.text ? l : { ...l, text: r.text }
      }),
    })),
  })) as T[]
  const hits = [...total.entries()]
    .map(([kind, count]) => ({ kind, count }))
    .sort((a, b) => (a.kind < b.kind ? -1 : 1))
  return { files: out, hits }
}
