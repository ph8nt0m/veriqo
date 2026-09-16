import type { LearningEntry, ReviewListItem, StackResponse, ViewableFinding } from './types'

/**
 * 검색 (ADR-0020 — 5소스, 60/200 상한).
 *
 * **원본 순서를 지킨다.** 점수 기반 랭킹을 쓰면 같은 질의에 다른 순서가 나오고,
 * 사용자가 "아까 두 번째에 있던 것"을 다시 찾을 수 없다.
 *
 * 상한이 둘인 이유: 소스당 60개, 전체 200개. 한 소스가 화면을 독점하면
 * 나머지 넷이 있는지조차 모른다.
 */

export const PER_SOURCE_LIMIT = 60
export const TOTAL_LIMIT = 200

export const SEARCH_SOURCES = ['findings', 'files', 'layers', 'learnings', 'runs'] as const
export type SearchSource = (typeof SEARCH_SOURCES)[number]

export const SOURCE_LABEL: Record<SearchSource, string> = {
  findings: '지적',
  files: '파일',
  layers: '레이어',
  learnings: 'Learnings',
  runs: '리뷰',
}

export type SearchHit = {
  source: SearchSource
  /** 클릭했을 때 갈 곳. 해시 라우트 또는 finding id */
  id: string
  title: string
  /** 한 줄 부연 */
  detail?: string
}

export type SearchInput = {
  query: string
  findings?: readonly ViewableFinding[]
  stack?: StackResponse | undefined
  learnings?: readonly LearningEntry[]
  runs?: readonly ReviewListItem[]
}

export type SearchResult = {
  hits: SearchHit[]
  /** 소스별로 몇 개가 잘렸나. **조용히 자르지 않는다** */
  truncated: Partial<Record<SearchSource, number>>
  /** 전체 상한에 걸려 잘린 수 */
  overflow: number
}

/**
 * 다섯 소스를 한 번에 찾는다.
 *
 * 질의가 비면 **아무것도 돌려주지 않는다.** 전부를 돌려주면 200개 상한에
 * 걸려 "검색 결과"가 사실상 임의의 목록이 된다.
 */
export function search(input: SearchInput): SearchResult {
  const q = input.query.trim().toLowerCase()
  if (q === '') return { hits: [], truncated: {}, overflow: 0 }

  const hits: SearchHit[] = []
  const truncated: SearchResult['truncated'] = {}
  let overflow = 0

  const take = (source: SearchSource, all: SearchHit[]): void => {
    const kept = all.slice(0, PER_SOURCE_LIMIT)
    if (all.length > kept.length) truncated[source] = all.length - kept.length
    for (const h of kept) {
      if (hits.length >= TOTAL_LIMIT) {
        overflow += 1
        continue
      }
      hits.push(h)
    }
  }

  take(
    'findings',
    (input.findings ?? [])
      .filter((f) => match(q, f.shortSummary, f.summary, f.file))
      .map((f) => ({
        source: 'findings' as const,
        id: f.id,
        title: f.shortSummary,
        detail: `${f.file}:${f.lineStart} · ${f.severity}`,
      })),
  )

  const layers = input.stack?.stack.layers ?? []
  take(
    'files',
    layers
      .flatMap((l) => l.files.map((f) => ({ layer: l.number, path: f.path })))
      .filter((f, i, all) => all.findIndex((o) => o.path === f.path) === i)
      .filter((f) => match(q, f.path))
      .map((f) => ({
        source: 'files' as const,
        id: f.path,
        title: f.path,
        detail: `L${f.layer}`,
      })),
  )

  take(
    'layers',
    layers
      .filter((l) => match(q, l.title, l.rationale))
      .map((l) => ({
        source: 'layers' as const,
        id: String(l.number),
        title: `L${l.number} ${l.title}`,
        detail: `${l.files.length}파일`,
      })),
  )

  take(
    'learnings',
    (input.learnings ?? [])
      .filter((l) => match(q, l.text, l.filePattern))
      .map((l) => ({
        source: 'learnings' as const,
        id: String(l.id),
        title: l.text,
        detail: l.filePattern ?? '리포 전체',
      })),
  )

  take(
    'runs',
    (input.runs ?? [])
      .filter((r) => match(q, r.trigger, String(r.id), r.statusDetail))
      .map((r) => ({
        source: 'runs' as const,
        id: String(r.id),
        title: `리뷰 #${r.id}`,
        detail: `${r.trigger} · ${r.status}`,
      })),
  )

  return { hits, truncated, overflow }
}

/** 부분 일치. **대소문자만 무시한다** — 퍼지 매칭은 엉뚱한 것을 위로 올린다 */
function match(q: string, ...fields: Array<string | undefined>): boolean {
  // `=== true` 가 필요하다. `f?.…includes(q)` 는 f 가 없으면 undefined 다.
  return fields.some((f) => f?.toLowerCase().includes(q) === true)
}

/** 소스별로 묶는다. 화면이 섹션으로 나뉜다 */
export function groupBySource(hits: readonly SearchHit[]): Array<[SearchSource, SearchHit[]]> {
  const out: Array<[SearchSource, SearchHit[]]> = []
  for (const s of SEARCH_SOURCES) {
    const mine = hits.filter((h) => h.source === s)
    if (mine.length > 0) out.push([s, mine])
  }
  return out
}
