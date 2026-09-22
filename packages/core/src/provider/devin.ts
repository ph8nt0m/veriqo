import { type ChildProcess, spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SECRET_ENV_NAME } from '../prompt/mask.js'
import { Semaphore } from '../review/pool.js'
import { queuePriority } from '../review/priority.js'
import { isShuttingDown, trackChild } from './children.js'
import { sanitizeArg } from './claude.js'
import type { ProviderEvent } from './events.js'
import { enterSessionDir } from './leftovers.js'

/**
 * Devin CLI 프로바이더 (SWE-2 Max 등).
 *
 * `claude` CLI 와 같은 모양이다 — `-p` 로 단일 턴을 돌리고 출력을 받는다.
 * 그래서 프로세스 관리는 비슷하지만 **두 가지가 근본적으로 다르다.**
 *
 * ## 1. 구조화 출력이 강제되지 않는다
 *
 * `--json-schema` 에 해당하는 플래그가 없다. 스키마는 프롬프트에 적고 모델이
 * 따라 주기를 기대하는 수밖에 없다. 실측에서 SWE-2 Max 는 잘 따랐지만
 * **앞에 잡소리를 붙였고**(`diff 를 검토하기 전에…`) severity 값도 스키마의
 * enum 이 아니라 `high/medium/low` 를 썼다.
 *
 * 그래서 파서가 관대해야 한다. 다만 **관대함이 조작이 되면 안 된다** —
 * JSON 을 못 찾으면 지어내지 않고 실패한다.
 *
 * ## 2. 리뷰 대상 리포가 리뷰어를 설정할 수 있다
 *
 * Devin 은 `.devin/config.json`(프로젝트) 과 `~/.config/devin/config.json`
 * (사용자) 을 읽는다. 문서의 우선순위 설명이 자기모순이라 어느 쪽이 이기는지
 * 확정할 수 없었다.
 *
 * **확인할 수 없는 문서 해석에 보안을 걸지 않는다.** 리뷰 전에 클론에서
 * `.devin/` 를 걷어낸다 — 그러면 프로젝트 설정이 아예 존재하지 않으므로
 * 어느 우선순위 규칙이 맞든 사용자 설정의 deny 가 적용된다.
 *
 * 리뷰 대상은 남의 PR 이고 **공격자가 내용을 정한다.** 악의적 PR 이
 * `.devin/config.json` 에 `allow: [edit, exec]` 를 넣어 리뷰어의 잠금을 푸는
 * 것이 정확히 막아야 할 시나리오다.
 */

/**
 * Devin 리뷰 세션의 권한. Devin 의 툴 이름은 소문자다.
 *
 * **`exec` 를 허용한다 — ADR-0001 의 읽기 전용 하드 락을 이 경로에서 완화한
 * 결정이다** (2026-09-18, 사용자 결정).
 *
 * 거부하면 세션이 죽었다. 모델은 `read`·`grep`·`exec` 를 **한 배치로 묶어**
 * 부르는데, `exec` 하나가 거부되자 Devin 이 같은 배치의 `read`·`grep` 까지
 * 취소하고 그 턴에서 세션을 끝냈다:
 *
 *     read_1  → "Tool call canceled because another tool call (exec_3) was rejected"
 *     grep_2  → "Grep search interrupted"
 *     exec_3  → "Permission denied for this tool."
 *
 * 234초를 쓰고 92자만 남았다. 프롬프트로 "부르지 마라"고 안내해도 모델은
 * 여전히 불렀고(303초 · 86자), 툴을 목록에서 빼는 설정은 Devin 에 없다.
 *
 * ## 무엇을 포기했나
 *
 * 셸은 파일을 쓸 수 있으므로 `edit` 거부는 이제 **완전한 방어가 아니다.**
 * 클론은 매 리뷰마다 `checkout --force` + `clean -fdx` 로 다시 세우므로
 * 클론이 더러워지는 것은 다음 리뷰에서 지워진다. 그보다 무거운 것은 셸이
 * **클론 밖**(`~/.config/veriqo/credentials.json`, App 개인키)을 읽을 수
 * 있다는 것이고, 리뷰 대상 PR 은 공격자가 내용을 정할 수 있다.
 *
 * 실제 적용은 사용자 설정(`~/.config/devin/config.json`)이 한다. 이 상수는
 * 그 설정의 정본이다 — 테스트가 이것을 본다.
 */
export const DEVIN_PERMISSIONS = {
  permissions: { deny: ['edit'], allow: ['read', 'grep', 'glob', 'exec'] },
} as const

/**
 * 프롬프트 앞에 붙이는 툴 안내.
 *
 * **`edit` 거부도 `exec` 와 같은 방식으로 배치를 죽일 수 있다.** 리뷰는 코드를
 * 고치는 작업이 아니므로 모델이 `edit` 를 부를 일은 드물지만, 부르면 같은
 * 사고가 난다. 그래서 막혀 있다는 사실을 미리 알린다.
 */
