import { type ClaudeOptions, type RunHandle, runClaude } from './claude.js'
import { runDevin } from './devin.js'
import { type ProviderChoiceLike, providerFromEnv, runOpenRouter } from './openrouter.js'

/** 프로바이더와 무관하게 약속하는 것 — 이벤트와 취소. 종료 코드는 `claude` 에만 있다 */
export type ModelHandle = Pick<RunHandle, 'events' | 'cancel'>

/**
 * 설정된 프로바이더로 모델을 한 번 부른다 — 부가 기능용.
 *
 * 리뷰 본체(`runReview`)는 요청으로 프로바이더를 받는다. 그런데 pre-merge
 * 체크·Change Stack·학습·용어집·계획 추출은 `runClaude` 를 **직접** 불러서,
 * 리뷰를 SWE-2 로 옮긴 뒤에도 PR 마다 Claude 구독 한도를 썼다. 데몬을 재시작할
 * 때마다 열린 PR 전부의 체크가 다시 돌며 그 한도를 태웠다.
 *
 * `executable` 을 주면 **언제나 `claude`** 다. 그것은 가짜 `claude` 로 쿼터
 * 없이 검증하는 테스트의 통로이고, 환경의 프로바이더 설정이 테스트를 흔들면
 * 안 된다.
 *
 * 코드를 **고치는** 세션(Finishing Touches)은 여기를 거치지 않는다. Devin
 * 경로는 `edit` 가 막혀 있다.
 */
export function runModel(
  prompt: string,
  opts: ClaudeOptions,
  provider: ProviderChoiceLike = providerFromEnv(process.env),
): ModelHandle {
  if (opts.executable !== undefined || provider.kind === 'claude') return runClaude(prompt, opts)
  if (provider.kind === 'devin') {
    return runDevin(prompt, {
      cwd: opts.cwd,
      model: provider.model,
      ...(opts.jsonSchema !== undefined ? { jsonSchema: opts.jsonSchema } : {}),
      // 답 없이 끝나면 그 말을 옮겨 건진다 — 같은 모델이면 옮기기만 시키는 값이다.
      ...(provider.lightModel !== undefined ? { salvageModel: provider.lightModel } : {}),
      ...(provider.timeoutMs !== undefined ? { timeoutMs: provider.timeoutMs } : {}),
    })
  }
  return runOpenRouter(prompt, {
    cwd: opts.cwd,
    apiKey: provider.apiKey,
    model: provider.model,
    jsonSchema: opts.jsonSchema,
    ...(provider.baseUrl !== undefined ? { baseUrl: provider.baseUrl } : {}),
    ...(provider.maxTurns !== undefined ? { maxTurns: provider.maxTurns } : {}),
    title: 'Veriqo',
  })
}

/**
 * 쉬운 일에 쓸 프로바이더 — Devin 이면 `lightModel` 로 바꾼다.
 *
 * pre-merge 체크처럼 코드를 깊이 파고들 필요가 없는 판정에 쓴다. 다른 프로바이더는
 * 그대로다: `claude` 경로의 모델·effort 는 ADR-0014 가 정한다.
 */
export function lightProvider(provider: ProviderChoiceLike): ProviderChoiceLike {
  if (provider.kind !== 'devin' || provider.lightModel === undefined) return provider
  return { ...provider, model: provider.lightModel }
}
