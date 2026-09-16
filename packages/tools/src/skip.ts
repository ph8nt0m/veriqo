import type { CiToolMatch } from './ci.js'
import { type Profile, type ToolSpec, targetsFor } from './registry.js'

/**
 * 툴을 돌릴지 말지 (research/04 §tools①·②·③).
 *
 * 스킵 사유를 **전부 기록**한다. "왜 이 툴이 안 돌았나"는 사용자가 가장 자주
 * 묻는 질문이고, 조용히 스킵하면 리뷰가 비어 있는 이유를 알 수 없다.
 */

export type SkipReason =
  | { kind: 'disabled'; detail: string }
  /** 이 툴이 이해하는 확장자의 변경 파일이 없다 */
  | { kind: 'no-matching-files' }
  /** 필요한 프로젝트 구조가 없다 (go.mod 등) */
  | { kind: 'missing-project-file'; expected: readonly string[] }
  /** CI 에서 이미 돌고 있다 */
  | { kind: 'already-in-ci'; path: string; evidence: string }
  /** 설정이 실행 가능 코드를 로드한다 (ADR-0010) */
  | { kind: 'unsafe-config'; path: string; detail: string }
  /** 설정을 읽을 수 없었다 — fail-closed */
  | { kind: 'config-unreadable'; path: string; detail: string }
  /** profile 이 이 툴을 끈다 */
  | { kind: 'profile'; profile: Profile }
  /** 러너가 설치되어 있지 않다 */
  | { kind: 'runner-missing' }

export type ToolPlan =
  | {
      run: true
      tool: ToolSpec
      /** 이 툴에 넘길 변경 파일 */
      targets: string[]
      /** 프로젝트 설정 파일 경로. 없으면 profile 기반으로 돈다 */
      configPath?: string
      /** 설정이 없을 때 쓸 인자 */
      args: readonly string[]
      /**
       * 이 실행의 프로파일.
       *
       * 인자로 표현되지 않는 룰 필터가 **실행 뒤에** 적용된다
       * (`profile.ts`). 계획에 실어 두지 않으면 실행 단계가 프로파일을
       * 알 수 없어서, 조사표의 절반(출력 필터)이 구현되지 않는다.
       */
      profile: Profile
    }
  | { run: false; tool: ToolSpec; reason: SkipReason }

export type PlanInput = {
  /** 변경 파일 경로 (리포 루트 기준) */
  changedPaths: readonly string[]
  /** 리포에 존재하는 파일 경로 집합. 설정·프로젝트 파일 존재 확인에 쓴다 */
  repoFiles: ReadonlySet<string>
  /** 설정 파일 내용을 읽는다. 읽지 못하면 undefined */
  readConfig: (path: string) => string | undefined
  /** CI 에서 감지된 툴 */
  ciTools?: readonly CiToolMatch[]
  profile: Profile
  /** 설정에서 명시적으로 끈 툴 id → 사유 */
  disabled?: ReadonlyMap<string, string>
  /** 설치된 러너 id. 주지 않으면 설치 여부를 따지지 않는다 */
  availableRunners?: ReadonlySet<string>
}

/** 툴 하나를 돌릴지 판정한다 */
export function planTool(tool: ToolSpec, input: PlanInput): ToolPlan {
  const skip = (reason: SkipReason): ToolPlan => ({ run: false, tool, reason })

  const disabledDetail = input.disabled?.get(tool.id)
  if (disabledDetail !== undefined) return skip({ kind: 'disabled', detail: disabledDetail })

  if (tool.skipInChill === true && input.profile === 'chill') {
    return skip({ kind: 'profile', profile: 'chill' })
  }

  // 확장자 검사를 먼저 한다 — 가장 싸고 가장 많이 걸러낸다.
  const targets = targetsFor(input.changedPaths, tool)
  if (targets.length === 0) return skip({ kind: 'no-matching-files' })

  if (tool.requiredProjectFiles !== undefined) {
    const found = tool.requiredProjectFiles.some((f) => input.repoFiles.has(f))
    if (!found) {
      return skip({ kind: 'missing-project-file', expected: tool.requiredProjectFiles })
    }
  }

  const ci = input.ciTools?.find((c) => c.toolId === tool.id)
  if (ci !== undefined) {
    return skip({ kind: 'already-in-ci', path: ci.path, evidence: ci.evidence })
  }

  if (input.availableRunners !== undefined && !input.availableRunners.has(tool.id)) {
    return skip({ kind: 'runner-missing' })
  }

  // 설정이 있으면 **그대로** 쓴다. 단 안전성 검사를 통과해야 한다.
  const configPath = tool.configFiles.find((f) => input.repoFiles.has(f))
  if (configPath !== undefined && tool.checkConfig !== undefined) {
    const source = input.readConfig(configPath)
    if (source === undefined) {
      // fail-closed: 검사할 수 없으면 안전하다고 보지 않는다.
      return skip({
        kind: 'config-unreadable',
        path: configPath,
        detail: '설정을 읽지 못해 안전성을 확인할 수 없다',
      })
    }
    const verdict = tool.checkConfig(source)
    if (!verdict.safe) {
      return skip({ kind: 'unsafe-config', path: configPath, detail: verdict.reason })
    }
  }

  return {
    run: true,
    tool,
    targets,
    ...(configPath !== undefined ? { configPath } : {}),
    // 설정이 있으면 그대로 쓰므로 profile 인자를 얹지 않는다.
    args: configPath !== undefined ? [] : (tool.profileArgs?.[input.profile] ?? []),
    profile: input.profile,
  }
}

export function planTools(tools: readonly ToolSpec[], input: PlanInput): ToolPlan[] {
  return tools.map((t) => planTool(t, input))
}

/** 스킵 사유를 사람이 읽는 한 줄로 */
export function formatSkip(plan: Extract<ToolPlan, { run: false }>): string {
  const r = plan.reason
  const name = plan.tool.displayName
  switch (r.kind) {
    case 'disabled':
      return `${name}: 설정에서 비활성 (${r.detail})`
    case 'no-matching-files':
      return `${name}: 이 툴이 보는 확장자의 변경 파일이 없다`
    case 'missing-project-file':
      return `${name}: ${r.expected.join(' 또는 ')} 가 없다`
    case 'already-in-ci':
      return `${name}: CI 에서 이미 돈다 (${r.path}: ${r.evidence})`
    case 'unsafe-config':
      return `${name}: ${r.detail} [${r.path}]`
    case 'config-unreadable':
      return `${name}: ${r.detail} [${r.path}]`
    case 'profile':
      return `${name}: ${r.profile} 프로파일에서는 돌리지 않는다`
    case 'runner-missing':
      return `${name}: 러너가 설치되어 있지 않다`
    default:
      return `${name}: 건너뛴다`
  }
}
