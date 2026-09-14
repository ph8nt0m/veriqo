import { useEffect, useRef, useState } from 'react'
import type { ProgressLine } from './types'

/**
 * 데몬의 진행 상황 SSE 를 붙인다.
 *
 * 리뷰는 분 단위로 돈다. 그 사이 화면이 아무 말도 하지 않으면 사용자가 도구가
 * 멈췄다고 생각한다 — **진행률은 장식이 아니라 신뢰의 조건이다.**
 *
 * `EventSource` 는 끊기면 자동 재연결한다. 데몬을 재시작해도 화면이 되살아나야
 * 하므로 그 기본 동작을 그대로 쓴다.
 */
export type EventsState = {
  /** 마지막 진행 줄. 헤더에 그대로 렌더한다 */
  line: string | undefined
  /** 데몬에 붙어 있나 */
  connected: boolean
  /** 리뷰가 끝난 횟수. 이 값이 바뀌면 화면을 다시 읽는다 */
  doneTick: number
}

export function useEvents(base = ''): EventsState {
  const [line, setLine] = useState<string | undefined>(undefined)
  const [connected, setConnected] = useState(false)
  const [doneTick, setDoneTick] = useState(0)
  // StrictMode 가 effect 를 두 번 돌린다. 정리에서 확실히 닫아야 구독이 새지 않는다.
  const esRef = useRef<EventSource | undefined>(undefined)

  useEffect(() => {
    const es = new EventSource(`${base}/api/events`)
    esRef.current = es

    es.addEventListener('ready', () => setConnected(true))
    es.addEventListener('progress', (e) => {
      setLine(formatProgress((e as MessageEvent<string>).data))
    })
    es.addEventListener('done', () => {
      setLine(undefined)
      setDoneTick((n) => n + 1)
    })
    es.addEventListener('error', (e) => {
      // `error` 는 두 가지다: 데몬이 보낸 리뷰 실패, 그리고 연결 끊김.
      // 데이터가 있으면 전자다 — 연결 상태를 잘못 내리지 않는다.
      const data = (e as MessageEvent<string | undefined>).data
      if (typeof data === 'string' && data !== '') {
        setLine(formatProgress(data))
        setDoneTick((n) => n + 1)
        return
      }
      setConnected(false)
    })

    return () => {
      es.close()
      esRef.current = undefined
    }
  }, [base])

  return { line, connected, doneTick }
}

/** 진행 이벤트를 한 줄로. `daemon-command.ts` 의 터미널 포맷과 같은 어휘를 쓴다 */
export function formatProgress(raw: string): string | undefined {
  let e: ProgressLine
  try {
    e = JSON.parse(raw) as ProgressLine
  } catch {
    // 깨진 이벤트는 버린다 — 진행률 표시가 화면을 막으면 안 된다.
    return undefined
  }
  const kind = typeof e.kind === 'string' ? e.kind : ''
  switch (kind) {
    case 'dimension_start':
      return `${String(e.dimension)} 시작`
    case 'dimension_done':
      return `${String(e.dimension)} 완료 — finding ${String(e.findings)}개`
    case 'verify_done':
      return `검증 ${String(e.verdict)}`
    case 'gated':
      return `게이트: ${String(e.posted)}개 게시, ${String(e.held)}개 보류`
    case 'skipped':
      return `건너뜀: ${String(e.reason)}`
    case 'analysis_done':
      // `ran` 은 도구 이름 배열이다. 그대로 문자열로 바꾸면 개수 자리에
      // `tsc,biome,eslint` 가 찍혀 진단 수가 화면 밖으로 밀려난다.
      return `정적분석 ${Array.isArray(e.ran) ? e.ran.length : 0}종 — 진단 ${String(e.diagnostics)}개`
    case 'merged':
      return `차원 간 중복 ${String(e.count)}개 접음`
    default:
      if (typeof e.message === 'string') return e.message
      return kind === '' ? undefined : kind
  }
}
