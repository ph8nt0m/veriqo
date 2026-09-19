import { git } from '../git/run.js'

/**
 * 증분 리뷰 (research/04 §review-triggers).
 *
 * CodeRabbit 은 **PR 을 열 때 full review, 새 커밋에는 incremental review** 를
 * 한다. 우리는 매번 merge-base 부터 전체를 다시 봤고, 그래서 커밋 하나를 더
 * 푸시할 때마다 PR 전체 비용이 다시 나갔다 — 실측으로 같은 PR 재리뷰가 하루
 * 지출의 절반이었다 (`acme-auth-api#63` 한 건이 3회 $44).
 *
 * ## 델타 hunk 만 보지 않는다
 *
 * "지난 리뷰 이후의 diff"만 모델에 주면 두 가지를 잃는다:
 *
 * - **PR 맥락.** 새 커밋 세 줄만 보면 그 PR 이 무엇을 하려는지 알 수 없다
 * - **앵커 정합성.** 이전 finding 의 줄 번호가 새 head 에서 어디로 갔는지
 *   따라가야 하는데, 그 추적이 틀리면 엉뚱한 줄에 코멘트가 달린다
 *
 * 그래서 **바뀐 파일을 고르고, 그 파일은 merge-base 부터 통째로** 본다.
 * 모델이 보는 것은 여전히 "이 PR 이 그 파일에 한 일" 전부다. 줄어드는 것은
 * **파일 수**다 — 20개 중 2개만 건드렸으면 2개만 리뷰한다.
 *
 * ## 손대지 않은 파일의 finding 은 이어받는다
 *
 * 게이트가 켜진 상태에서 이것을 빠뜨리면 **1번 커밋의 critical 이 2번 푸시로
 * 사라져 PR 이 잘못 열린다.** 손대지 않은 파일은 줄 번호도 그대로이므로
 * 앵커를 다시 계산할 필요가 없다 — 그것이 파일 단위로 자르는 이유이기도 하다.
 */

export type IncrementalPlan =
  | {
      kind: 'full'
      /** 왜 전체를 보는지. 로그에 그대로 쓴다 */
      reason: string
    }
  | {
      kind: 'incremental'
      /** 이 파일들만 리뷰한다 (merge-base 기준 전체 diff) */
      changedPaths: string[]
      /** 기준이 된 직전 리뷰의 head */
      sinceSha: string
      /** force-push·rebase 뒤인데 파일 단위로 비교해 좁혔다 */
      rebased?: boolean
    }

/**
 * 직전 리뷰 이후 바뀐 파일을 고른다.
 *
 * **조상 관계를 먼저 확인한다.** force-push·rebase 가 있으면 직전 head 는 새
 * head 의 조상이 아니고, 그때 `prev..head` 는 "그 사이 바뀐 것"이 아니라
 * 전혀 다른 것을 뜻한다. CodeRabbit 도 force-push 를 full review 트리거로
 * 본다 (research/04 §1102).
 *
 * 판단이 서지 않으면 **전체를 본다.** 덜 보는 쪽으로 틀리면 결함을 놓치고,
 * 더 보는 쪽으로 틀리면 돈만 더 든다.
 */
