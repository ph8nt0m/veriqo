import type { Effort, Severity, ViewStatus } from './types'

/**
 * 표시 포맷. **순수 함수만 둔다** — 이 파일의 판단이 화면의 의미를 정하므로
 * 컴포넌트에 섞으면 테스트할 수 없다.
 */

/** severity → CSS 토큰 이름. 이모지를 아이콘으로 쓰지 않는다 */
export const SEVERITY_TONE: Record<Severity, string> = {
  critical: 'critical',
  major: 'major',
  minor: 'minor',
  trivial: 'trivial',
  info: 'info',
  none: 'info',
}

export const SEVERITY_LABEL: Record<Severity, string> = {
  critical: 'critical',
  major: 'major',
  minor: 'minor',
  trivial: 'trivial',
  info: 'info',
  none: '미할당',
}

/**
 * 밴드 → 톤. **Ready 만 초록이다.**
 *
 * Caution 을 초록 계열로 칠하면 "머지해도 된다"로 읽힌다. 밴드 4개를 2색으로
 * 줄이는 순간 판정이 이진으로 무너진다.
 */
export const BAND_TONE = {
  Ready: 'ready',
  Caution: 'caution',
  Risky: 'risky',
  Blocked: 'blocked',
} as const

/**
 * confidence 설명. **변경이 아니라 주장을 수식한다.**
 *
 * low-confidence "Ready" 는 "괜찮다"가 아니라 "판단할 근거를 충분히 보지
 * 못했다"이고 증거의 부재로 취급해야 한다 (research/04 §change-stack).
 */
export const CONFIDENCE_NOTE = {
  high: '판정 근거를 충분히 봤다',
  medium: '근거가 일부 빠졌다 — 판정을 그대로 믿지 말라',
  low: '판단할 근거를 충분히 보지 못했다 — 증거의 부재로 읽으라',
} as const

/** 1센트 미만도 0 으로 만들지 않는다 — 총합이 실제 지출과 벌어지면 안 된다 */
export function formatCost(usd: number): string {
  if (!Number.isFinite(usd) || usd <= 0) return '$0'
  if (usd < 0.01) return `$${usd.toFixed(4)}`
  if (usd < 1) return `$${usd.toFixed(3)}`
  return `$${usd.toFixed(2)}`
}

export function formatDuration(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return '—'
  if (ms < 1000) return `${Math.round(ms)}ms`
  const s = ms / 1000
  if (s < 60) return `${s.toFixed(1)}s`
  // **먼저 반올림하고 나눈다.** 분을 자른 뒤 나머지를 반올림하면 둘이 서로를
  // 보정하지 않아 `1m 60s` 같은 없는 시각이 나온다 (119.6초가 그렇다).
  const total = Math.round(s)
  const m = Math.floor(total / 60)
  const rem = total % 60
  return `${m}m ${String(rem).padStart(2, '0')}s`
}

/**
 * 상대 시각. **미래 시각도 처리한다** — 시계 차이나 잘못된 행이 `NaN전`으로
 * 표시되면 사용자가 데이터를 의심한다.
 */
export function formatRelative(epochSeconds: number, now = Date.now()): string {
  if (!Number.isFinite(epochSeconds) || epochSeconds <= 0) return '—'
  const diff = Math.round(now / 1000 - epochSeconds)
  if (diff < 0) return '방금'
  if (diff < 60) return `${diff}초 전`
  if (diff < 3600) return `${Math.floor(diff / 60)}분 전`
  if (diff < 86400) return `${Math.floor(diff / 3600)}시간 전`
  if (diff < 86400 * 30) return `${Math.floor(diff / 86400)}일 전`
  return new Date(epochSeconds * 1000).toISOString().slice(0, 10)
}

/**
 * 긴 경로를 줄인다. **파일명은 절대 자르지 않는다** — 왼쪽을 버리고 오른쪽을 남긴다.
 */
export function shortenPath(path: string, max = 44): string {
  if (path.length <= max) return path
  const parts = path.split('/')
  const file = parts.at(-1) ?? path
  if (file.length >= max - 1) return `…${file.slice(-(max - 1))}`
  let out = file
  for (let i = parts.length - 2; i >= 0; i -= 1) {
    const next = `${parts[i] ?? ''}/${out}`
    if (next.length + 1 > max) return `…/${out}`
    out = next
  }
  return out
}

/** effort × reward 2×2 의 사람이 읽는 이름. severity 사다리가 아니다 */
export function effortText(e: Effort): string {
  if (e.effort === 'low' && e.reward === 'high') return 'quick win'
  if (e.effort === 'high' && e.reward === 'high') return 'heavy lift'
  if (e.effort === 'low' && e.reward === 'low') return 'low-value fix'
  return 'poor tradeoff'
}

/** 0..1 confidence → 백분율 문자열 */
export function percent(v: number): string {
  if (!Number.isFinite(v)) return '—'
  return `${Math.round(Math.max(0, Math.min(1, v)) * 100)}%`
}

/** 상태 → 점 색 토큰 */
export const STATUS_TONE: Record<ViewStatus, string> = {
  success: 'ok',
  running: 'busy',
  skipped: 'muted',
  error: 'bad',
  rate_limited: 'warn',
  cancelled: 'muted',
}
