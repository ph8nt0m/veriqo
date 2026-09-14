/**
 * 프리뷰 생성기를 테스트 러너로 돌린다 (vitest 가 TSX 를 변환하고 별칭을 푼다).
 *
 * `VERIQO_PREVIEW=1` 이 없으면 건너뛴다 — 일반 테스트 실행에서 떠 있는 데몬을
 * 요구하면 CI 가 환경에 의존한다.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Banner } from './components/Banner'
import { Detail } from './components/Detail'
import { Empty } from './components/Empty'
import { Filters } from './components/Filters'
import { Footer } from './components/Footer'
import { Header } from './components/Header'
import { Readiness } from './components/Readiness'
import { Runs } from './components/Runs'
import { Triage } from './components/Triage'
import type { RepoEntry, ReviewDetail, ReviewListItem, ViewableFinding } from './types'

const BASE = process.env.VERIQO_PREVIEW_BASE ?? 'http://127.0.0.1:7499'
const REPO = process.env.VERIQO_PREVIEW_REPO ?? 'github.com/dongjun/veriqo'
const noop = (): void => {}

const enabled = process.env.VERIQO_PREVIEW === '1'

describe.skipIf(!enabled)('프리뷰 생성', () => {
  it('떠 있는 데몬의 데이터로 정적 HTML 을 굽는다', async () => {
    const get = async <T,>(p: string): Promise<T> => {
      const res = await fetch(`${BASE}${p}`)
      expect(res.ok, p).toBe(true)
      return (await res.json()) as T
    }

    const { repos } = await get<{ repos: RepoEntry[] }>('/api/repos')
    const { reviews } = await get<{ reviews: ReviewListItem[] }>(
      `/api/repos/${encodeURIComponent(REPO)}/reviews`,
    )
    const css = readFileSync(new URL('./styles.css', import.meta.url), 'utf8')

    for (const r of reviews) {
      const d = await get<ReviewDetail>(`/api/reviews/${r.id}`)
      const all = Object.values(d.triage).flat() as ViewableFinding[]
      const first = all[0]
      const body = renderToStaticMarkup(
        <div className="app">
          <Header
            repos={repos}
            repoId={REPO}
            connected
            liveLine="security 완료 — finding 3개"
            busy={false}
            onRepo={noop}
            onRun={noop}
          />
          <Runs reviews={reviews} selectedId={r.id} onSelect={noop} />
          <main className={first === undefined ? 'main' : 'main with-detail'}>
            <div className="center">
              <Banner
                status={d.status}
                {...(d.statusDetail !== undefined ? { statusDetail: d.statusDetail } : {})}
              />
              <Readiness readiness={d.readiness} />
              <Filters
                buckets={d.buckets}
                total={d.total}
                visible={d.visible}
                hideResolved={false}
                hideOutdated={false}
                onSeverity={noop}
                onHideResolved={noop}
                onHideOutdated={noop}
              />
              {all.length === 0 ? (
                <Empty status={d.status} total={d.total} filtered={false} onClearFilter={noop} />
              ) : (
                <Triage triaged={d.triage} selectedId={first?.id} onSelect={noop} />
              )}
            </div>
            {first !== undefined && (
              <Detail finding={first} onClose={noop} onDismiss={noop} dismissing={false} />
            )}
          </main>
          <Footer detail={d} version="dev" />
        </div>,
      )
      writeFileSync(
        `/tmp/veriqo-preview-${r.id}-${d.status}.html`,
        `<!doctype html>\n<html lang="ko" data-theme="dark"><head><meta charset="utf-8"><style>${css}</style></head><body>${body}</body></html>`,
      )
    }
    expect(reviews.length).toBeGreaterThan(0)
  })
})
