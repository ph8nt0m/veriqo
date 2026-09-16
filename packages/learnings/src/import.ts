import { normalizeFilePattern, sanitizeLearningText } from './record.js'

/**
 * 파일·CSV 임포트 (ADR-0008 생성 경로 ②③).
 *
 * `@veriqo add a learning using docs/coding-standards.md`
 * `@veriqo import file rules.csv as Learnings data`
 *
 * **한 줄이 한 규약이다.** 문서를 통째로 하나의 learning 으로 넣으면 리뷰
 * 프롬프트가 부풀고 어느 줄이 걸렸는지 알 수 없다.
 */

export type ImportedLearning = {
  text: string
  filePattern?: string
  masked: string[]
}

export type ImportResult = {
  learnings: ImportedLearning[]
  /** 건너뛴 줄과 이유. **조용히 버리지 않는다** */
  skipped: Array<{ line: number; reason: string }>
}

/** 너무 짧은 줄은 규약이 아니다 */
const MIN_LEARNING_LENGTH = 8
/** 한 줄이 이보다 길면 문단이다 — 규약 하나로 보기 어렵다 */
const MAX_LEARNING_LENGTH = 500
/** 한 번에 받는 최대 개수. 실수로 큰 파일을 넣는 것을 막는다 */
export const MAX_IMPORT_LEARNINGS = 200

/**
 * 마크다운·플레인 텍스트에서 규약을 뽑는다.
 *
 * 글머리표(`-`·`*`·`1.`)와 그냥 줄을 모두 받는다. 제목(`#`)·코드 펜스·빈 줄은
 * 건너뛴다 — 제목은 규약이 아니고, 코드 블록 안의 줄은 예시다.
 */
export function parseLearningFile(content: string): ImportResult {
  const learnings: ImportedLearning[] = []
  const skipped: ImportResult['skipped'] = []
  let inFence = false

  const lines = content.split('\n')
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i] ?? ''
    const line = raw.trim()

    if (/^```/.test(line)) {
      inFence = !inFence
      continue
    }
    if (inFence || line === '') continue
    if (/^#{1,6}\s/.test(line)) continue
    // 표 구분선·수평선
    if (/^[|:\-\s]+$/.test(line)) continue

    const text = line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '').trim()
    if (text.length < MIN_LEARNING_LENGTH) {
      skipped.push({ line: i + 1, reason: '너무 짧아 규약으로 보기 어렵다' })
      continue
    }
    if (text.length > MAX_LEARNING_LENGTH) {
      skipped.push({ line: i + 1, reason: `${MAX_LEARNING_LENGTH}자를 넘는다 — 문단은 나눠라` })
      continue
    }
    if (learnings.length >= MAX_IMPORT_LEARNINGS) {
      skipped.push({ line: i + 1, reason: `한 번에 ${MAX_IMPORT_LEARNINGS}개까지만 받는다` })
      continue
    }
    const s = sanitizeLearningText(text)
    learnings.push({ text: s.text, masked: s.masked })
  }

  return { learnings, skipped }
}

/**
 * CSV 임포트.
 *
 * 헤더가 있으면 `text`(또는 `learning`)·`path`(또는 `file`·`file_pattern`)
 * 열을 찾는다. 없으면 **첫 열이 텍스트, 둘째 열이 있으면 파일 패턴**이다.
 *
 * 따옴표 안의 쉼표·줄바꿈·이스케이프(`""`)를 처리한다 — 규약 문장에 쉼표가
 * 들어가는 것은 흔한데, 단순 `split(',')` 이면 문장이 잘린다.
 */
export function parseLearningCsv(content: string): ImportResult {
  const rows = parseCsv(content)
  const learnings: ImportedLearning[] = []
  const skipped: ImportResult['skipped'] = []
  if (rows.length === 0) return { learnings, skipped }

  const header = rows[0]?.map((c) => c.trim().toLowerCase()) ?? []
  const textIdx = header.findIndex((h) => h === 'text' || h === 'learning' || h === 'rule')
  const pathIdx = header.findIndex(
    (h) => h === 'path' || h === 'file' || h === 'file_pattern' || h === 'filepattern',
  )
  const hasHeader = textIdx >= 0
  const t = hasHeader ? textIdx : 0
  const p = hasHeader ? pathIdx : 1

  for (let i = hasHeader ? 1 : 0; i < rows.length; i += 1) {
    const row = rows[i] ?? []
    // 행 번호는 **파싱된 행**이 아니라 원본 기준이어야 하는데, 따옴표 안
    // 줄바꿈이 있으면 둘이 어긋난다. 어긋난 값을 주느니 행 인덱스를 준다.
    const at = i + 1
    const text = (row[t] ?? '').trim()
    if (text === '') {
      skipped.push({ line: at, reason: '텍스트 열이 비어 있다' })
      continue
    }
    if (text.length < MIN_LEARNING_LENGTH) {
      skipped.push({ line: at, reason: '너무 짧아 규약으로 보기 어렵다' })
      continue
    }
    if (text.length > MAX_LEARNING_LENGTH) {
      skipped.push({ line: at, reason: `${MAX_LEARNING_LENGTH}자를 넘는다` })
      continue
    }
    if (learnings.length >= MAX_IMPORT_LEARNINGS) {
      skipped.push({ line: at, reason: `한 번에 ${MAX_IMPORT_LEARNINGS}개까지만 받는다` })
      continue
    }
    const s = sanitizeLearningText(text)
    const pattern = p >= 0 ? (row[p] ?? '').trim() : ''
    learnings.push({
      text: s.text,
      masked: s.masked,
      ...(pattern !== '' ? { filePattern: normalizeFilePattern(pattern) } : {}),
    })
  }

  return { learnings, skipped }
}

/**
 * 최소 CSV 파서.
 *
 * 의존성을 넣지 않는 이유: 우리가 읽는 것은 사용자가 손으로 만든 두세 열짜리
 * 파일이고, RFC 4180 의 따옴표 규칙이면 충분하다.
 */
export function parseCsv(content: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  let i = 0

  const pushField = (): void => {
    row.push(field)
    field = ''
  }
  const pushRow = (): void => {
    pushField()
    // 빈 줄은 행이 아니다.
    if (row.length > 1 || (row[0] ?? '') !== '') rows.push(row)
    row = []
  }

  const text = content.replace(/\r\n/g, '\n')
  while (i < text.length) {
    const c = text[i] ?? ''
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i += 2
          continue
        }
        quoted = false
        i += 1
        continue
      }
      field += c
      i += 1
      continue
    }
    if (c === '"' && field === '') {
      quoted = true
      i += 1
      continue
    }
    if (c === ',') {
      pushField()
      i += 1
      continue
    }
    if (c === '\n') {
      pushRow()
      i += 1
      continue
    }
    field += c
    i += 1
  }
  // 따옴표가 안 닫힌 채 끝나도 마지막 필드를 버리지 않는다.
  if (field !== '' || row.length > 0) pushRow()
  return rows
}
