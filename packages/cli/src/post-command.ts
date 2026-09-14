import {
  blockingChecks,
  type CheckResult,
  preMergeFrom,
  renderChecks,
  requestedReviewersOnly,
  runPreMergeChecks,
  summarize,
} from '@veriqo/checks'
import { formatIssue, loadConfig } from '@veriqo/config'
import {
  applySummary,
  collectDiff,
  decideCheck,
  GithubAdapter,
  type ProgressEvent,
  type PrRef,
  parsePrUrl,
  partitionByProfile,
  profileOf,
  ReviewError,
  renderFullWalkthrough,
  repoIdentity,
  repoRoot,
  runReview,
  shouldWriteSummary,
  shouldWriteTitle,
} from '@veriqo/core'
import { closeDb, openDb } from '@veriqo/store'
import type { CommandIo } from './review-command.js'

/**
 * `veriqo pr <번호|URL>` — PR 을 리뷰하고 결과를 게시한다 (ADR-0013).
 *
 * **`--dry-run` 이 기본이 아니다.** 게시는 명시적 행동이어야 하지만, 매번
 * `--post` 를 요구하면 실수로 안 올리는 일이 더 잦다. 대신 게시 **전에** 무엇을
 * 올릴지 stderr 로 보여주고, `--dry-run` 으로 쓰기를 완전히 막을 수 있게 한다.
 */

export type PostFlags = {
  /** PR 번호 또는 웹 URL */
  target: string
  /** SCM 에 아무것도 쓰지 않는다 */
  dryRun?: boolean
  force?: boolean
  model?: string
  effort?: string
  concurrency?: number
  noVerify?: boolean
  noStaticAnalysis?: boolean
  /** 이 severity 이상이면 체크를 failure 로 만든다 */
  failOn?: 'critical' | 'major' | 'minor'
  cwd?: string
  /** pre-merge 체크를 돌리지 않는다 */
  noChecks?: boolean
  /**
   * 스코프의 base 를 직접 지정한다.
   *
   * 조직 모드에서 쓴다. 관리 클론에서는 로컬 `main` 이 낡아 merge-base 가 너무
   * 뒤로 가고, 그러면 diff 에 남의 커밋이 섞인다 — `origin/main` 을 넘긴다.
   */
  baseOverride?: string
}

/** `owner/repo` 를 리포 식별자에서 뽑는다. `github.com/owner/repo` 형태다 */
export function ownerRepoFrom(repoId: string): { owner: string; repo: string } | undefined {
  const parts = repoId.split('/')
  if (parts.length < 3) return undefined
  const owner = parts[parts.length - 2]
  const repo = parts[parts.length - 1]
  if (owner === undefined || repo === undefined || owner === '' || repo === '') return undefined
  return { owner, repo }
}

