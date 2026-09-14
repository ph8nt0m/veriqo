import type { ViewStatus } from './types'
import { producedFindings, RUN_STATUS_LABEL } from './vocab'

/**
 * 상태 배너 — 대시보드에서 **가장 중요한 한 조각**이다.
 *
 * `success` 가 아닌 런은 findings 를 생산하지 않는다. 그때 화면이 비어 있는 것은
 * "결함이 없다"가 아니라 "아무것도 말해주지 않았다"다. 이 구분을 UI 가 흐리면
 * 사용자가 조용한 화면을 좋은 소식으로 읽는다 — 리뷰 도구의 가장 위험한 실패
 * 양식이다 (ADR-0020).
 *
 * 그래서 배너는 **숨길 수 없고**, 목록의 상태 점 하나로 대체하지 않는다.
 */

export type BannerTone = 'bad' | 'warn' | 'muted' | 'busy'

export type Banner = {
  tone: BannerTone
  /** 무슨 일이 있었나 */
  title: string
  /** 이 화면을 어떻게 읽어야 하나 */
  body: string
  /** 상태 부연. 데몬이 준 원문 */
  detail?: string
}

const NOT_GOOD_NEWS = '결함이 없다는 뜻이 아니다 — 이 리뷰는 아무것도 말해주지 않았다.'

const BANNER: Record<
  Exclude<ViewStatus, 'success'>,
  { tone: BannerTone; title: string; body: string }
> = {
  running: {
    tone: 'busy',
    title: '리뷰가 진행 중이다',
    body: '지금 보이는 것은 최종 결과가 아니다. 끝나면 자동으로 갱신된다.',
  },
  error: {
    tone: 'bad',
    title: '리뷰가 오류로 끝났다',
    body: NOT_GOOD_NEWS,
  },
  rate_limited: {
    tone: 'warn',
    title: '한도에 걸려 리뷰가 중단됐다',
    body: `${NOT_GOOD_NEWS} 한도가 풀린 뒤 다시 실행하라.`,
  },
  cancelled: {
    tone: 'muted',
    title: '리뷰가 취소됐다',
    body: NOT_GOOD_NEWS,
  },
  skipped: {
    tone: 'muted',
    title: '리뷰를 건너뛰었다',
    body: `${NOT_GOOD_NEWS} 건너뛴 이유를 확인하라.`,
  },
}

/**
 * 이 런에 배너가 필요한가. `success` 면 `undefined` — 그때만 화면을 그대로 믿는다.
 */
export function statusBanner(
  status: ViewStatus,
  /**
   * `null` 도 받는다. 데몬은 없는 값의 키를 빼지만, 여기는 네트워크 경계이므로
   * 빈 값이 들어오는 경우를 스스로 막는다 — 실측에서 `null` 이 통과해 배너
   * 아래에 빈 상자가 떴다.
   */
  statusDetail?: string | null,
): Banner | undefined {
  if (producedFindings(status)) return undefined
  const b = BANNER[status as Exclude<ViewStatus, 'success'>]
  const hasDetail = statusDetail !== undefined && statusDetail !== null && statusDetail !== ''
  return { ...b, ...(hasDetail ? { detail: statusDetail } : {}) }
}

/**
 * 빈 화면에 붙일 문구. **상태에 따라 다른 말을 해야 한다.**
 *
 * 같은 "결과 없음" 화면이 성공이면 좋은 소식이고 실패면 정보 부재다.
 * 하나의 문구로 덮으면 그 구분이 사라진다.
 */
export function emptyMessage(input: {
  status: ViewStatus
  /** 필터 전 전체 finding 수 */
  total: number
  /** 필터가 걸려 있나 */
  filtered: boolean
}): { title: string; body: string } {
  if (!producedFindings(input.status)) {
    return {
      title: `결과가 없다 — 리뷰가 ${RUN_STATUS_LABEL[input.status]} 상태다`,
      body: '결함이 없는 것이 아니라 확인되지 않았다. 위의 배너를 읽으라.',
    }
  }
  if (input.total > 0 && input.filtered) {
    return {
      title: '필터가 전부 걸러냈다',
      body: `이 리뷰에는 finding 이 ${input.total}개 있다. 필터를 지우면 보인다.`,
    }
  }
  return {
    title: '게시 기준을 넘은 결함이 없다',
    body: '리뷰는 정상적으로 끝났다. 보류된 항목은 게이트 기준 아래에 있다.',
  }
}
