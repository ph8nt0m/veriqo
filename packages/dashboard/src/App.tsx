import type { JSX } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ApiError, Client, type FilterQuery } from './api'
import { Banner, StaleBuildBanner } from './components/Banner'
import { Changes } from './components/Changes'
import { Config } from './components/Config'
import { Detail } from './components/Detail'
import { Empty } from './components/Empty'
import { Files } from './components/Files'
import { Filters } from './components/Filters'
import { Footer } from './components/Footer'
import { Header } from './components/Header'
import { Held } from './components/Held'
import { Learnings } from './components/Learnings'
import { Orgs } from './components/Orgs'
import { Palette } from './components/Palette'
import { Peek } from './components/Peek'
import { Readiness } from './components/Readiness'
import { Search } from './components/Search'
import { Stack } from './components/Stack'
import { Triage } from './components/Triage'
import { type Command, resolveKey } from './keys'
import { parseHash, type Route, sameRoute, toHash } from './route'
import { flatten, move, stepFile } from './select'
import type {
  ConfigResponse,
  LearningFilter,
  LearningsResponse,
  OrgsResponse,
  PeekResult,
  PrimaryView,
  RepoEntry,
  ReviewDetail,
  ReviewDiff,
  ReviewListItem,
  Session,
  SnapshotEntry,
  StackResponse,
} from './types'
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
  // 설정 화면. **리뷰 화면을 대체하지 않고 겹쳐 연다** — 설정을 바꾸는 동안
  // 무엇을 보고 있었는지 잃지 않는다.
  const [showSettings, setShowSettings] = useState(false)
  const [orgs, setOrgs] = useState<OrgsResponse>({ orgs: [], watching: false, running: [] })
  const [learnings, setLearnings] = useState<LearningsResponse>({
    learnings: [],
    stats: { total: 0, active: 0, neverUsed: 0, createdThisWeek: 0 },
    sourcePrs: [],
  })
  const [learningFilter, setLearningFilter] = useState<LearningFilter>({})
  const [config, setConfig] = useState<ConfigResponse | undefined>(undefined)
  const [readSet, setReadSet] = useState<Set<string>>(() => new Set())
  const [blame, setBlame] = useState<{ author: string; sha: string } | undefined>(undefined)
  const [stack, setStack] = useState<StackResponse | undefined>(undefined)
  const [showStack, setShowStack] = useState(false)
  /**
   * Change Stack 의 뷰·레이어를 **여기서** 들고 있다.
   *
   * 스택 안에 두면 `J`/`K`/`d` 가 그 상태에 닿을 수 없어서 눌러도 아무 일이
   * 없었다 — 팔레트에는 넷 다 적혀 있는데.
   */
  const [stackView, setStackView] = useState<PrimaryView>('overview')
  const [stackLayer, setStackLayer] = useState(1)
  /**
   * 변경(diff) 뷰.
   *
   * **기본은 꺼져 있다.** 지적 목록이 먼저 보여야 한다 — diff 는 그 지적을
   * 판단할 때 여는 것이고, 열어 두면 화면이 코드로 가득 차서 지적이 밀린다.
   */
  /**
   * 변경은 **중앙에 늘 있다.**
   *
   * 예전에는 칩 뒤에 숨어 있었다. 지적이 `a.yml:9-10` 이라고 말하는데 그 코드를
   * 보려면 칩을 한 번 눌러야 했고, 그 사이 화면 절반이 판정·필터·빈 섹션이었다.
   * 리뷰 화면의 중앙은 코드여야 한다 (ADR-0020 티어 B).
   */
  const [diff, setDiff] = useState<ReviewDiff | undefined>(undefined)
  /** 좌측 레일에서 고른 파일. 없으면 전부 보여 준다 */
  const [activeFile, setActiveFile] = useState<string | undefined>(undefined)
  /** Code Peek. 심볼만 있고 결과가 없으면 "찾는 중"이다 */
  const [peek, setPeek] = useState<{ symbol: string; result?: PeekResult } | undefined>(undefined)
  const [snapshots, setSnapshots] = useState<SnapshotEntry[]>([])
  const [snapshotId, setSnapshotId] = useState<string | undefined>(undefined)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [unified, setUnified] = useState(true)
  const [leftRail, setLeftRail] = useState(true)
  const [rightPanel, setRightPanel] = useState(true)
  const [focus, setFocus] = useState(false)
  const [orgBusy, setOrgBusy] = useState(false)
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

        // **딥링크가 리포를 정한다.** 가장 최근 리포를 먼저 고르면, 다른 리포의
        // 리뷰 링크를 열었을 때 "목록에 없다"는 이유로 URL 이 덮이고 원래
        // 주소는 history 에서도 사라진다. 상세 응답에 `repoId` 가 들어 있다.
        const deepLinked = parseHash(window.location.hash).reviewId
        if (deepLinked !== undefined) {
          try {
            const d = await client.review(deepLinked)
            if (!live) return
            setRepoId(d.repoId)
            return
          } catch (e) {
            // 링크가 가리키는 리뷰가 없어졌다. 조용히 다른 리뷰를 열지 않고
            // 그 사실을 말한 뒤 평소 경로로 떨어진다.
            if (!live) return
            fail(e)
          }
        }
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
    let live = true
    const t = window.setInterval(() => {
      void client
        .review(runningId, filter)
        // **늦게 도착한 응답을 버린다.** 이 가드가 없으면 사용자가 다른 런을
        // 고른 뒤 이전 런의 응답이 화면을 덮고, `runningId` 가 그 런으로 다시
        // 잡혀 폴링이 재무장된다 — 돌아올 방법이 없다.
        .then((d) => {
          if (live) setDetail(d)
        })
        .catch(() => {
          /* 다음 회차에 다시 시도한다 */
        })
    }, 4000)
    return () => {
      live = false
      window.clearInterval(t)
    }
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
  // 좌측 레일과 같은 순서여야 한다. `L` 이 레일에서 보이는 다음 줄이 아닌 데로
  // 뛰면 두 목록이 서로 다른 것을 센다는 뜻이다.
  const filePaths = useMemo(
    () => (diff?.available === true ? diff.files.map((f) => f.path) : []),
    [diff],
  )
  /**
   * 키보드와 팔레트가 **같은 구현을 부른다.**
   *
   * 예전에는 둘이 각자 `switch` 를 들고 있어서, 키로는 되는데 팔레트에서
   * 고르면 아무 일도 없는 명령이 절반이었다 — 팔레트 쪽이 덜 쓰이고, 덜
   * 쓰이는 쪽이 덜 고쳐진다.
   *
   * 구현은 매 렌더 다시 만들어 ref 에 담는다. 리스너는 **한 번만 붙이면서**
   * 최신 상태를 본다 — 값마다 ref 를 두면 그 목록을 사람이 관리해야 하고,
   * 새 상태를 참조할 때 ref 를 빼먹으면 키가 옛 값을 보고 움직인다.
   */
  const runRef = useRef<(cmd: Command) => void>(() => {})
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement | null
      const inEditable =
        target !== null &&
        (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
      const cmd = resolveKey({
        key: e.key,
        inEditable,
        metaKey: e.metaKey,
        ctrlKey: e.ctrlKey,
        altKey: e.altKey,
        shiftKey: e.shiftKey,
      })
      if (cmd === undefined) return
      e.preventDefault()
      runRef.current(cmd)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // 선택된 행을 보이는 곳으로 끌어온다. j 를 눌렀는데 화면이 안 움직이면
  // 선택이 어디로 갔는지 알 수 없다.
  useEffect(() => {
    if (route.findingId === undefined) return
    document
      .querySelector(`[data-finding-id="${CSS.escape(route.findingId)}"]`)
      ?.scrollIntoView({ block: 'nearest' })
  }, [route.findingId])

  // `L`/`H` 도 같다 — 레일이 길면 고른 파일이 화면 밖에 있다.
  useEffect(() => {
    if (activeFile === undefined) return
    document
      .querySelector(`[data-file-path="${CSS.escape(activeFile)}"]`)
      ?.scrollIntoView({ block: 'nearest' })
  }, [activeFile])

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

  const loadOrgs = useCallback(async () => {
    try {
      setOrgs(await client.orgs())
    } catch (e) {
      fail(e)
    }
  }, [fail])

  // 설정을 열 때 읽고, 열려 있는 동안 주기적으로 갱신한다 — 폴링 상태가
  // 바뀌는 것을 보여줘야 "돌고 있다"를 알 수 있다.
  useEffect(() => {
    if (!showSettings) return
    void loadOrgs()
    const t = window.setInterval(() => void loadOrgs(), 5000)
    return () => window.clearInterval(t)
  }, [showSettings, loadOrgs])

  const loadLearnings = useCallback(async () => {
    try {
      setLearnings(await client.learnings(repoId, learningFilter))
    } catch (e) {
      fail(e)
    }
  }, [fail, repoId, learningFilter])

  // 설정도 폴링하지 않는다 — 파일이 바뀌어야 바뀐다.
  useEffect(() => {
    if (!showSettings || repoId === undefined) return
    let live = true
    void client
      .config(repoId)
      .then((c) => {
        if (live) setConfig(c)
      })
      .catch(() => {
        // 로컬 경로를 모르는 리포가 있다. **오류 배너를 띄우지 않는다** —
        // 설정을 못 읽는 것은 화면 전체의 실패가 아니다.
        if (live) setConfig(undefined)
      })
    return () => {
      live = false
    }
  }, [showSettings, repoId])

  // learnings 는 **폴링하지 않는다.** 조직 감시와 달리 시간이 지난다고 바뀌지
  // 않는다 — 우리가 쓰거나 사용자가 고칠 때만 바뀐다.
  useEffect(() => {
    if (!showSettings) return
    void loadLearnings()
  }, [showSettings, loadLearnings])

  const learningAction = async (fn: () => Promise<unknown>): Promise<void> => {
    setOrgBusy(true)
    setError(undefined)
    try {
      await fn()
      await loadLearnings()
    } catch (e) {
      fail(e)
    } finally {
      setOrgBusy(false)
    }
  }

  const orgAction = async (fn: () => Promise<unknown>): Promise<void> => {
    setOrgBusy(true)
    setError(undefined)
    try {
      await fn()
      await loadOrgs()
    } catch (e) {
      fail(e)
    } finally {
      setOrgBusy(false)
    }
  }

  // 선택한 리뷰의 스냅샷에 레이어가 있으면 읽는다. **없는 것이 정상이다** —
  // 레이어 생성 전 리뷰이거나 `veriqo review` 로컬 실행일 수 있다.
  // 스냅샷 목록. 셀렉터가 쓴다.
  useEffect(() => {
    if (repoId === undefined) return
    let live = true
    void client
      .snapshots(repoId)
      .then((r) => {
        if (live) setSnapshots(r.stacks)
      })
      .catch(() => {
        if (live) setSnapshots([])
      })
    return () => {
      live = false
    }
  }, [repoId])

  // **셀렉터가 고른 것이 리뷰의 것을 이긴다.** 사용자가 옛 스냅샷을 보다가
  // 리뷰를 바꾸면 선택이 유효하지 않으므로, 리뷰가 바뀔 때 선택을 비운다.
  /**
   * 변경은 **뷰를 열었을 때만** 받는다.
   *
   * git 을 돌려야 해서 느리고, 대부분의 방문은 지적 목록만 본다. 미리 받으면
   * 모든 리뷰 열람이 그만큼 느려진다.
   */
  useEffect(() => {
    if (detail === undefined) return
    let live = true
    setDiff(undefined)
    void client
      .reviewDiff(detail.id)
      .then((d) => {
        if (live) setDiff(d)
      })
      .catch((e: unknown) => {
        // **조용히 빈 화면을 주지 않는다.** 못 받은 것과 변경이 없는 것은 다르다.
        if (live)
          setDiff({
            available: false,
            reason: `변경을 받지 못했다: ${e instanceof Error ? e.message : String(e)}`,
          })
      })
    return () => {
      live = false
    }
  }, [detail])

  const patchId = snapshotId ?? detail?.patchId
  // 이펙트 본문이 `detail?.id` 를 읽지 않으니 biome 은 불필요한 의존성이라고
  // 본다. 그러나 여기서 의존성이 **트리거 그 자체**다 — 빼면 마운트 때 한 번만
  // 돌고, 리뷰를 바꿔도 옛 스냅샷 선택이 그대로 남는다. 제안대로 고치면 버그다.
  // biome-ignore lint/correctness/useExhaustiveDependencies: 의존성이 리셋 트리거다
  useEffect(() => {
    setSnapshotId(undefined)
  }, [detail?.id])
  useEffect(() => {
    if (patchId === undefined) {
      setStack(undefined)
      return
    }
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = (): void => {
      void client
        .stack(patchId)
        .then((s) => {
          if (!live) return
          setStack(s)
          // **레이어는 열 때 만든다.** 아직이면 다 될 때까지 다시 읽는다.
          if (s.origin === 'deferred') timer = setTimeout(load, 10_000)
        })
        .catch(() => {
          // 404 가 정상이다. 오류 배너를 띄우면 없는 문제를 보여주게 된다.
          if (live) setStack(undefined)
        })
    }
    load()
    return () => {
      live = false
      if (timer !== undefined) clearTimeout(timer)
    }
  }, [patchId])

  // 읽음 목록. 리포가 바뀌면 다시 읽는다.
  useEffect(() => {
    if (repoId === undefined) return
    let live = true
    void client
      .readSet(repoId)
      .then((r) => {
        if (live) setReadSet(new Set(r.read))
      })
      .catch(() => {
        // 읽음 추적이 안 되는 것은 화면 전체의 실패가 아니다.
        if (live) setReadSet(new Set())
      })
    return () => {
      live = false
    }
  }, [repoId])

  // 선택된 finding 의 blame. **없으면 표시하지 않는다** — 커밋 안 된 줄에는 없다.
  useEffect(() => {
    if (selected === undefined || repoId === undefined) {
      setBlame(undefined)
      return
    }
    let live = true
    void client
      .blame(repoId, selected.file, selected.lineStart, selected.lineStart)
      .then((r) => {
        const first = r.lines[0]
        if (live)
          setBlame(first === undefined ? undefined : { author: first.author, sha: first.sha })
      })
      .catch(() => {
        if (live) setBlame(undefined)
      })
    return () => {
      live = false
    }
  }, [selected, repoId])

  const filtered =
    route.severity !== undefined || route.hideResolved === true || route.hideOutdated === true

  // 포커스 모드는 **레일 토글의 합이 아니라 별도 상태다.** 포커스를 풀면
  // 사용자가 직접 접어 둔 배치로 돌아와야 한다.
  const hideLeft = focus || !leftRail
  const hideRight = focus || !rightPanel

  const searchSources = useMemo(
    () => ({
      findings: entries.map((e) => e.finding),
      stack,
      learnings: learnings.learnings,
      runs: reviews,
    }),
    [entries, stack, learnings.learnings, reviews],
  )

  /**
   * 명령 하나의 유일한 구현. 키보드도 팔레트도 여기로 온다.
   *
   * **`default` 가 `never` 를 받는다.** `Command` 에 항목을 더하고 여기 case 를
   * 빼먹으면 컴파일이 깨진다 — 팔레트에 적혀 있는데 눌러도 아무 일이 없는
   * 명령이 다시 생기지 않게 하는 장치다.
   */
  const runCommand = (cmd: Command): void => {
    const cur = routeRef.current
    switch (cmd) {
      case 'palette':
        setPaletteOpen((v) => !v)
        break
      case 'search':
        setSearchOpen(true)
        break
      case 'toggleUnified':
        setUnified((v) => !v)
        break
      case 'toggleLeftRail':
        setLeftRail((v) => !v)
        break
      case 'toggleRightPanel':
        setRightPanel((v) => !v)
        break
      case 'focusMode':
        // **양 레일과 컨텍스트를 한 번에 숨긴다.** 개별 토글의 합이 아니라
        // 별도 상태다 — 포커스를 풀면 원래 배치로 돌아와야 한다.
        setFocus((v) => !v)
        break
      case 'openProvider':
        // **없으면 아무 데도 열지 않는다.** 로컬 리뷰에는 PR 이 없다.
        if (detail?.prUrl !== undefined) window.open(detail.prUrl, '_blank', 'noopener')
        break
      case 'nextLayer':
      case 'prevLayer': {
        // 스택이 없으면 조용히 넘긴다 — 아무 일도 안 일어나는 것이 엉뚱한
        // 화면으로 뛰는 것보다 낫다.
        const layers = stack?.stack.layers
        if (layers === undefined || layers.length === 0) break
        // **번호가 1..n 이라고 가정하지 않는다.** 레이어가 합쳐지거나 빠지면
        // 번호에 구멍이 생기고 `번호 + 1` 은 없는 레이어를 가리킨다.
        const at = layers.findIndex((l) => l.number === stackLayer)
        const i = Math.max(
          0,
          Math.min(layers.length - 1, (at < 0 ? 0 : at) + (cmd === 'nextLayer' ? 1 : -1)),
        )
        const picked = layers[i]
        if (picked === undefined) break
        setStackLayer(picked.number)
        // 골랐으면 **보여 준다.** 접힌 패널 안에서 선택만 움직이면 키를 눌러도
        // 화면이 그대로다.
        setStackView('layer')
        setShowStack(true)
        break
      }
      case 'nextFile':
      case 'prevFile': {
        setActiveFile(stepFile(filePaths, activeFile, cmd === 'nextFile' ? 1 : -1))
        break
      }
      case 'filesTab':
        // 중앙을 변경(diff)으로 되돌린다. 스택은 그 위를 덮는 패널이다.
        setShowStack(false)
        break
      case 'diagramsTab':
        if (stack === undefined) break
        setStackView('architecture')
        setShowStack(true)
        break
      case 'next':
      case 'prev': {
        const id = move(ids, cur.findingId, cmd === 'next' ? 1 : -1)
        setRouteAndHash(id === undefined ? cur : { ...cur, findingId: id })
        break
      }
      case 'open': {
        const id = cur.findingId ?? ids[0]
        if (id !== undefined) setRouteAndHash({ ...cur, findingId: id })
        break
      }
      case 'close': {
        // 위에 떠 있는 것부터 닫는다. 아래 것까지 한꺼번에 닫으면 사용자가
        // 보던 화면이 두 단계 뒤로 간다.
        if (searchOpen) {
          setSearchOpen(false)
          break
        }
        if (paletteOpen) {
          setPaletteOpen(false)
          break
        }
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
      default: {
        const unhandled: never = cmd
        throw new Error(`처리하지 않은 명령: ${String(unhandled)}`)
      }
    }
  }
  runRef.current = runCommand

  return (
    <div className={`app${focus ? ' focus' : ''}${unified ? '' : ' split'}`}>
      <Palette open={paletteOpen} onRun={runCommand} onClose={() => setPaletteOpen(false)} />
      <Search
        open={searchOpen}
        sources={searchSources}
        onPick={(hit) => {
          // **찾은 것으로 실제로 데려간다.** 검색이 목록만 보여주고 끝나면
          // 사용자가 스크롤해서 다시 찾아야 한다.
          if (hit.source === 'findings') setRouteAndHash({ ...routeRef.current, findingId: hit.id })
          if (hit.source === 'runs') setRouteAndHash({ reviewId: Number(hit.id) })
          if (hit.source === 'layers' || hit.source === 'files') setShowStack(true)
          if (hit.source === 'learnings') setShowSettings(true)
        }}
        onClose={() => setSearchOpen(false)}
      />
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
        reviews={reviews}
        {...(route.reviewId !== undefined ? { reviewId: route.reviewId } : {})}
        onReview={(id) => setRouteAndHash({ reviewId: id })}
        settingsOpen={showSettings}
        onSettings={() => setShowSettings((v) => !v)}
      />

      {!hideLeft && (
        <Files
          diff={diff}
          findings={entries.map((e) => e.finding)}
          {...(activeFile !== undefined ? { selected: activeFile } : {})}
          onSelect={setActiveFile}
        />
      )}

      <main
        className={
          detail !== undefined && !showSettings && !hideRight ? 'main with-detail' : 'main'
        }
      >
        <div className="center">
          {/* 빌드 불일치는 **리뷰 상태보다 먼저** 알려야 한다. 아래 내용이
              전부 옛 코드의 결과일 수 있기 때문이다.
              `.main` 은 그리드라 여기 밖에 두면 배너가 행 하나를 통째로
              늘려 잡는다 — 공간 먹는 것을 고치면서 더 먹는 것을 넣게 된다. */}
          <StaleBuildBanner stale={session?.buildStale} />
          {error !== undefined && (
            <div className="error" role="alert">
              {error}
            </div>
          )}

          {showSettings && (
            <Orgs
              orgs={orgs.orgs}
              watching={orgs.watching}
              running={orgs.running}
              busy={orgBusy}
              onToggle={(org, enabled) => void orgAction(() => client.saveOrg({ org, enabled }))}
              onFailOn={(org, failOn) => void orgAction(() => client.saveOrg({ org, failOn }))}
              onAdd={(org) => void orgAction(() => client.saveOrg({ org }))}
              onRemove={(org) => void orgAction(() => client.removeOrg(org))}
            />
          )}

          {showSettings && config !== undefined && <Config data={config} />}

          {showSettings && (
            <Learnings
              learnings={learnings.learnings}
              stats={learnings.stats}
              filter={learningFilter}
              busy={orgBusy}
              onFilter={setLearningFilter}
              onEdit={(id, text) => void learningAction(() => client.updateLearning(id, { text }))}
              onDelete={(id) => void learningAction(() => client.deleteLearning(id))}
              onStatus={(id, status) =>
                void learningAction(() => client.updateLearning(id, { status }))
              }
              onPurge={(confirm) =>
                void learningAction(() =>
                  client.purgeLearnings({
                    confirm,
                    ...(repoId !== undefined ? { repoId } : {}),
                  }),
                )
              }
            />
          )}

          {detail === undefined ? (
            <div className="empty">
              <div className="empty-title">리뷰를 고르라</div>
              <div>왼쪽 목록에서 런을 선택하면 결과가 여기 나온다.</div>
            </div>
          ) : (
            <>
              <Banner status={detail.status} statusDetail={detail.statusDetail} />
              {/* 리뷰가 바뀌면 판정 카드를 다시 만든다 — 접힘 상태는 그 판정에
                  딸린 것이고, blocked 를 보다 ready 로 넘어갔는데 펼침이
                  남아 있으면 없는 근거를 펼쳐 놓고 있는 셈이다 */}
              <Readiness
                key={detail.id}
                readiness={detail.readiness}
                {...(stack !== undefined
                  ? {
                      trailing: (
                        <button
                          type="button"
                          className="chip stack-toggle"
                          aria-pressed={showStack}
                          title={`Change Stack · 레이어 ${stack.stack.layers.length}개`}
                          onClick={() => setShowStack((v) => !v)}
                        >
                          스택 L{stack.stack.layers.length}
                          {stack.origin !== 'generated' ? ' ⚠️' : ''}
                        </button>
                      ),
                    }
                  : {})}
              />
              {stack !== undefined && showStack && (
                <Stack
                  data={stack}
                  snapshots={snapshots}
                  onSnapshot={setSnapshotId}
                  view={stackView}
                  layerNo={stackLayer}
                  onView={setStackView}
                  onLayer={setStackLayer}
                />
              )}
              <Changes
                diff={diff}
                {...(unified ? {} : { split: true })}
                findings={entries.map((e) => e.finding)}
                {...(route.findingId !== undefined ? { selectedId: route.findingId } : {})}
                onSelect={(id) => setRouteAndHash({ ...route, findingId: id })}
                {...(repoId !== undefined
                  ? {
                      loadFile: async (path: string) => (await client.repoFile(repoId, path)).lines,
                      onPeek: (symbol: string) => {
                        setPeek({ symbol })
                        void client
                          .repoPeek(repoId, symbol)
                          .then((result) => setPeek({ symbol, result }))
                          .catch(() =>
                            // **조용히 닫지 않는다.** 실패와 "못 찾음"은 다르다.
                            setPeek({
                              symbol,
                              result: {
                                hits: [],
                                approximate: true,
                                note: '정의를 찾는 요청이 실패했다',
                              },
                            }),
                          )
                      },
                    }
                  : {})}
                {...(activeFile !== undefined ? { onlyPath: activeFile } : {})}
              />
              <Peek
                {...(peek !== undefined ? { symbol: peek.symbol } : {})}
                {...(peek?.result !== undefined ? { result: peek.result } : {})}
                onClose={() => setPeek(undefined)}
              />
              <Filters
                buckets={detail.buckets}
                total={detail.total}
                visible={detail.visible}
                severity={route.severity}
                hideResolved={route.hideResolved === true}
                hideOutdated={route.hideOutdated === true}
                // 스냅샷 비교(P16)가 오기 전까지 걸러낼 값이 없다.
                snapshotsReady={false}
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
            </>
          )}
        </div>

        {detail !== undefined && !showSettings && !hideRight && selected === undefined && (
          /**
           * 우측 패널 = **리뷰 컨텍스트** (CodeRabbit 의 Summaries/Comments 자리).
           *
           * 지적 목록을 코드 옆에 둔다. 예전에는 중앙에 코드 아래로 쌓여 있어서,
           * `a.yml:9` 지적을 읽고 그 코드를 보려면 위로 스크롤해야 했다.
           */
          <aside className="context" aria-label="리뷰 컨텍스트">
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
              <>
                <Triage
                  triaged={detail.triage}
                  selectedId={route.findingId}
                  onSelect={(id) => setRouteAndHash({ ...route, findingId: id })}
                />
                {/* 보류는 목록 아래에 접어 둔다. 게시된 지적과 같은 무게로
                    읽히면 게이트를 둔 뜻이 없어진다. */}
                <Held
                  held={detail.held ?? []}
                  selectedId={route.findingId}
                  onSelect={(id) => setRouteAndHash({ ...route, findingId: id })}
                />
              </>
            )}
          </aside>
        )}

        {selected !== undefined && !hideRight && (
          <Detail
            finding={selected}
            dismissing={dismissing}
            {...(unified ? {} : { split: true })}
            {...(blame !== undefined ? { blame } : {})}
            read={readSet.has(selected.id)}
            onRead={(next) => {
              if (repoId === undefined) return
              // 낙관적으로 먼저 바꾼다. 체크박스가 왕복을 기다리면 눌렀는지
              // 모르겠는 상태가 생긴다.
              setReadSet((prev) => {
                const s = new Set(prev)
                if (next) s.add(selected.id)
                else s.delete(selected.id)
                return s
              })
              void client.markRead(repoId, [selected.id], next).catch(fail)
            }}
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