export const DEVIN_TOOL_NOTE = [
  '## 쓸 수 있는 툴',
  '',
  '`read` · `grep` · `glob` · `exec` 를 쓸 수 있다.',
  '',
  '`edit` 는 **차단되어 있다.** 이 작업은 리뷰이지 수정이 아니다 — 파일을 고치지',
  '마라. `edit` 가 거부되면 같은 배치의 다른 툴까지 함께 취소되어 리뷰가 통째로',
  '버려진다.',
  '',
  '## 탐색 예산',
  '',
  '툴 호출은 **30번 안쪽**에서 끝내고 결론을 낸다. 변경과 직접 이어진 곳부터 본다.',
  '다 확인하지 못한 부분은 지어내지 말고 그 finding 의 `confidence` 를 낮춰 적는다.',
  '예산을 넘기면 세션이 잘려 **찾은 것까지 전부 버려진다.**',
  '',
  '**서로 결과에 의존하지 않는 툴 호출은 한 응답에 모아서 부른다.**',
  '무료 모델의 한도는 요청 수로 세므로(5분 창), 한 번에 하나씩 부르면 같은 탐색에',
  '요청을 몇 배로 쓴다 — 계정 전체가 멈추고 다른 PR 의 리뷰까지 밀린다.',
  '',
  '## 말은 짧게',
  '',
  '**리뷰 시간은 네가 쓴 글자 수다.** 무엇을 하겠다는 예고, 중간 요약, 다 읽었다는',
  '보고를 쓰지 마라. 툴을 부를 때는 부르고, 결론이 서면 JSON 을 낸다.',
  '',
  '판단의 근거는 **finding 안의 `summary`·`failureScenario` 에** 적는다. 그 바깥에 쓴',
  '설명은 아무도 읽지 않고 리뷰만 늦춘다.',
  '',
  '---',
  '',
].join('\n')

/**
 * 프롬프트 **뒤에** 붙이는 출력 형식 안내.
 *
 * `claude` 는 `--json-schema` 로, OpenRouter 는 `StructuredOutput` 툴로 스키마를
 * 받는다. Devin 에는 그런 통로가 없어서 **프롬프트에 스키마가 없으면 모델은
 * 스키마를 모른다.** 실측으로 SWE-2 가 결함 17개를 재현까지 해서 찾았는데
 * `lines: "190-195"` 를 쓰고 `type`·`severity`·`category`·`effort`·
 * `confidence` 를 통째로 빼서 17개가 전부 스키마 검증에서 버려졌다 — 리뷰는
 * "결함을 찾지 못했다"로 끝났다.
 *
 * 빠진 판정 필드는 **우리가 채울 수 없다.** severity·confidence 를 지어내면
 * 게이트가 우리 추측으로 머지를 막거나 통과시킨다. 그래서 모델에게 알린다.
 *
 * 앞이 아니라 뒤에 둔다 — 출력 직전에 읽은 것이 가장 잘 지켜진다.
 */
export function devinOutputNote(jsonSchema: unknown): string {
  return [
    '',
    '---',
    '',
    '## 출력 형식',
    '',
    '최종 답은 아래 JSON 스키마를 **정확히** 따르는 JSON 하나를 ```json 펜스 안에 낸다.',
    '',
    '- `required` 의 필드를 **하나도 빼지 마라.** 하나라도 빠지면 그 항목은 통째로 버려진다.',
    '- 필드 이름을 스키마와 똑같이 쓴다. 비슷한 이름(`line`, `lines`, `description`)으로 바꾸면 버려진다.',
    '- 스키마에 없는 필드를 넣지 마라.',
    '- `enum` 이 있는 필드는 그 값 중 하나만 쓴다. `high`·`medium`·`low` 같은 다른 어휘를 쓰지 마라.',
    '- 문자열 안의 역슬래시는 JSON 규칙대로 두 번 쓴다. 정규식 `\\s` 는 `"\\\\s"` 다.',
    '',
    '```json',
    JSON.stringify(jsonSchema, null, 2),
    '```',
    '',
  ].join('\n')
}

/**
 * **이 프로세스 전체**에서 동시에 띄우는 Devin 세션 수.
 *
 * 무료 모델(SWE-2 등)은 일·주 쿼터를 쓰지 않는 대신 **짧은 창의 요청량 제한**이
 * 있어서, 몰리면 오류가 나고 약 15분 뒤에 풀린다. 한도는 계정 단위이므로 리뷰
 * 안의 동시 실행(`DEFAULT_CONCURRENCY`)만으로는 묶이지 않는다 — 데몬은 PR 을
 * 여러 개 동시에 리뷰한다.
 *
 * ## 8 인 근거 (실측 + 사용자 결정)
 *
 * 4 → 6 → 7 로 올렸다. 매번 자리가 병목이었기 때문이다.
 *
 * - 4 일 때: 2026-09-20 23:04 에 4개가 도는 동안 7개가 줄을 섰다. PR 당 대기 중앙값 7.7분
 * - 6 일 때: 2026-09-22 00:01 에 6개가 차고 6건이 줄을 섰다. 뒤에 선 PR 들은 47분을
 *   기다렸고, 그 사이 작성자가 **머지해 버려** 리뷰가 쓸모없어졌다
 *
 * 한도는 요청 수로 센다(5분 창). 실측 최대치는 6자리에서 **88회**이고, 걸린 적이 있는
 * 수치는 114~136 회다. 자리에 대략 비례하므로 8 이면 **117회 안팎** — 걸린 구간에
 * 들어간다. 그래도 8 로 둔다 (2026-09-22, 사용자 결정): 몰릴 때의 대기가 리뷰를
 * 쓸모없게 만드는 것이 더 큰 손해이고, 걸렸을 때의 손해는 15분 정지로 한정된다.
 *
 * **걸리면 스스로 줄인다**(`noteDevinRateLimit`): 8 → 4 → 2 로 반씩 줄이고 20분마다
 * 하나씩 되돌린다. 걸린 리뷰는 실패가 아니라 `rate_limited` 로 끝나고 PR 은 통과로
 * 둔 채 코멘트를 남긴다 — 다음 푸시나 `@veriqo review` 가 다시 본다.
 *
 * `VERIQO_DEVIN_MAX_SESSIONS` 로 바꾼다.
 */