export async function planIncremental(
  cwd: string,
  input: {
    sinceSha: string | undefined
    headSha: string | undefined
    /** 직전 리뷰가 비교한 base 커밋. 있으면 rebase 뒤에도 파일 단위로 좁힌다 */
    sinceBase?: string
    /** 이번 리뷰의 base (예: `origin/main`) */
    base?: string
  },
): Promise<IncrementalPlan> {
  const { sinceSha, headSha } = input
  if (sinceSha === undefined) return { kind: 'full', reason: '이 PR 의 첫 리뷰다' }
  if (headSha === undefined) return { kind: 'full', reason: 'head 를 알 수 없다' }
  if (sinceSha === headSha) return { kind: 'full', reason: '직전 리뷰와 같은 head 다' }

  const ancestor = await isAncestor(cwd, sinceSha, headSha)
  if (!ancestor) {
    const reason = `직전 리뷰 ${sinceSha.slice(0, 8)} 가 현재 head 의 조상이 아니다 — force-push·rebase`
    if (input.sinceBase === undefined || input.base === undefined) return { kind: 'full', reason }
    const changed = await changedAcrossRebase(cwd, {
      sinceSha,
      headSha,
      sinceBase: input.sinceBase,
      base: input.base,
    })
    if (changed === undefined) {
      return { kind: 'full', reason: `${reason} (직전 커밋을 비교할 수 없다)` }
    }
    // 파일마다 PR 이 한 일이 전부 같다 — 그러면 patchId 가 같아 캐시가 받는다.
    if (changed.length === 0) return { kind: 'full', reason: `${reason} (파일 변경 없음)` }
    return { kind: 'incremental', changedPaths: changed, sinceSha, rebased: true }
  }

  let changedPaths: string[]
  try {
    const out = await git(['diff', '--name-only', '-z', `${sinceSha}..${headSha}`], { cwd })
    changedPaths = out.split('\0').filter((p) => p !== '')
  } catch (e) {
    // 커밋이 클론에 없을 수도 있다 (fetch 가 걷어갔다). 그때는 전체를 본다.
    return {
      kind: 'full',
      reason: `바뀐 파일을 구하지 못했다: ${e instanceof Error ? e.message : String(e)}`,
    }
  }

  // 코드가 안 바뀌었는데 head 만 움직였다 (빈 커밋·머지 커밋). 볼 것이 없다.
  if (changedPaths.length === 0) {
    return { kind: 'full', reason: '직전 리뷰 이후 바뀐 파일이 없다' }
  }
  return { kind: 'incremental', changedPaths, sinceSha }
}

/**
 * force-push·rebase 뒤에 **PR 이 그 파일에 한 일이 달라진** 파일.
 *
 * 조상 관계가 끊겼으니 `prev..head` 는 쓸 수 없다. 대신 파일마다 양 끝을 본다:
 * head 쪽 내용과 merge-base 쪽 내용이 **둘 다** 직전 리뷰 때와 같으면, 그 파일의
 * diff 는 직전 리뷰가 본 것과 같다 — 줄 번호까지 같으므로 이전 지적을 그대로
 * 이어받아도 앵커가 맞는다. 하나라도 다르면 다시 본다.
 *
 * 실측으로 force-push 뒤 전체 리뷰가 하루 3번 있었고, 한 번이 35분이다. rebase 로
 * base 가 움직여도 대부분의 파일은 그대로다.
 *
 * 직전 커밋이 클론에 없으면(gc) undefined — 전체를 본다.
 */
async function changedAcrossRebase(
  cwd: string,
  input: { sinceSha: string; headSha: string; sinceBase: string; base: string },
): Promise<string[] | undefined> {
  try {
    const mergeBase = async (a: string, b: string): Promise<string> =>
      (await git(['merge-base', a, b], { cwd })).trim()
    const [prevBase, curBase] = await Promise.all([
      mergeBase(input.sinceBase, input.sinceSha),
      mergeBase(input.base, input.headSha),
    ])
    const names = async (a: string, b: string): Promise<string[]> =>
      // 이름 바꾸기를 풀어서 본다 — 옛 이름과 새 이름이 **둘 다** 바뀐 것으로 잡힌다.
      (await git(['diff', '--name-only', '--no-renames', '-z', a, b], { cwd }))
        .split('\0')
        .filter((p) => p !== '')
    const [heads, bases] = await Promise.all([
      names(input.sinceSha, input.headSha),
      names(prevBase, curBase),
    ])
    return [...new Set([...heads, ...bases])]
  } catch {
    return undefined
  }
}

/** `a` 가 `b` 의 조상인가. 모르면 **아니라고 답한다** — 그쪽이 전체 리뷰로 간다 */
async function isAncestor(cwd: string, a: string, b: string): Promise<boolean> {
  try {
    await git(['merge-base', '--is-ancestor', a, b], { cwd })
    return true
  } catch {
    return false
  }
}

/**
 * 이번에 리뷰하지 않는 파일의 이전 finding 을 고른다.
 *
 * **손대지 않은 파일만 이어받는다.** 다시 본 파일은 새 결과가 정본이다 —
 * 고쳤는데 옛 지적이 남아 있으면 게이트가 멀쩡한 PR 을 막는다.
 */
export function carryForward<T extends { file: string }>(
  prior: readonly T[],
  reviewedPaths: readonly string[],
): T[] {
  const reviewed = new Set(reviewedPaths.map(normalizePath))
  return prior.filter((f) => !reviewed.has(normalizePath(f.file)))
}

/** 경로 표기가 다를 수 있다 (`./a.ts` vs `a.ts`) */
function normalizePath(p: string): string {
  return p.replace(/^\.\/+/, '')
}
