import type { JSX } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ApiError, Client, type FilterQuery } from './api'
import { Banner } from './components/Banner'
import { Detail } from './components/Detail'
import { Empty } from './components/Empty'
import { Filters } from './components/Filters'
import { Footer } from './components/Footer'
import { Header } from './components/Header'
import { Readiness } from './components/Readiness'
import { Runs } from './components/Runs'
import { Triage } from './components/Triage'
import { parseHash, type Route, sameRoute, toHash } from './route'
import { flatten, keyAction, move } from './select'
import type { RepoEntry, ReviewDetail, ReviewListItem, Session } from './types'
import { useEvents } from './useEvents'

/**
 * 티어 A 대시보드.
 *
 * 지켜야 하는 것 넷 (docs/plan.md P11 · ADR-0020):
 *   1. 런 5상태 + 진행 중. **success 만 findings 를 생산한다** — 조용한 화면을
 *      좋은 소식으로 읽게 만들면 안 된다.
 *   2. merge readiness: 밴드 4 + confidence 3 + drivers + rationale.
 *   3. Needs your attention 4섹션, **triage 순서**.
 *   4. 필터는 **severity 하나뿐**. 나머지 축은 읽는 라벨이다.
 */

const client = new Client((url, init) => fetch(url, init))

export function App(): JSX.Element {
  const [session, setSession] = useState<Session | undefined>(undefined)
  const [repos, setRepos] = useState<RepoEntry[]>([])
  const [repoId, setRepoId] = useState<string | undefined>(undefined)
  const [reviews, setReviews] = useState<ReviewListItem[]>([])
  const [detail, setDetail] = useState<ReviewDetail | undefined>(undefined)
  const [route, setRoute] = useState<Route>(() => parseHash(window.location.hash))
  const [error, setError] = useState<string | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [dismissing, setDismissing] = useState(false)
  const events = useEvents()

  const setRouteAndHash = useCallback((next: Route) => {
    setRoute((prev) => {
      if (sameRoute(prev, next)) return prev
      // URL 이 화면 상태를 따라가야 한다. `replace` 를 쓰면 뒤로 가기가 필터
      // 변경을 하나씩 되짚지 않는다 — 리뷰 전환만 history 에 남긴다.
      const hash = toHash(next)
      if (prev.reviewId !== next.reviewId) window.location.hash = hash
      else window.history.replaceState(null, '', hash)
      return next
    })
  }, [])

  // 브라우저 뒤로/앞으로.
  useEffect(() => {
    const onHash = (): void => setRoute(parseHash(window.location.hash))
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const fail = useCallback((e: unknown) => {
    setError(
      e instanceof ApiError
        ? e.message
        : `데몬에 붙지 못했다: ${e instanceof Error ? e.message : String(e)}`,
    )
  }, [])

  // 세션 + 리포 목록.
  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const [s, r] = await Promise.all([client.session(), client.repos()])
        if (!live) return
        setSession(s)
        setRepos(r.repos)
        setRepoId((cur) => cur ?? r.repos[0]?.repoId)
      } catch (e) {
        if (live) fail(e)
      }
    })()
    return () => {
      live = false
    }
  }, [fail])

  const loadReviews = useCallback(
    async (id: string) => {
      try {
        const r = await client.reviews(id)
        setReviews(r.reviews)
        return r.reviews
      } catch (e) {
        fail(e)
        return []
      }
    },
    [fail],
  )

  // 리포가 바뀌면 런 목록을 다시 읽고, 선택이 없으면 가장 최근 런을 고른다.
  // biome-ignore lint/correctness/useExhaustiveDependencies: doneTick 은 읽는 값이 아니라 재조회 트리거다 — 리뷰가 끝나면 목록이 낡는다
  useEffect(() => {
    if (repoId === undefined) return
    let live = true
    void (async () => {
      const list = await loadReviews(repoId)
      if (!live) return
      setRoute((prev) => {
        if (prev.reviewId !== undefined && list.some((r) => r.id === prev.reviewId)) return prev
        const first = list[0]
        if (first === undefined) return prev
        const next = { ...prev, reviewId: first.id }
        window.history.replaceState(null, '', toHash(next))
        return next
      })
    })()
    return () => {
      live = false
    }
  }, [repoId, loadReviews, events.doneTick])

  const filter = useMemo<FilterQuery>(
    () => ({
      ...(route.severity !== undefined ? { severity: route.severity } : {}),
      ...(route.hideResolved === true ? { hideResolved: true } : {}),
      ...(route.hideOutdated === true ? { hideOutdated: true } : {}),
    }),
    [route.severity, route.hideResolved, route.hideOutdated],
  )

  // 리뷰 상세.
  const reviewId = route.reviewId
  // biome-ignore lint/correctness/useExhaustiveDependencies: doneTick 은 읽는 값이 아니라 재조회 트리거다
  useEffect(() => {
    if (reviewId === undefined) {
      setDetail(undefined)
      return
    }
    let live = true
    void (async () => {
      try {
        const d = await client.review(reviewId, filter)
        if (live) {
          setDetail(d)
          setError(undefined)
        }
      } catch (e) {
        if (live) {
          setDetail(undefined)
          fail(e)
        }
      }
    })()
    return () => {
      live = false
    }
  }, [reviewId, filter, fail, events.doneTick])

  // 진행 중 리뷰는 끝나면 갱신되어야 한다. SSE 가 끊긴 경우를 대비해
  // **running 인 동안만** 가볍게 폴링한다 — 평소에는 폴링하지 않는다.
  const runningId = detail?.status === 'running' ? detail.id : undefined
  useEffect(() => {
    if (runningId === undefined) return
    const t = window.setInterval(() => {
      void client
        .review(runningId, filter)
        .then(setDetail)
        .catch(() => {
          /* 다음 회차에 다시 시도한다 */
        })
    }, 4000)
    return () => window.clearInterval(t)
  }, [runningId, filter])

  const entries = useMemo(() => (detail === undefined ? [] : flatten(detail.triage)), [detail])
  const ids = useMemo(() => entries.map((e) => e.finding.id), [entries])
  const selected = useMemo(
    () => entries.find((e) => e.finding.id === route.findingId)?.finding,
    [entries, route.findingId],
  )

  // 키보드. 선택 이동은 j/k, 상세는 ⏎, 닫기는 esc.
  const routeRef = useRef(route)
  routeRef.current = route
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement | null
      const inEditable =
        target !== null &&
        (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
      const action = keyAction({
        key: e.key,
        inEditable,
        metaKey: e.metaKey,
        ctrlKey: e.ctrlKey,
        altKey: e.altKey,
      })
      if (action === undefined) return
      e.preventDefault()
      const cur = routeRef.current
      switch (action.kind) {
        case 'next':
        case 'prev': {
          const id = move(ids, cur.findingId, action.kind === 'next' ? 1 : -1)
          setRouteAndHash(id === undefined ? cur : { ...cur, findingId: id })
          break
        }
        case 'open': {
          const id = cur.findingId ?? ids[0]
          if (id !== undefined) setRouteAndHash({ ...cur, findingId: id })
          break
        }
        case 'close': {
          const { findingId: _drop, ...rest } = cur
          setRouteAndHash(rest)
          break
        }
        case 'refresh': {
          if (repoId !== undefined) void loadReviews(repoId)
          if (cur.reviewId !== undefined) {
            void client.review(cur.reviewId, filter).then(setDetail).catch(fail)
          }
          break
        }
        case 'clearFilter': {
          const { severity: _s, hideResolved: _r, hideOutdated: _o, ...rest } = cur
          setRouteAndHash(rest)
          break
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [ids, setRouteAndHash, repoId, loadReviews, filter, fail])

  // 선택된 행을 보이는 곳으로 끌어온다. j 를 눌렀는데 화면이 안 움직이면
  // 선택이 어디로 갔는지 알 수 없다.
  useEffect(() => {
    if (route.findingId === undefined) return
    document
      .querySelector(`[data-finding-id="${CSS.escape(route.findingId)}"]`)
      ?.scrollIntoView({ block: 'nearest' })
  }, [route.findingId])

  const repo = repos.find((r) => r.repoId === repoId)

  const runReview = async (): Promise<void> => {
    if (repo?.path === undefined) return
    setBusy(true)
    setError(undefined)
    try {
      await client.runReview({ cwd: repo.path })
      await loadReviews(repo.repoId)
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }

  const dismiss = async (): Promise<void> => {
    if (selected === undefined || detail === undefined) return
    setDismissing(true)
    try {
      await client.dismiss(selected.id, detail.repoId)
      const fresh = await client.review(detail.id, filter)
      setDetail(fresh)
      const { findingId: _drop, ...rest } = routeRef.current
      setRouteAndHash(rest)
    } catch (e) {
      fail(e)
    } finally {
      setDismissing(false)
    }
  }

  const filtered =
    route.severity !== undefined || route.hideResolved === true || route.hideOutdated === true

  return (
    <div className="app">
      <Header
        repos={repos}
        repoId={repoId}
        connected={events.connected}
        liveLine={events.line}
        busy={busy}
        onRepo={(id) => {
          setRepoId(id)
          setRouteAndHash({})
        }}
        onRun={() => void runReview()}
      />

      <Runs
        reviews={reviews}
        selectedId={route.reviewId}
        onSelect={(id) => setRouteAndHash({ reviewId: id })}
      />

      <main className={selected === undefined ? 'main' : 'main with-detail'}>
        <div className="center">
          {error !== undefined && (
            <div className="error" role="alert">
              {error}
            </div>
          )}

          {detail === undefined ? (
            <div className="empty">
              <div className="empty-title">리뷰를 고르라</div>
              <div>왼쪽 목록에서 런을 선택하면 결과가 여기 나온다.</div>
            </div>
          ) : (
            <>
              <Banner status={detail.status} statusDetail={detail.statusDetail} />
              <Readiness readiness={detail.readiness} />
              <Filters
                buckets={detail.buckets}
                total={detail.total}
                visible={detail.visible}
                severity={route.severity}
                hideResolved={route.hideResolved === true}
                hideOutdated={route.hideOutdated === true}
                onSeverity={(s) => {
                  const { severity: _s, ...rest } = route
                  setRouteAndHash(s === undefined ? rest : { ...rest, severity: s })
                }}
                onHideResolved={(v) => {
                  const { hideResolved: _h, ...rest } = route
                  setRouteAndHash(v ? { ...rest, hideResolved: true } : rest)
                }}
                onHideOutdated={(v) => {
                  const { hideOutdated: _h, ...rest } = route
                  setRouteAndHash(v ? { ...rest, hideOutdated: true } : rest)
                }}
              />

              {entries.length === 0 ? (
                <Empty
                  status={detail.status}
                  total={detail.total}
                  filtered={filtered}
                  onClearFilter={() => {
                    const { severity: _s, hideResolved: _r, hideOutdated: _o, ...rest } = route
                    setRouteAndHash(rest)
                  }}
                />
              ) : (
                <Triage
                  triaged={detail.triage}
                  selectedId={route.findingId}
                  onSelect={(id) => setRouteAndHash({ ...route, findingId: id })}
                />
              )}
            </>
          )}
        </div>

        {selected !== undefined && (
          <Detail
            finding={selected}
            dismissing={dismissing}
            onClose={() => {
              const { findingId: _drop, ...rest } = route
              setRouteAndHash(rest)
            }}
            onDismiss={() => void dismiss()}
          />
        )}
      </main>

      <Footer detail={detail} version={session?.version} />
    </div>
  )
}
