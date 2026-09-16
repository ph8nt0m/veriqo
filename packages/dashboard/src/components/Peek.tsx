import type { JSX } from 'react'
import { shortenPath } from '../format'
import type { PeekResult } from '../types'

/**
 * Code Peek — 심볼이 선언된 곳 후보 (ADR-0020 티어 B).
 *
 * **"정의로 이동"이 아니다.** 데몬이 `git grep` 으로 찾으므로 같은 이름의 다른
 * 심볼이 섞이고, 못 찾을 수도 있다. LSP 를 끌어오지 않는다는 것이 ADR-0020 의
 * 선택이고, 그 대가를 화면에 적는다 — 근사를 정답처럼 보여 주면 사용자가
 * 잘못된 파일을 읽는다.
 */
export function Peek({
  symbol,
  result,
  onClose,
}: {
  symbol?: string | undefined
  result?: PeekResult | undefined
  onClose: () => void
}): JSX.Element | null {
  if (symbol === undefined) return null
  return (
    <aside className="peek" aria-label={`${symbol} 선언 후보`}>
      <header className="peek-head">
        <span className="peek-symbol mono">{symbol}</span>
        <button type="button" className="peek-close" onClick={onClose} aria-label="닫기">
          ×
        </button>
      </header>
      {result === undefined ? (
        <div className="more">찾는 중…</div>
      ) : result.hits.length === 0 ? (
        // **빈 목록을 "없다"로 쓰지 않는다.** 찾는 방법의 한계일 수 있다.
        <div className="more">{result.note}</div>
      ) : (
        <>
          <ul className="peek-list">
            {result.hits.map((h) => (
              <li key={`${h.path}:${h.line}`}>
                <span className="peek-where mono">
                  {shortenPath(h.path)}:{h.line}
                </span>
                <code className="peek-text">{h.text}</code>
              </li>
            ))}
          </ul>
          <div className="more">{result.note}</div>
        </>
      )}
    </aside>
  )
}

/**
 * 더블클릭으로 고른 단어가 심볼로 볼 만한가.
 *
 * 브라우저가 단어 경계로 잘라 주지만 **공백·구두점이 섞여 올 수 있고**,
 * 숫자나 키워드도 온다. 데몬의 검사와 같은 모양을 쓴다 — 여기서 거르지 않으면
 * 400 이 돌아오고 그것은 사용자 눈에 "아무 일도 안 일어남"으로 보인다.
 */
export function symbolFromSelection(raw: string): string | undefined {
  const s = raw.trim()
  if (!/^[A-Za-z_$][\w$]*$/.test(s)) return undefined
  // 한두 글자는 후보가 너무 많아 쓸모가 없다.
  if (s.length < 3) return undefined
  if (KEYWORDS.has(s)) return undefined
  return s
}

/** 선언 키워드 자체를 찾으면 파일 전체가 걸린다 */
const KEYWORDS = new Set([
  'const',
  'let',
  'var',
  'function',
  'class',
  'type',
  'interface',
  'enum',
  'return',
  'import',
  'export',
  'from',
  'def',
  'fn',
  'struct',
  'for',
  'while',
  'if',
  'else',
  'new',
  'this',
  'await',
  'async',
])