export async function postCommand(flags: PostFlags, io: CommandIo): Promise<number> {
  const cwd = flags.cwd ?? process.cwd()
  const root = await repoRoot(cwd)
  if (root === undefined) throw new ReviewError(`git 리포가 아니다: ${cwd}`)

  const repoId = await repoIdentity(root)
  const pr = await resolvePr(flags.target, repoId)

  const config = await loadConfig({ repoRoot: root })
  for (const issue of config.issues) io.stderr(`설정: ${formatIssue(issue)}`)

  const gh = new GithubAdapter({
    repoRoot: root,
    ...(flags.dryRun === true ? { dryRun: true } : {}),
    onLog: (l) => io.stderr(`게시: ${l}`),
  })

  // PR 메타를 먼저 읽는다 — headSha 가 상태 체크 대상이고, 링크된 이슈가
  // intent-gap 차원의 입력이다 (ADR-0004).
  const meta = await gh.fetchPrMeta(pr)
  io.stderr(
    `PR #${meta.number} "${meta.title}" (base ${meta.baseRef}, head ${meta.headSha.slice(0, 8)})`,
  )

  const db = openDb()
  try {
    const result = await runReview(db, {
      cwd: root,
      repoId,
      // PR 리뷰는 base 와의 merge-base 부터 본다 (ADR-0003).
      scope: { base: flags.baseOverride ?? meta.baseRef },
      config: config.config,
      ...(flags.force === true ? { force: true } : {}),
      ...(flags.noVerify === true ? { verify: false } : {}),
      ...(flags.noStaticAnalysis === true ? { staticAnalysis: false } : {}),
      ...(flags.concurrency !== undefined ? { concurrency: flags.concurrency } : {}),
      ...(flags.model !== undefined ? { model: flags.model } : {}),
      ...(flags.effort !== undefined ? { effort: flags.effort as never } : {}),
      // 게시하려면 워크스루 내용이 필요하다. 차원들과 프리픽스를 공유한다.
      walkthrough: true,
      onProgress: (e: ProgressEvent) => {
        if (e.kind === 'dimension_done') {
          io.stderr(`${e.dimension} 완료 — finding ${e.findings}개`)
        }
        if (e.kind === 'analysis_done' && e.ran.length > 0) {
          io.stderr(`정적분석 ${e.ran.join(', ')} · 진단 ${e.diagnostics}개`)
        }
        if (e.kind === 'cached') io.stderr(`캐시 재사용 — 리뷰 #${e.reviewId}`)
        // **왜 조용한지 말한다.** 후보가 올라왔다가 기각·보류된 것과 애초에
        // 아무것도 없던 것은 다르다 — `pr` 경로에서 이 둘이 구분되지 않아
        // acme-app#70 에서 검증이 기각한 사실이 사용자에게 보이지 않았다.
        if (e.kind === 'verify_done' && e.verdict === 'REJECTED') {
          io.stderr(`검증 기각 ${e.findingId.slice(0, 8)}`)
        }
        if (e.kind === 'gated' && e.held > 0) {
          io.stderr(`게이트: ${e.posted}개 게시, ${e.held}개 보류`)
        }
      },
    })

    // pre-merge 체크 (ADR-0017). **리뷰 뒤에 돌린다** — 리뷰가 실패하면 체크에
    // 돈을 쓸 이유가 없고, 체크 결과는 워크스루에 함께 실린다.
    let checks: CheckResult[] = []
    if (flags.noChecks !== true) {
      const preMerge = preMergeFrom(config.config)
      const hasAny = Object.keys(preMerge).length > 0
      if (hasAny) {
        const run = await runPreMergeChecks({
          cwd: root,
          config: preMerge,
          pr: {
            title: meta.title,
            description: meta.body,
            linkedIssues: meta.linkedIssues,
            // 리뷰 결과는 경로만 갖는다. docstrings 커버리지는 hunk 가 필요하므로
            // 다시 모은다 — 로컬 git 호출이라 값싸다.
            files: await collectDiff(root, {
              base: flags.baseOverride ?? meta.baseRef,
            }),
          },
          ...(flags.model !== undefined ? { model: flags.model } : {}),
          ...(flags.effort !== undefined ? { effort: flags.effort } : {}),
          onProgress: (l: string) => io.stderr(l),
        })
        checks = run.results
        // **설정 오류를 조용히 넘기지 않는다.** 돌지 않은 체크가 있으면 말한다.
        for (const issue of run.configIssues) io.stderr(`체크 설정: ${issue}`)
        if (checks.length > 0) io.stderr(`pre-merge 체크: ${summarize(checks)}`)
      }
    }

    // 워크스루 → 인라인 → 상태 체크 순으로 올린다. 상태 체크를 마지막에 두는
    // 이유: 코멘트가 올라가기 전에 체크가 초록이면 사용자가 리뷰를 못 보고 머지한다.
    const checksSection =
      checks.length === 0
        ? ''
        : renderChecks(checks, {
            showIgnoreBox: true,
            requestedReviewersOnly: requestedReviewersOnly(config.config),
          })

    const walkthrough = renderFullWalkthrough({
      reviewKey: result.reviewKey,
      findings: result.findings,
      files: result.files,
      excludedCount: result.excluded.length,
      config: config.config,
      ...(result.walkthroughData !== undefined ? { data: result.walkthroughData } : {}),
    })
    // 체크 결과를 워크스루에 붙인다. 마커는 본문에 그대로 남아 멱등성이 유지된다.
    const body = checksSection === '' ? walkthrough : `${walkthrough}\n\n${checksSection}`
    await gh.upsertWalkthrough(pr, result.reviewKey, body)

    // PR 설명에 요약을 쓴다 (research/02 §1-1 — 원래 설계에 없던 패리티 항목).
    const summary = result.walkthroughData?.highLevelSummary
    if (summary !== undefined && shouldWriteSummary(config.config, meta.body)) {
      const nextBody = applySummary(meta.body, summary, config.config)
      if (nextBody !== meta.body) await gh.updatePrBody(pr, nextBody)
    }

    // 제목은 **플레이스홀더일 때만** 건드린다 — 사용자가 쓴 제목을 덮어쓰면
    // 되돌리기 번거롭다.
    if (shouldWriteTitle(config.config, meta.title) && summary !== undefined) {
      const firstLine = summary
        .split('\n')
        .find((l) => l.trim() !== '')
        ?.trim()
      if (firstLine !== undefined && gh.updatePrTitle !== undefined) {
        await gh.updatePrTitle(pr, firstLine.replace(/^[-*]\s*/, '').slice(0, 120))
      }
    }

    // `quiet` 은 낮은 심각도를 인라인에서 워크스루의 접힌 섹션으로 **옮긴다**.
    // 버리는 것이 아니므로 인라인 대상만 줄인다 (ADR-0009).
    const { inline } = partitionByProfile(result.findings, profileOf(config.config))
    const posted = await gh.postInlineComments(pr, inline)
    io.stderr(`인라인: 신규 ${posted.created}개, 중복 건너뜀 ${posted.skipped}개`)
    for (const s of posted.suggestionsSkipped) {
      // 왜 제안이 안 붙었는지 말해 준다 — 틀린 제안보다 제안 없음이 낫지만
      // 이유를 숨기면 버그처럼 보인다.
      io.stderr(`제안 생략 ${s.findingId.slice(0, 8)}: ${s.reason}`)
    }

    // **차단 체크가 finding 보다 강하다.** `error` 모드 체크가 실패했는데
    // 상태가 초록이면 request-changes 워크플로가 무의미해진다 (ADR-0017).
    const blocking = blockingChecks(checks)
    const check =
      blocking.length > 0
        ? {
            state: 'failure' as const,
            description: `pre-merge 체크 ${blocking.length}개 실패 — ${blocking
              .map((c) => c.name)
              .join(', ')}`,
          }
        : decideCheck(result.findings, {
            ...(flags.failOn !== undefined ? { failOnSeverity: flags.failOn } : {}),
          })
    await gh.setStatusCheck(pr, meta.headSha, check)

    // 결함이 0개일 때 **그 0 이 무엇인지** 말한다. 후보가 없었던 것과
    // 전부 기각·보류된 것은 사용자에게 전혀 다른 정보다 (ADR-0009).
    const dropped = result.rejectedCount + result.held.length
    const why =
      result.findings.length > 0 || dropped === 0
        ? ''
        : ` — 후보 ${dropped}개가 검증에서 기각되거나 게이트에 보류됐다`
    io.stdout(
      [
        `${result.findings.length}개 finding 게시 완료 (${check.state})${why}`,
        ...(dropped > 0
          ? [`검증 기각 ${result.verifyRejectedCount}개 · 게이트 보류 ${result.held.length}개`]
          : []),
        ...(checks.length > 0 ? [`pre-merge 체크: ${summarize(checks)}`] : []),
        `리뷰 #${result.reviewId} · $${result.usage.costUsd.toFixed(4)}`,
      ].join('\n'),
    )
    return 0
  } finally {
    closeDb(db)
  }
}

/** 번호 또는 URL 을 PR 참조로 바꾼다 */
async function resolvePr(target: string, repoId: string): Promise<PrRef> {
  const fromUrl = parsePrUrl(target)
  if (fromUrl !== undefined) return fromUrl

  const num = Number.parseInt(target, 10)
  if (!Number.isInteger(num) || num < 1) {
    throw new ReviewError(`PR 번호나 URL 이어야 한다: ${target}`)
  }
  const or = ownerRepoFrom(repoId)
  if (or === undefined) {
    throw new ReviewError(
      `리포 식별자에서 owner/repo 를 뽑을 수 없다 (${repoId}). PR URL 을 직접 주라`,
    )
  }
  return { ...or, number: num }
}