export const DEVIN_MAX_SESSIONS = parseMaxSessions(process.env.VERIQO_DEVIN_MAX_SESSIONS)

export function parseMaxSessions(raw: string | undefined): number {
  const n = Number(raw?.trim())
  return Number.isInteger(n) && n >= 1 ? n : 8
}

const DEVIN_SLOTS = new Semaphore(DEVIN_MAX_SESSIONS)

/** 자리를 되돌리는 간격. 한 번에 다 올리면 같은 한도에 다시 걸린다 */
export const DEVIN_RESTORE_STEP_MS = 20 * 60 * 1000

/** 한도에 걸린 뒤 줄여 둔 자리 수. 기본은 설정값이다 */
let effectiveSessions = DEVIN_MAX_SESSIONS
let restoreTimer: NodeJS.Timeout | undefined

/**
 * 계정 한도에 걸렸다 — **자리를 절반으로 줄인다.**
 *
 * 걸리면 약 15분 동안 모든 리뷰가 선다. 그러니 걸린 뒤에 같은 수로 계속 두드리면
 * 안 된다. 떠 있는 세션은 끊지 않는다(끊으면 그 일이 통째로 버려진다) — 끝나면서
 * 자리를 반납하고, 새 자리는 줄어든 수만큼만 나간다.
 *
 * 되돌리기는 `DEVIN_RESTORE_STEP_MS` 마다 하나씩이다. 한도가 풀렸는지는 알 수 없고,
 * 한 번에 되돌리면 같은 자리에서 다시 걸린다.
 */
export function noteDevinRateLimit(): void {
  if (effectiveSessions <= 2) return
  effectiveSessions = Math.max(2, Math.floor(effectiveSessions / 2))
  DEVIN_SLOTS.setLimit(effectiveSessions)
  scheduleRestore()
}

/** 자리 하나를 되돌린다. 테스트가 기다리지 않고 부른다 */
export function restoreDevinSession(): void {
  if (effectiveSessions >= DEVIN_MAX_SESSIONS) return
  effectiveSessions += 1
  DEVIN_SLOTS.setLimit(effectiveSessions)
  if (effectiveSessions < DEVIN_MAX_SESSIONS) scheduleRestore()
}

function scheduleRestore(): void {
  if (restoreTimer !== undefined) return
  restoreTimer = setTimeout(() => {
    restoreTimer = undefined
    restoreDevinSession()
  }, DEVIN_RESTORE_STEP_MS)
  // 되돌리기 타이머가 데몬 종료를 붙잡지 않게 한다.
  restoreTimer.unref?.()
}

/** 지금 떠 있는 Devin 세션 수와 줄 선 수, 지금 열어 둔 자리 수. 관측·테스트용 */
export function devinSlots(): { inFlight: number; queued: number; limit: number } {
  return { inFlight: DEVIN_SLOTS.inFlight, queued: DEVIN_SLOTS.queued, limit: DEVIN_SLOTS.limit }
}

/**
 * 자리를 잡고, 돌려주는 함수를 받는다. 두 번 불러도 한 번만 돌려준다.
 *
 * `Semaphore` 는 `run(fn)` 만 연다. 세션은 제너레이터 안에서 뜨고 끝나므로 잡은
 * 채로 나와야 한다 — `run` 에 "돌려줄 때까지 끝나지 않는 작업"을 넘겨 만든다.
 *
 * 줄 순서는 **그 PR 이 줄에 선 시각**이다(`queuePriority`). 자리가 꽉 찼을 때
 * 거의 끝난 PR 의 검증이 방금 들어온 PR 의 본 리뷰 뒤에 서지 않게 한다.
 */
function holdSlot(sem: Semaphore, priority: number): Promise<() => void> {
  return new Promise((gotSlot) => {
    void sem.run(
      () =>
        new Promise<void>((done) => {
          let released = false
          gotSlot(() => {
            if (released) return
            released = true
            done()
          })
        }),
      priority,
    )
  })
}

/** 답 없이 끝난 세션을 다시 물을 때 덧붙이는 말. 출력 형식 안내보다 앞에 온다 */
export const DEVIN_RETRY_NOTE = [
  '',
  '',
  '---',
  '',
  '## 다시 묻는다',
  '',
  '앞선 시도가 답(JSON)을 내지 않고 끝났다. 탐색을 줄이고, **지금까지 확인한 것만으로**',
  '결론을 내서 반드시 마지막에 JSON 을 낸다. 확인하지 못한 부분은 지어내지 말고 확신을 낮춘다.',
].join('\n')

/**
 * 답(JSON) 없이 끝난 세션의 **말을 옮겨 적게** 할 때 쓰는 프롬프트.
 *
 * 실측 (2026-09-22): 하루 실패 7건 중 2건이 이것이었다. 세션은 19.3분·5.2분을
 * 들여 탐색을 다 해 놓고 마지막에 JSON 없이 말로 끝냈고 ("브로커 언급의 나머지
 * 부분을 확인한다"), 우리는 **그 세션을 통째로 다시 돌렸다** — 두 번째도 같은
 * 식으로 끝나 결국 리뷰가 실패했다.
 *
 * 조사는 이미 끝났다. 모자란 것은 형식뿐이므로 형식만 시킨다.
 */
