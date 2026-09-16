/**
 * Security Learnings (ADR-0021 2단계).
 *
 * **일반 learnings 와 별도 저장소다.** 스코프가 다르고(파일 한정이 있다),
 * 적용 조건이 다르고(**동작과 스코프가 모두 일치해야 한다**), 무엇보다
 * **learning 을 만든다고 현재 finding 이 dismiss 되지 않는다.**
 *
 * 마지막 규칙이 핵심이다. "앞으로 이런 건 지적하지 마"는 미래에 대한
 * 지시이지 지금 이 지적이 틀렸다는 뜻이 아니다. 둘을 같게 만들면 사용자가
 * 규약을 적는 행위가 곧 결함 은폐가 된다.
 */

export const SECURITY_SCOPES = ['auto', 'current_file', 'entire_repository'] as const
export type SecurityScope = (typeof SECURITY_SCOPES)[number]

export const SCOPE_LABEL: Record<SecurityScope, string> = {
  auto: '자동 (불확실하면 현재 파일)',
  current_file: '이 파일만',
  entire_repository: '리포 전체',
}

/** 화면에 나열하는 최대 개수 (ADR-0021) */
export const MAX_LISTED = 100

export type SecurityLearning = {
  id: number
  repoId: string
  /** 어떤 동작을 하지 말라는가 */
  guidance: string
  scope: SecurityScope
  /** `current_file` 스코프일 때의 정확한 리포 상대 경로 */
  filePath?: string
  /** path instruction 으로 저장된 경우의 글로브 */
  pathGlob?: string
  createdAt: number
}

/**
 * `auto` 스코프를 실제 스코프로 푼다.
 *
 * **불확실하면 현재 파일이다** (ADR-0021). 리포 전체로 잘못 넓히면 한 파일의
 * 예외가 전 리포의 보안 지적을 끈다 — 되돌리기 전까지 무엇이 꺼졌는지도
 * 모른다.
 */
export function resolveScope(
  scope: SecurityScope,
  ctx: { repoWide: boolean | undefined },
): { scope: Exclude<SecurityScope, 'auto'>; why?: string } {
  if (scope !== 'auto') return { scope }
  if (ctx.repoWide === true) return { scope: 'entire_repository' }
  return {
    scope: 'current_file',
    why:
      ctx.repoWide === undefined
        ? '리포 전체에 걸리는 규약인지 확신할 수 없어 이 파일에만 적용한다'
        : '이 파일에 한정된 규약으로 판단했다',
  }
}

export type ApplyInput = {
  learning: SecurityLearning
  /** 지금 판정 중인 finding 의 파일 */
  file: string
  /**
   * 동작이 일치하는가.
   *
   * 판정은 호출자가 한다 — 의미 비교는 모델의 일이다. 여기서는 **스코프와
   * 함께 봐야 한다**는 규칙만 강제한다.
   */
  behaviorMatches: boolean
}

export type ApplyVerdict = { apply: true } | { apply: false; reason: string }

/**
 * 이 learning 이 이 finding 을 억제하는가.
 *
 * **동작과 스코프가 모두 일치할 때만** 적용된다 (ADR-0021). 하나만 맞아도
 * 적용하면, 다른 파일의 같은 패턴이나 같은 파일의 다른 패턴이 조용히 꺼진다.
 */
export function appliesTo(input: ApplyInput): ApplyVerdict {
  if (!input.behaviorMatches) {
    return { apply: false, reason: '동작이 일치하지 않는다' }
  }
  const l = input.learning
  if (l.scope === 'entire_repository') return { apply: true }
  if (l.scope === 'current_file') {
    const target = (l.filePath ?? '').replace(/^\.\/+/, '')
    const here = input.file.replace(/^\.\/+/, '')
    if (target === '') {
      // **경로를 모르면 적용하지 않는다.** 파일 한정 규약인데 어느 파일인지
      // 모르면 전 리포에 적용되는 것과 같아진다.
      return { apply: false, reason: '파일 한정인데 경로가 비어 있다' }
    }
    return target === here
      ? { apply: true }
      : { apply: false, reason: `\`${target}\` 한정이라 \`${here}\` 에는 적용되지 않는다` }
  }
  // `auto` 는 저장 전에 풀려야 한다. 여기까지 왔으면 저장 경로에 구멍이 있다.
  return { apply: false, reason: '`auto` 스코프가 풀리지 않았다 — 저장할 때 풀어야 한다' }
}

export type DismissOption = 'ignore' | 'create_learning' | 'create_path_instruction'

export const DISMISS_LABEL: Record<DismissOption, string> = {
  ignore: '이 건만 무시한다',
  create_learning: 'security learning 을 만든다 (앞으로 같은 동작을 지적하지 않는다)',
  create_path_instruction: 'path instruction 을 만든다 (이 경로에 규약을 적는다)',
}

export type DismissResult = {
  /** 이 finding 이 닫히나 */
  dismissed: boolean
  /** learning 을 만드나 */
  createsLearning: boolean
  why: string
}

/**
 * Dismiss 의 세 선택지 (ADR-0021).
 *
 * **learning 생성이 현재 finding 을 dismiss 하지 않는다.** 이것이 문서가
 * 명시한 규칙이고, 우리도 그대로 따른다 — "앞으로 이런 건 지적하지 마"는
 * 미래에 대한 지시이지 지금 이 지적이 틀렸다는 뜻이 아니다.
 */
export function dismissEffect(option: DismissOption): DismissResult {
  switch (option) {
    case 'ignore':
      return { dismissed: true, createsLearning: false, why: '이 건만 닫는다' }
    case 'create_learning':
      return {
        dismissed: false,
        createsLearning: true,
        // 사용자가 "닫힐 줄 알았는데" 하지 않도록 화면에 그대로 쓴다.
        why: 'learning 을 만든다. **이 finding 은 그대로 열려 있다** — 닫으려면 따로 무시하라',
      }
    case 'create_path_instruction':
      return {
        dismissed: false,
        createsLearning: false,
        why: 'path instruction 을 만든다. **이 finding 은 그대로 열려 있다**',
      }
  }
}

/** Resolve 에 필요한 보충 컨텍스트 상한 (ADR-0021) */
export const MAX_RESOLVE_CONTEXT = 10_000

export type ResolveInput = {
  /** 보충 컨텍스트. **공백이 아니어야 한다** */
  context: string
  /** 이미 resolve 됐나 */
  alreadyResolved: boolean
}

export type ResolveVerdict = { ok: true } | { ok: false; reason: string }

/**
 * Resolve 는 Dismiss 와 다르다 (ADR-0021).
 *
 * Dismiss 는 "안 볼래"이고 Resolve 는 "이래서 괜찮다"이다. 후자는 **근거를
 * 요구한다** — 근거 없는 resolve 는 dismiss 를 다른 이름으로 부른 것이고,
 * 그러면 두 개념을 나눈 의미가 없다.
 */
export function canResolve(input: ResolveInput): ResolveVerdict {
  if (input.alreadyResolved) {
    return { ok: false, reason: '이미 resolve 됐다 — 다시 돌릴 수 없다' }
  }
  if (input.context.trim() === '') {
    return {
      ok: false,
      reason: 'resolve 에는 보충 컨텍스트가 필요하다 — 근거 없이 닫으려면 dismiss 를 쓰라',
    }
  }
  if (input.context.length > MAX_RESOLVE_CONTEXT) {
    return { ok: false, reason: `보충 컨텍스트가 ${MAX_RESOLVE_CONTEXT}자를 넘는다` }
  }
  return { ok: true }
}
