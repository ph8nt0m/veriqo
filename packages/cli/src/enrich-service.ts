import { loadConfig } from '@veriqo/config'
import type { GithubAdapter, IssueSummary } from '@veriqo/core'
import {
  decideLabels,
  decideUpdate,
  type PrRef as IssuePrRef,
  type IssueRef,
  isEnrichment,
  renderEnrichment,
} from '@veriqo/issues'
import { buildIndex, partitionHits, similaritySearch } from '@veriqo/store'

/**
 * Issue Enrichment 실행 (ADR-0019 Part 1).
 *
 * **유사도는 어휘 기반이다** (ADR-0008 의 같은 제약). 의미 유사도가 아니므로
 * 제목·본문의 단어가 겹치지 않으면 못 찾는다 — 그 한계를 코멘트에 적지는
 * 않는다(이슈 코멘트에 우리 구현 사정을 쓰면 노이즈다). 대신 **중복 후보를
 * 단정하지 않고 "Possible"** 로 둔다.
 */

export type EnrichDeps = {
  gh: GithubAdapter
  owner: string
  repo: string
  repoRoot: string
  onLog?: (line: string) => void
}

export type EnrichOutcome = {
  action: 'created' | 'updated' | 'skipped'
  why?: string
  similar: number
  duplicates: number
}

/** 유사 이슈를 몇 개까지 낼 것인가. 많으면 코멘트가 링크 목록이 된다 */
export const MAX_SIMILAR = 5

export async function enrichIssue(deps: EnrichDeps, issueNumber: number): Promise<EnrichOutcome> {
  const loaded = await loadConfig({ repoRoot: deps.repoRoot })
  const enabled = autoEnrichEnabled(loaded.config)
  if (!enabled) {
    return { action: 'skipped', why: 'enrichment 가 꺼져 있다', similar: 0, duplicates: 0 }
  }
  if (deps.gh.listIssues === undefined) {
    return { action: 'skipped', why: '이슈를 조회할 수 없다', similar: 0, duplicates: 0 }
  }

  const all = await deps.gh.listIssues(deps.owner, deps.repo, 200)
  const me = all.find((i) => i.number === issueNumber)
  if (me === undefined) {
    return {
      action: 'skipped',
      why: `이슈 #${issueNumber} 을 찾지 못했다`,
      similar: 0,
      duplicates: 0,
    }
  }

  // **자기 자신을 유사 이슈로 내지 않는다.**
  const others = all.filter((i) => i.number !== issueNumber)
  const hits =
    others.length === 0
      ? []
      : similaritySearch(
          buildIndex(others.map((i) => ({ id: String(i.number), text: `${i.title} ${i.body}` }))),
          `${me.title} ${me.body}`,
          MAX_SIMILAR,
        )
  const { duplicates, related } = partitionHits(hits)
  const byNumber = new Map(others.map((i) => [String(i.number), i]))

  const similar: IssueRef[] = [
    ...duplicates.map((h) => toRef(byNumber.get(h.id), true)),
    ...related.map((h) => toRef(byNumber.get(h.id), false)),
  ].filter((r): r is IssueRef => r !== undefined)

  const labels = decideLabels({
    // 라벨 추론은 모델이 해야 정확한데, 지금은 **기존 라벨을 다시 붙이지
    // 않는다**는 규칙만 강제한다. 추론 없이 빈 배열을 넘기면 섹션이 안 나온다.
    chosen: [],
    autoApply: autoApplyLabels(loaded.config),
    existing: me.labels,
  })

  const body = renderEnrichment({
    similar,
    // 관련 PR 은 별도 조회가 필요하다. **없는 것을 지어내지 않는다.**
    relatedPrs: [] as IssuePrRef[],
    assignees: [],
    ...(labels.suggest.length > 0 ? { labels: labels.suggest, labelsApplied: false } : {}),
  })

  const existing = await findOurComment(deps, issueNumber)
  const decision = decideUpdate({ body, enabled, ...(existing !== undefined ? { existing } : {}) })

  if (decision.action === 'skip') {
    return {
      action: 'skipped',
      why: decision.why,
      similar: similar.length,
      duplicates: duplicates.length,
    }
  }
  if (decision.action === 'create') {
    await deps.gh.commentOnIssue?.(deps.owner, deps.repo, issueNumber, body)
    deps.onLog?.(`이슈 #${issueNumber} enrichment 생성 (유사 ${similar.length}건)`)
    return { action: 'created', similar: similar.length, duplicates: duplicates.length }
  }
  await deps.gh.updateIssueComment?.(deps.owner, deps.repo, decision.commentId, body)
  deps.onLog?.(`이슈 #${issueNumber} enrichment 갱신`)
  return { action: 'updated', similar: similar.length, duplicates: duplicates.length }
}

function toRef(issue: IssueSummary | undefined, duplicate: boolean): IssueRef | undefined {
  if (issue === undefined) return undefined
  return {
    number: issue.number,
    title: issue.title,
    url: issue.url,
    ...(duplicate ? { duplicate: true } : {}),
  }
}

async function findOurComment(
  deps: EnrichDeps,
  issueNumber: number,
): Promise<{ id: number; body: string } | undefined> {
  const comments = (await deps.gh.issueComments?.(deps.owner, deps.repo, issueNumber)) ?? []
  const mine = comments.find((c) => isEnrichment(c.body))
  return mine === undefined ? undefined : { id: mine.id, body: mine.body }
}

type EnrichConfig = {
  issue_enrichment?: {
    auto_enrich?: { enabled?: boolean }
    labeling?: { auto_apply_labels?: boolean }
  }
}

/** 기본은 **꺼짐**이다 — 이슈마다 코멘트가 달리는 것은 명시적 선택이어야 한다 */
export function autoEnrichEnabled(config: EnrichConfig): boolean {
  return config.issue_enrichment?.auto_enrich?.enabled === true
}

export function autoApplyLabels(config: EnrichConfig): boolean {
  return config.issue_enrichment?.labeling?.auto_apply_labels === true
}