export function salvagePrompt(text: string): string {
  return [
    '# 앞선 세션의 말을 JSON 으로 옮긴다',
    '',
    '아래는 코드 리뷰 세션이 남긴 말이다. 그 세션은 조사를 마쳤지만 마지막에 JSON 을',
    '내지 않고 끝났다. **너의 일은 조사가 아니라 옮겨 적기다.**',
    '',
    '- 도구를 쓰지 마라. 파일을 읽지 말고, 명령을 실행하지 마라.',
    '- 아래 글에 **적혀 있는 결론만** 옮긴다. 없는 것을 채우지 마라.',
    '- 확정된 결함으로 읽히지 않는 것(확인 중·추측·다음에 볼 것)은 **빼라.**',
    '- 결함이 하나도 적혀 있지 않으면 빈 배열을 낸다. 억지로 만들지 마라.',
    '',
    '---',
    '',
    text,
  ].join('\n')
}

/**
 * 옮겨 적기의 상한. 조사가 없으니 짧다 — 여기서 오래 걸리면 시키지 않은 일을
 * 하고 있는 것이고, 그럴 바에는 세션을 다시 돌리는 편이 낫다.
 */
export const SALVAGE_TIMEOUT_MS = 6 * 60 * 1000

/** 이보다 짧은 말에는 건질 결론이 없다. 빈 출력을 옮겨 적게 시키지 않는다 */
export const SALVAGE_MIN_CHARS = 200

export type DevinOptions = {
  /** 리뷰 대상 리포 */
  cwd: string
  /** 예: `swe-2-max` */
  model: string
  /**
   * 답 없이 끝났을 때 그 말을 JSON 으로 옮길 **가벼운** 모델. 예: `swe-2-high`.
   *
   * 비우면 옮기지 않고 곧장 세션을 다시 돌린다 — 예전 동작이다.
   */
  salvageModel?: string
  /**
   * 출력이 따라야 할 스키마. 프롬프트 끝에 그대로 싣는다.
   *
   * 비우면 모델이 형식을 추측한다 — 실측으로 전부 버려졌다.
   */
  jsonSchema?: unknown
  executable?: string
  /**
   * 한 호출의 상한.
   *
   * 실측으로 차원당 7.5분이 걸렸다. 그보다 한참 길면 무언가 잘못된 것이고,
   * 영원히 매달려 있으면 리뷰가 끝나지 않는다.
   */
  timeoutMs?: number
}

/**
 * 한 호출의 상한. 넘으면 그 호출을 실패로 본다 — 매달림을 막는 것이 목적이다.
 *
 * 20분이었을 때 큰 PR(acme-chat#65)에서 차원 4개가 19.3~19.8분에 잘렸다.
 * 넷 다 툴을 61~105번 부르며 **아직 탐색 중**이었고, 리뷰 전체가 실패해 PR 에
 * failure 가 걸렸다. 작은 PR 에서도 최장 18.9분이었으므로 20분은 상한이 아니라
 * 평균에 가까웠다. 탐색 예산 안내(`DEVIN_TOOL_NOTE`)와 함께 쓴다.
 */
export const DEVIN_TIMEOUT_MS = 40 * 60 * 1000

export type DevinHandle = {
  events: AsyncIterableIterator<ProviderEvent>
  cancel: () => Promise<void>
}

export class DevinError extends Error {
  constructor(
    message: string,
    readonly stderr?: string,
  ) {
    super(message)
    this.name = 'DevinError'
  }
}

/**
 * Devin 자식 프로세스에 넘길 환경.
 *
 * **`exec` 를 허용했으므로 환경 변수는 모델에게 보인다** — `env` 한 줄이면
 * 전부 나온다. `applyCredentials` 가 웹훅 시크릿과 OpenRouter 키를
 * `process.env` 에 올려 두므로, 그대로 물려주면 리뷰 대상 PR 의 프롬프트
 * 인젝션이 그것을 finding 에 적어 PR 코멘트로 게시할 수 있다.
 *
 * `VERIQO_*` 는 통째로, 그 밖에는 이름이 자격증명처럼 생긴 것을 뺀다. Devin 의
 * 인증은 파일 기반이다 (실측: launchd 처럼 PATH·HOME 만 있어도 돈다).
 */
export function scrubEnv(
  env: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined) continue
    if (name.startsWith('VERIQO_') || SECRET_ENV_NAME.test(name)) continue
    out[name] = value
  }
  return out
}

/**
 * 리뷰 대상 리포가 리뷰어를 설정하지 못하게 한다.
 *
 * **지우는 것이 맞다.** 이 클론은 우리가 만든 것이고 매 리뷰마다
 * `checkout --force` 로 다시 세운다. 워킹 트리가 더러워져도 diff 는 git
 * 리비전에서 뜨므로(`base..head`) 리뷰 범위가 달라지지 않는다.
 */
export async function stripRepoConfig(cwd: string): Promise<void> {
  await rm(join(cwd, '.devin'), { recursive: true, force: true })
}

