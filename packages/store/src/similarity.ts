/**
 * 유사도 검색 (ADR-0008 · ADR-0019).
 *
 * **이것은 어휘 유사도이지 의미 유사도가 아니다.** 그 차이를 이름과 문서에
 * 정확히 적는 것이 중요하다 — CodeRabbit 은 임베딩 모델로 의미 유사도를
 * 하지만, 우리는 그러려면 로컬 도구에 임베딩 모델을 번들해야 하고 그것은
 * 사용자가 결정할 문제다 (ADR-0001 은 이미 설치된 `claude` CLI 만 부른다는
 * 원칙이고, 그 CLI 는 임베딩 API 를 노출하지 않는다).
 *
 * BM25 는 그 대신 쓸 수 있는 것 중 정직한 선택이다:
 * - 의존성이 없고 오프라인에서 돈다
 * - 결정론적이다 — 같은 코퍼스에 같은 질의면 같은 순위
 * - **원본으로 역변환되지 않는다** (문서가 벡터 표현에 요구한 성질)
 *
 * 못 하는 것: `error reporting` 으로 `exception`·`try-catch` 를 찾는 일.
 * 어휘가 겹치지 않으면 못 찾는다. 이 한계를 숨기지 않는다.
 */

/** BM25 파라미터. 문서 길이 정규화(b)와 빈도 포화(k1) */
const K1 = 1.2
const B = 0.75

/**
 * 토큰화.
 *
 * **CJK 를 bigram 으로 자른다.** 한국어·중국어·일본어는 공백으로 단어가
 * 나뉘지 않아서, 공백 분리만 쓰면 한 문장이 토큰 하나가 되고 유사도가
 * 전부 0 이 된다.
 */
export function tokenize(text: string): string[] {
  const out: string[] = []
  // 라틴·숫자는 단어 단위, CJK 는 인접 2글자(bigram).
  const words = text.toLowerCase().match(/[a-z0-9_]+|[ㄱ-힝一-鿿぀-ヿ]+/g)
  if (words === null) return out
  for (const w of words) {
    if (/^[a-z0-9_]+$/.test(w)) {
      out.push(w)
      continue
    }
    // CJK 덩어리는 **bigram 으로만** 자른다.
    //
    // 처음엔 글자와 bigram 을 둘 다 넣었는데, 한국어 조사·어미가 한 글자라
    // (`이`·`다`·`의`·`을`) 거의 모든 문서에 나타난다. 코퍼스가 작으면 IDF 로
    // 눌리지 않아서, 어휘가 전혀 안 겹치는 이슈까지 유사로 올라왔다 —
    // 실측에서 "문서 오탈자 수정"이 "세션 토큰 비교"의 중복 후보가 됐다.
    //
    // 한 글자짜리 덩어리는 bigram 을 못 만드므로 그때만 글자를 쓴다.
    if (w.length === 1) {
      out.push(w)
      continue
    }
    for (let i = 0; i + 1 < w.length; i += 1) out.push(w.slice(i, i + 2))
  }
  return out
}

export type Doc = { id: string; text: string }

export type Index = {
  /** 문서별 토큰 빈도 */
  docs: Array<{ id: string; tf: Map<string, number>; length: number }>
  /** 토큰이 나타난 문서 수 */
  df: Map<string, number>
  avgLength: number
}

export function buildIndex(docs: readonly Doc[]): Index {
  const built: Index['docs'] = []
  const df = new Map<string, number>()
  let total = 0

  for (const d of docs) {
    const tokens = tokenize(d.text)
    const tf = new Map<string, number>()
    for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + 1)
    for (const t of tf.keys()) df.set(t, (df.get(t) ?? 0) + 1)
    built.push({ id: d.id, tf, length: tokens.length })
    total += tokens.length
  }

  return { docs: built, df, avgLength: built.length === 0 ? 0 : total / built.length }
}

export type Hit = { id: string; score: number }

/**
 * BM25 검색.
 *
 * **점수를 그대로 돌려준다.** 0~1 로 정규화하지 않는 이유: BM25 점수는
 * 코퍼스에 따라 범위가 달라서, 정규화하면 "0.8 이면 비슷하다" 같은 절대
 * 해석이 생기는데 그것이 성립하지 않는다. 호출자는 **순위**만 믿어야 한다.
 */
export function search(index: Index, query: string, limit = 10): Hit[] {
  const qTokens = [...new Set(tokenize(query))]
  if (qTokens.length === 0 || index.docs.length === 0) return []
  const n = index.docs.length

  const hits: Hit[] = []
  for (const d of index.docs) {
    let score = 0
    for (const t of qTokens) {
      const f = d.tf.get(t)
      if (f === undefined) continue
      const df = index.df.get(t) ?? 0
      // IDF. `+ 0.5` 는 df 가 n 에 가까울 때 음수가 되는 것을 막는다.
      const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5))
      const norm = f * (K1 + 1)
      const denom = f + K1 * (1 - B + (B * d.length) / (index.avgLength || 1))
      score += idf * (norm / denom)
    }
    if (score > 0) hits.push({ id: d.id, score })
  }

  // 점수 내림차순, 동점은 id 로 잘라 결정론을 지킨다.
  hits.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1))
  return hits.slice(0, limit)
}

/**
 * 중복 후보 임계.
 *
 * **절대 임계를 쓰지 않는다.** 1등 점수 대비 비율로 본다 — 코퍼스마다 점수
 * 범위가 다르므로 고정값은 어떤 리포에서는 전부 중복, 다른 리포에서는
 * 전부 무관이 된다.
 */
export const DUPLICATE_RATIO = 0.75

/**
 * 상위 결과를 중복 후보와 관련 항목으로 나눈다.
 *
 * 1등의 `DUPLICATE_RATIO` 이상이면 중복 후보다. **1등이 항상 중복은
 * 아니다** — 아무것도 안 비슷해도 1등은 있기 때문에, 최소 점수도 본다.
 */
export function partitionHits(
  hits: readonly Hit[],
  minScore = 1,
): { duplicates: Hit[]; related: Hit[] } {
  const top = hits[0]
  if (top === undefined || top.score < minScore) return { duplicates: [], related: [...hits] }
  const cut = top.score * DUPLICATE_RATIO
  return {
    duplicates: hits.filter((h) => h.score >= cut),
    related: hits.filter((h) => h.score < cut),
  }
}