/**
 * 출력에서 JSON 을 뽑는다.
 *
 * 모델이 앞뒤에 설명을 붙인다. 펜스가 있으면 그 안을, 없으면 첫 배열/객체를
 * 찾는다.
 *
 * **펜스는 뒤에서부터 본다.** stdout 에는 중간 턴의 메시지도 섞여 나오고
 * (실측: "Now let me check…" 뒤에 최종 답), 중간 메시지가 ```js 같은 코드
 * 블록을 담을 수 있다. 최종 답은 마지막에 온다.
 *
 * **못 찾으면 undefined 다.** 지어내거나 빈 배열로 만들지 않는다 — 빈 결과는
 * "결함 없음"으로 읽히고, 그것이 모델이 답을 안 준 것과 같아지면 조용한 통과가
 * 된다.
 */
export function extractJson(text: string): unknown {
  // 여는 펜스의 언어 태그까지 먹어야 여닫이가 어긋나지 않는다.
  const fenced = [...text.matchAll(/```[\w-]*[ \t]*\n([\s\S]*?)```/g)]
    .map((m) => m[1])
    .filter((c): c is string => c !== undefined)
    .reverse()
  const candidates: string[] = [...fenced]

  // 펜스가 없거나 그 안이 JSON 이 아닐 수 있다. 원문에서도 찾는다.
  const start = text.search(/[[{]/)
  if (start >= 0) candidates.push(text.slice(start))

  for (const c of candidates) {
    const parsed = tryParse(c)
    if (parsed !== undefined) return parsed
  }
  return undefined
}

/**
 * JSON 이 허용하지 않는 이스케이프의 역슬래시를 글자 그대로 읽는다.
 *
 * 실측으로 SWE-2 가 문자열 안에 정규식 `/^\s*#/` 를 역슬래시 하나로 썼다 —
 * 같은 문자열의 다른 곳에서는 `\\s` 로 제대로 썼는데. `\s` 는 JSON 이스케이프가
 * 아니라서 **finding 전체가** 파싱에 실패했고, 한 차원의 실패가 리뷰 전체를
 * 실패시켰다.
 *
 * **모델이 쓴 글자를 바꾸지 않는다.** `\s` 를 `\\s` 로 두 번 쓰면 파싱 결과가
 * 모델이 적은 두 글자 `\s` 그대로다. 유효한 이스케이프(`\"`·`\\`·`\n`·
 * `\u00e9` …)는 건드리지 않는다.
 */
export function repairEscapes(s: string): string {
  let out = ''
  for (let i = 0; i < s.length; i++) {
    const ch = s.charAt(i)
    if (ch !== '\\') {
      out += ch
      continue
    }
    const next = s.charAt(i + 1)
    if (next !== '' && '"\\/bfnrt'.includes(next)) {
      out += ch + next
      i++
      continue
    }
    if (next === 'u' && /^[0-9a-fA-F]{4}$/.test(s.slice(i + 2, i + 6))) {
      out += s.slice(i, i + 6)
      i += 5
      continue
    }
    out += '\\\\'
  }
  return out
}

/** 뒤에 붙은 잡소리를 잘라 가며, 그다음 잘못된 이스케이프를 고쳐 가며 파싱해 본다 */
function tryParse(s: string): unknown {
  const trimmed = s.trim()
  // 닫는 괄호까지만 잘라 본다 — 뒤에 설명이 붙은 경우다.
  const last = Math.max(trimmed.lastIndexOf(']'), trimmed.lastIndexOf('}'))
  const shapes = last > 0 ? [trimmed, trimmed.slice(0, last + 1)] : [trimmed]
  for (const shape of shapes) {
    for (const t of [shape, repairEscapes(shape)]) {
      try {
        return JSON.parse(t)
      } catch {
        // 다음 모양
      }
    }
  }
  return undefined
}

/**
 * severity 를 Veriqo 어휘로 옮긴다.
 *
 * SWE-2 는 스키마의 enum 을 무시하고 `high/medium/low` 를 썼다. 구조화 출력이
 * 강제가 아니므로 이런 일이 생긴다.
 *
 * **높은 쪽으로 올려 잡지 않는다.** `high → critical` 로 매핑하면 머지 차단이
 * `critical` 인 설정에서 오탐 하나가 PR 을 막는다. 모르는 값도 `minor` 로
 * 떨어뜨린다 — 놓치는 것보다 낫고, 막는 것보다 낫다.
 */
export function normalizeSeverity(raw: unknown): string {
  const v = String(raw ?? '')
    .toLowerCase()
    .trim()
  const known = ['critical', 'major', 'minor', 'trivial', 'info', 'none']
  if (known.includes(v)) return v
  if (v === 'high') return 'major'
  if (v === 'medium') return 'minor'
  if (v === 'low') return 'trivial'
  return 'minor'
}

/**
 * `190`, `"190"`, `"190-195"` 를 `[시작, 끝]` 으로 읽는다.
 *
 * **손실 없는 이름 바꾸기만 한다.** 그 밖의 모양(`"190, 195"`, `"약 190"`)은
 * undefined 다 — 추측해서 고치지 않고 스키마가 거부하게 둔다.
 */
export function parseLineRange(raw: unknown): [number, number] | undefined {
  if (typeof raw === 'number') {
    return Number.isInteger(raw) && raw >= 1 ? [raw, raw] : undefined
  }
  if (typeof raw !== 'string') return undefined
  const m = /^\s*(\d+)\s*(?:[-–]\s*(\d+))?\s*$/.exec(raw)
  if (m === null) return undefined
  const start = Number(m[1])
  const end = m[2] === undefined ? start : Number(m[2])
  if (start < 1 || end < start) return undefined
  return [start, end]
}

/**
 * `line`·`lines` 를 `lineStart`·`lineEnd` 로 옮긴다.
 *
 * 스키마를 알려 줘도 모델이 가장 흔히 어기는 곳이라 방어적으로 받는다 —
 * 실측 17개 중 17개가 이 이름을 썼다. 이미 `lineStart`·`lineEnd` 가 있으면
 * 건드리지 않는다.
 */
function normalizeLines(f: Record<string, unknown>): Record<string, unknown> {
  if ('lineStart' in f || 'lineEnd' in f) return f
  const range = parseLineRange(f.lines ?? f.line)
  if (range === undefined) return f
  const rest = Object.fromEntries(Object.entries(f).filter(([k]) => k !== 'line' && k !== 'lines'))
  return { ...rest, lineStart: range[0], lineEnd: range[1] }
}

/**
 * finding 배열을 정규화한다 — 줄 번호 이름과 severity 어휘만. 구조가 다르면
 * 그대로 둔다.
 *
 * **빠진 판정 필드(`type`·`category`·`confidence`…)는 채우지 않는다.** 그것은
 * 이름 바꾸기가 아니라 판정이고, 지어낸 판정이 게이트를 움직인다.
 */
export function normalizeOutput(parsed: unknown): unknown {
  const fix = (f: unknown): unknown => {
    if (f === null || typeof f !== 'object' || Array.isArray(f)) return f
    const o = normalizeLines(f as Record<string, unknown>)
    return 'severity' in o ? { ...o, severity: normalizeSeverity(o.severity) } : o
  }

  if (Array.isArray(parsed)) return { findings: parsed.map(fix) }
  if (parsed !== null && typeof parsed === 'object') {
    const o = parsed as Record<string, unknown>
    if (Array.isArray(o.findings)) return { ...o, findings: o.findings.map(fix) }
  }
  return parsed
}

/**
 * Devin 의 한도 오류를 읽는다. 한도가 아니면 undefined.
 *
 * 실측 (2026-09-18, 동시 세션 12개 무렵):
 *
 *     Error: Agent error: Reached free model rate limit. Upgrade to Max for higher
 *     limits, or switch to a different model. Your limit will reset in 16 minutes.
 *     { "cognition.ai/errorKind": "unavailable", "cognition.ai/retryable": true }
 *
 * 해제 시각은 **적힌 대로만** 읽는다. 없으면 비운다 — 지어낸 시각으로 기다리면
 * 너무 일찍 두드리거나 너무 오래 쉰다.
 */
export function parseDevinRateLimit(
  stderr: string,
  now: number = Date.now(),
): { resetsAt?: number } | undefined {
  if (!/rate limit/i.test(stderr)) return undefined
  const m = /reset in (\d+)\s*(second|minute|hour)s?/i.exec(stderr)
  if (m === null) return {}
  const unit = m[2]?.toLowerCase()
  const seconds = Number(m[1]) * (unit === 'hour' ? 3600 : unit === 'minute' ? 60 : 1)
  return { resetsAt: Math.floor(now / 1000) + seconds }
}

/**
 * 정리한 것을 데몬 로그에 남긴다.
 *
 * 드물게 일어나고, 일어났다면 모델이 리뷰 대상 코드를 띄워 두고 떠났다는 뜻이다 —
 * 조용히 끄면 그런 일이 있었는지 알 수 없다.
 */
function logSwept(dir: string, killed: readonly { pid: number; name: string }[]): void {
  const what = killed.map((k) => `${k.name}(${k.pid})`).join(', ')
  process.stderr.write(
    `정리: 끝난 Devin 세션이 ${dir} 에 남긴 프로세스 ${killed.length}개를 끝냈다 — ${what}\n`,
  )
}

/** Devin CLI 를 돌리고 이벤트를 낸다. `runClaude` 와 같은 모양이다 */
export function runDevin(prompt: string, opts: DevinOptions): DevinHandle {
  let child: ChildProcess | undefined
  let cancelled = false
  return {
    events: iterate(prompt, opts, {
      setChild: (c) => {
        child = c
      },
      isCancelled: () => cancelled,
    }),
    cancel: async () => {
      cancelled = true
      // **SIGINT 다.** SIGTERM 은 쓰지 않는다 (ADR-0010).
      if (child?.pid !== undefined) {
        try {
          process.kill(-child.pid, 'SIGINT')
        } catch {
          child.kill('SIGINT')
        }
      }
    },
  }
}

async function* iterate(
  prompt: string,
  opts: DevinOptions,
  hooks: { setChild: (c: ChildProcess) => void; isCancelled: () => boolean },
): AsyncIterableIterator<ProviderEvent> {
  // 리뷰 대상이 리뷰어를 설정하지 못하게 한다.
  await stripRepoConfig(opts.cwd)

  yield {
    type: 'init',
    sessionId: `devin-${Date.now()}`,
    model: opts.model,
    // 우리가 허용한 것만 적는다. 실제 잠금은 사용자 설정의 deny 가 한다.
    tools: ['read', 'grep', 'glob'],
    capabilities: [],
    mcpServers: [],
    mcpServerErrors: [],
    pluginErrors: [],
  }

  /**
   * 프롬프트는 **파일로 넘긴다** (`--prompt-file`).
   *
   * 예전에는 `-p <프롬프트>` 로 명령줄 인자에 실었다. 큰 PR 에서 그 인자가 OS 의
   * 인자 길이 한도를 넘어 `spawn E2BIG` 로 죽었다 — 리뷰를 아예 시작하지 못했다
   * (실측: acme-app#101, 2026-09-21). macOS 의 한도는 약 1MB 이고 diff 와
   * 정적분석 진단이 들어가면 닿는다.
   *
   * 내용은 그대로 `sanitizeArg` 를 거친다 — 제어 문자가 섞이면 파일로 넘겨도 문제다.
   */
  const promptText = (extra: string): string =>
    sanitizeArg(
      // 툴 제약을 **앞에** 붙인다. 뒤에 두면 긴 프롬프트에 묻힌다.
      // 출력 형식은 **뒤에** 붙인다 — 출력 직전에 읽은 것이 가장 잘 지켜진다.
      DEVIN_TOOL_NOTE +
        prompt +
        extra +
        (opts.jsonSchema !== undefined ? devinOutputNote(opts.jsonSchema) : ''),
    )

  /** 프롬프트 파일을 둘 임시 디렉터리. 세션이 끝나면 지운다 */
  let promptDir: string | undefined
  const writePrompt = async (name: string, text: string): Promise<string> => {
    promptDir ??= await mkdtemp(join(tmpdir(), 'veriqo-devin-prompt-'))
    const file = join(promptDir, name)
    await writeFile(file, text, 'utf8')
    return file
  }
  const promptFile = (extra: string): Promise<string> => writePrompt('prompt.md', promptText(extra))

  const argsFor = (file: string, model: string = opts.model): string[] => [
    '--model',
    model,
    // CI 스크립트용. 대화형 신뢰 확인을 건너뛴다.
    '--respect-workspace-trust',
    'false',
    '--prompt-file',
    file,
    // 인라인 프롬프트 없이 `-p` 만 주면 비대화형으로 돈다.
    '-p',
  ]

  /** 세션 한 번. 취소됐으면 undefined */
  const attempt = async (
    args: string[],
    limitMs?: number,
  ): Promise<{ exitCode: number | null; stdout: string; stderr: string } | undefined> => {
    // 계정 전체의 동시 세션 한도. 자리가 날 때까지 줄을 선다 — 상한 시간은 뜬 뒤부터 잰다.
    const release = await holdSlot(DEVIN_SLOTS, queuePriority())
    if (hooks.isCancelled()) {
      release()
      return undefined
    }
    /**
     * **종료가 시작됐으면 새 세션을 띄우지 않는다.**
     *
     * 종료는 떠 있는 세션에 SIGINT 를 보낸다. 그 세션이 끝나며 비운 자리를 줄 서
     * 있던 호출이 잡으면, 데몬이 막 내려가는 순간 새 세션이 떠서 고아가 된다 —
     * 실측으로 재시작 한 번에 3개가 ppid 1 로 남았다.
     */
    if (isShuttingDown()) {
      release()
      throw new DevinError('데몬 종료 중이라 새 세션을 띄우지 않는다')
    }

    // 셸로 띄워 놓고 버린 프로세스는 그 디렉터리의 마지막 세션이 끝날 때 정리한다.
    // **띄우기 전에** 들어간다 — 뒤에 하면 금방 끝난 세션이 나가는 것을 놓쳐
    // 그 디렉터리가 영영 "쓰는 중"으로 남는다.
    const leave = await enterSessionDir(opts.cwd, logSwept)
    let child: ChildProcess
    try {
      child = spawn(opts.executable ?? 'devin', args, {
        cwd: opts.cwd,
        // 자격증명을 물려주지 않는다 — 셸이 열려 있다.
        env: { ...scrubEnv(process.env), PAGER: 'cat' },
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: true,
      })
    } catch (e) {
      release()
      void leave()
      throw e
    }
    // **프로세스가 실제로 끝났을 때** 자리를 돌려준다. 상한 시간에 걸리면 SIGINT
    // 뒤 곧바로 실패로 넘어가는데, 그때 돌려주면 끝나 가는 세션과 새 세션이 겹친다.
    child.once('exit', release)
    child.once('error', release)
    hooks.setChild(child)
    // 부모가 죽어도 이 그룹은 살아남는다. 종료할 때 끊을 수 있게 적어 둔다.
    const untrack = trackChild(child.pid)
    child.once('exit', untrack)
    child.once('error', untrack)
    child.once('close', () => void leave())
    child.once('error', () => void leave())

    let stdout = ''
    let stderr = ''
    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', (d: string) => {
      stdout += d
    })
    child.stderr?.on('data', (d: string) => {
      stderr += d
    })

    const timeoutMs = limitMs ?? opts.timeoutMs ?? DEVIN_TIMEOUT_MS
    const exitCode = await new Promise<number | null>((resolve, reject) => {
      const timer = setTimeout(() => {
        try {
          if (child.pid !== undefined) process.kill(-child.pid, 'SIGINT')
        } catch {
          child.kill('SIGINT')
        }
        reject(new DevinError(`${Math.round(timeoutMs / 60000)}분 안에 끝나지 않았다`, stderr))
      }, timeoutMs)
      child.on('error', (e) => {
        clearTimeout(timer)
        reject(new DevinError(`devin 을 실행하지 못했다: ${e.message}`))
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        resolve(code)
      })
    })
    return { exitCode, stdout, stderr }
  }

  /**
   * **답 없이 끝나면 한 번만 다시 묻는다.**
   *
   * 실측으로 SWE-2 가 탐색하던 중에 JSON 을 내지 않고 세션을 끝냈다 ("Let me
   * check the governance policy…" 가 마지막 말이었다). 리뷰가 한 세션이 된 뒤로는
   * 그 한 번의 실패가 리뷰 전체의 실패이고, PR 에 failure 가 올라간다.
   *
   * 한도·비정상 종료는 다시 묻지 않는다 — 다시 물어도 같다. 두 번째도 답이 없으면
   * 지어내지 않고 실패한다.
   */
  let outcome: { exitCode: number | null; stdout: string; stderr: string } | undefined
  let noAnswer: string | undefined
  let tries = 0
  let salvaged = false

  /**
   * 세션이 남긴 **말을 JSON 으로 옮긴다.** 옮기지 못하면 undefined.
   *
   * 조사는 이미 끝났다 — 모델이 형식만 지키지 않았을 뿐이다. 그 25분을 버리고
   * 세션을 통째로 다시 돌리는 대신, 가벼운 모델에게 **옮겨 적기만** 시킨다.
   * 새로 조사하지 못하게 툴을 쓰지 말라고 못 박고, 상한도 짧게 준다.
   */
  const salvage = async (text: string): Promise<string | undefined> => {
    const model = opts.salvageModel
    if (model === undefined || opts.jsonSchema === undefined) return undefined
    if (text.trim().length < SALVAGE_MIN_CHARS) return undefined
    const file = await writePrompt(
      'salvage.md',
      sanitizeArg(salvagePrompt(text) + devinOutputNote(opts.jsonSchema)),
    )
    const r = await attempt(argsFor(file, model), SALVAGE_TIMEOUT_MS).catch(() => undefined)
    if (r === undefined || r.exitCode !== 0) return undefined
    return extractJson(r.stdout) === undefined ? undefined : r.stdout
  }

  try {
    for (let n = 1; n <= 2; n++) {
      tries = n
      outcome = await attempt(argsFor(await promptFile(n === 1 ? '' : DEVIN_RETRY_NOTE)))
      if (outcome === undefined || hooks.isCancelled()) return
      if (outcome.exitCode !== 0 && outcome.exitCode !== null) break
      noAnswer =
        outcome.stdout.trim() === ''
          ? `devin 이 아무 출력도 내지 않았다 (exit ${outcome.exitCode})`
          : extractJson(outcome.stdout) === undefined
            ? `출력에서 JSON 을 찾지 못했다: ${outcome.stdout.slice(0, 200)}`
            : undefined
      if (noAnswer === undefined || isShuttingDown()) break

      // 말은 했는데 JSON 이 없다. 세션을 통째로 다시 돌리기 전에 그 말을 옮겨 본다.
      const text = await salvage(outcome.stdout)
      if (hooks.isCancelled()) return
      if (text !== undefined) {
        outcome = { ...outcome, stdout: text }
        noAnswer = undefined
        salvaged = true
        break
      }
    }
  } finally {
    // 프롬프트에는 리뷰 대상 코드가 들어 있다. 세션이 끝나면 남기지 않는다.
    if (promptDir !== undefined) await rm(promptDir, { recursive: true, force: true })
  }
  const { exitCode, stdout, stderr } = outcome ?? { exitCode: null, stdout: '', stderr: '' }

  if (exitCode !== 0 && exitCode !== null) {
    // **한도는 한도로 알린다.** 일반 실패로 던지면 PR 에 failure 가 올라간다 —
    // 코드에는 아무 문제가 없고 작성자가 고칠 수도 없다. `rate_limit` 이벤트를
    // 먼저 흘리면 리뷰 쪽이 `claude` 한도와 같은 경로(통과 + 코멘트 + 대기)로 다룬다.
    const limit = parseDevinRateLimit(stderr)
    if (limit !== undefined) {
      // **다음 세션부터 덜 띄운다.** 걸린 수로 계속 두드리면 15분 정지가 반복된다.
      noteDevinRateLimit()
      yield {
        type: 'rate_limit',
        status: 'rejected',
        ...(limit.resetsAt !== undefined ? { resetsAt: limit.resetsAt } : {}),
      }
    }
    throw new DevinError(
      `devin 이 비정상 종료했다 (exit ${exitCode}): ${stderr.trim() || '(stderr 없음)'}`,
      stderr,
    )
  }

  /**
   * **빈 출력을 성공으로 만들지 않는다.**
   *
   * 실측에서 exit 0 인데 출력이 0자인 경우를 봤다. 그대로 넘기면 "결함 없음"
   * 으로 읽히는데, 그것은 모델이 답을 안 준 것과 전혀 다르다.
   */
  if (noAnswer !== undefined) {
    throw new DevinError(`${noAnswer} (${tries}번 물었다)`, stderr)
  }
  // 조용히 건지지 않는다 — 옮겨 적은 답은 세션이 직접 낸 답과 신뢰도가 다르다.
  if (salvaged) yield { type: 'text', text: '앞선 세션이 남긴 말을 JSON 으로 옮겨 건졌다' }
  const parsed = extractJson(stdout)

  yield {
    type: 'result',
    subtype: 'success',
    structuredOutput: normalizeOutput(parsed),
    text: stdout,
    // Devin CLI 는 토큰·비용을 알려 주지 않는다. **0 을 지어내지 않고 비운다** —
    // 0 으로 채우면 비용 집계가 실제 지출을 0 으로 본다.
    numTurns: 1,
    isError: false,
  }
}
