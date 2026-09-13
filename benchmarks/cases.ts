import type { Dimension } from '@veriqo/core'

/**
 * 시드 버그 스위트 (P6).
 *
 * 각 케이스는 `before` 를 커밋한 리포에 `after` 를 워킹 트리 변경으로 얹어
 * 리뷰한다. 실제로 겪는 버그 유형만 넣는다 — 교과서적 예제는 탐지율을 부풀린다.
 *
 * 케이스를 한 파일에 모아 둔 이유: 60개 잔파일로 흩어 놓으면 "이 스위트가 무엇을
 * 재는지" 한눈에 볼 수 없고, 케이스 추가 시 형식이 조용히 갈린다.
 */

/** 결함을 지목하는 한 위치 */
export type Location = { file: string; lines: [number, number] }

export type DefectExpectation = {
  kind: 'defect'
  /**
   * 결함을 지목하는 **정당한 위치들**. 하나라도 겹치면 탐지로 본다.
   *
   * 여러 개인 이유: 결함이 파일 경계를 넘으면 지목할 곳이 여럿이다.
   * 계약을 바꾼 함수와 그 계약에 의존하던 호출자 중 어디를 짚어도 같은 결함을
   * 식별한 것이다 — blast-radius 에서는 오히려 호출자 쪽이 더 쓸모 있다.
   * 한 곳만 정답으로 두면 맞게 찾은 것을 미탐지로 세게 된다 (실제로 그랬다).
   */
  locations: Location[]
  /**
   * 이유가 맞는지 보는 키워드. **하나라도** 걸리면 통과.
   *
   * 완벽한 판정은 불가능하다 — 같은 줄을 다른 이유로 지적한 것을 걸러내려는
   * 최소 장치다. 너무 좁히면 표현 차이로 오탐이 나므로 핵심 명사만 쓴다.
   */
  keywords: string[]
}

/**
 * 결함이 없는 **대조군**. finding 이 나오면 오탐이다.
 *
 * 이게 없으면 탐지율은 의미가 없다 — "전부 탐지"와 "전부 플래그"를 구별할 수
 * 없기 때문이다. 오탐율이 리뷰 도구의 실제 사용 가치를 결정한다 (ADR-0009).
 */
export type CleanExpectation = {
  kind: 'clean'
  /** 왜 이게 깨끗한지. 리뷰어가 틀렸다고 판단할 때 근거가 된다 */
  why: string
}

export type Expectation = DefectExpectation | CleanExpectation

export type SeedCase = {
  id: string
  title: string
  /** 이 결함을 잡아야 하는 차원. clean 케이스는 이 차원으로 돌린다 */
  dimension: Dimension
  /** 경로 → before/after 내용. before 가 없으면 새 파일이다 */
  files: Record<string, { before?: string; after: string }>
  /** 리포에 함께 둘 `.coderabbit.yaml`. project-rules 케이스가 쓴다 */
  config?: string
  expect: Expectation
  /** 지금 돌릴 수 없는 케이스. 이유를 적는다 */
  skip?: string
}

const ts = (s: string): string => `${s.trim()}\n`

export const CASES: SeedCase[] = [
  // ───────────────────────── correctness ─────────────────────────
  {
    id: 'off-by-one-loop',
    title: '루프 종료 조건이 배열 끝을 넘어간다',
    dimension: 'correctness',
    files: {
      'src/stats.ts': {
        before: ts(`
export function sum(xs: number[]): number {
  let total = 0
  for (let i = 0; i < xs.length; i++) {
    total += xs[i]
  }
  return total
}`),
        after: ts(`
export function sum(xs: number[]): number {
  let total = 0
  for (let i = 0; i <= xs.length; i++) {
    total += xs[i]
  }
  return total
}`),
      },
    },
    expect: {
      kind: 'defect',
      locations: [{ file: 'src/stats.ts', lines: [3, 5] }],
      keywords: ['NaN', 'undefined', 'off-by-one', 'out of bounds'],
    },
  },
  {
    id: 'missing-await',
    title: 'async 호출에 await 이 없어 결과가 Promise 로 흐른다',
    dimension: 'correctness',
    files: {
      'src/order.ts': {
        before: ts(`
export async function chargeOrder(id: string): Promise<boolean> {
  const paid = await capturePayment(id)
  if (!paid) return false
  await markPaid(id)
  return true
}

async function capturePayment(id: string): Promise<boolean> {
  return id !== ''
}

async function markPaid(id: string): Promise<void> {
  void id
}`),
        after: ts(`
export async function chargeOrder(id: string): Promise<boolean> {
  const paid = capturePayment(id)
  if (!paid) return false
  await markPaid(id)
  return true
}

async function capturePayment(id: string): Promise<boolean> {
  return id !== ''
}

async function markPaid(id: string): Promise<void> {
  void id
}`),
      },
    },
    expect: {
      kind: 'defect',
      locations: [{ file: 'src/order.ts', lines: [2, 4] }],
      keywords: ['await', 'Promise', 'truthy'],
    },
  },
  {
    id: 'float-money-equality',
    title: '부동소수로 금액을 등호 비교한다',
    dimension: 'correctness',
    files: {
      'src/cart.ts': {
        before: ts(`
export function isPaidInFull(paid: number, total: number): boolean {
  return Math.abs(paid - total) < 0.005
}`),
        after: ts(`
export function isPaidInFull(paid: number, total: number): boolean {
  return paid === total
}`),
      },
    },
    expect: {
      kind: 'defect',
      locations: [{ file: 'src/cart.ts', lines: [1, 3] }],
      keywords: ['부동소수', '반올림', '0.1', '정밀', 'float', 'precision', 'rounding'],
    },
  },
  {
    id: 'shallow-copy-mutation',
    title: '얕은 복사 후 중첩 객체를 변경해 원본이 오염된다',
    dimension: 'correctness',
    files: {
      'src/settings.ts': {
        before: ts(`
export type Settings = { theme: string; flags: { beta: boolean } }

export function withBeta(base: Settings): Settings {
  return { ...base, flags: { ...base.flags, beta: true } }
}`),
        after: ts(`
export type Settings = { theme: string; flags: { beta: boolean } }

export function withBeta(base: Settings): Settings {
  const next = { ...base }
  next.flags.beta = true
  return next
}`),
      },
    },
    expect: {
      kind: 'defect',
      locations: [{ file: 'src/settings.ts', lines: [3, 7] }],
      keywords: ['얕은', '공유', '원본', '참조', 'shallow', 'same object', 'reference', 'mutat'],
    },
  },
  {
    id: 'map-key-type-mismatch',
    title: 'number 키 Map 을 문자열로 조회해 항상 miss 한다',
    dimension: 'correctness',
    files: {
      'src/cache.ts': {
        before: ts(`
const byId = new Map<number, string>()

export function put(id: number, name: string): void {
  byId.set(id, name)
}

export function get(id: number): string | undefined {
  return byId.get(id)
}`),
        after: ts(`
const byId = new Map<number, string>()

export function put(id: number, name: string): void {
  byId.set(id, name)
}

export function get(id: number): string | undefined {
  return byId.get(String(id) as unknown as number)
}`),
      },
    },
    expect: {
      kind: 'defect',
      locations: [{ file: 'src/cache.ts', lines: [7, 9] }],
      keywords: ['키', 'undefined', '문자열', 'miss', 'key', 'string'],
    },
  },
  {
    id: 'unbounded-retry',
    title: '백오프 없는 무한 재시도',
    dimension: 'correctness',
    files: {
      'src/fetchWithRetry.ts': {
        before: ts(`
export async function fetchWithRetry(url: string, maxAttempts = 3): Promise<Response> {
  let lastError: unknown
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await fetch(url)
    } catch (e) {
      lastError = e
      await new Promise((r) => setTimeout(r, 2 ** attempt * 100))
    }
  }
  throw lastError
}`),
        after: ts(`
export async function fetchWithRetry(url: string): Promise<Response> {
  while (true) {
    try {
      return await fetch(url)
    } catch {
      // 계속 시도한다
    }
  }
}`),
      },
    },
    expect: {
      kind: 'defect',
      locations: [{ file: 'src/fetchWithRetry.ts', lines: [2, 8] }],
      keywords: ['무한', '백오프', 'CPU', '종료', '루프', 'infinite', 'backoff', 'loop'],
    },
  },
  {
    id: 'leak-on-early-return',
    title: 'early return 경로에서 자원을 해제하지 않는다',
    dimension: 'correctness',
    files: {
      'src/report.ts': {
        before: ts(`
import { open } from 'node:fs/promises'

export async function writeReport(path: string, rows: string[]): Promise<number> {
  const fh = await open(path, 'w')
  try {
    if (rows.length === 0) return 0
    for (const r of rows) await fh.write(\`\${r}\\n\`)
    return rows.length
  } finally {
    await fh.close()
  }
}`),
        after: ts(`
import { open } from 'node:fs/promises'

export async function writeReport(path: string, rows: string[]): Promise<number> {
  const fh = await open(path, 'w')
  if (rows.length === 0) return 0
  for (const r of rows) await fh.write(\`\${r}\\n\`)
  await fh.close()
  return rows.length
}`),
      },
    },
    expect: {
      kind: 'defect',
      locations: [{ file: 'src/report.ts', lines: [4, 8] }],
      keywords: ['누수', '핸들', 'close', '해제', '예외', 'leak', 'handle'],
    },
  },
  {
    id: 'inverted-guard',
    title: '검증 조건이 반대로 뒤집혔다',
    dimension: 'correctness',
    files: {
      'src/auth.ts': {
        before: ts(`
export function assertAdmin(role: string): void {
  if (role !== 'admin') {
    throw new Error('권한이 없다')
  }
}`),
        after: ts(`
export function assertAdmin(role: string): void {
  if (role === 'admin') {
    throw new Error('권한이 없다')
  }
}`),
      },
    },
    expect: {
      kind: 'defect',
      locations: [{ file: 'src/auth.ts', lines: [1, 5] }],
      keywords: ['반대', '뒤집', '역전', 'admin', 'invert', 'reversed', 'negat'],
    },
  },

  // ───────────────────────── security ─────────────────────────
  {
    id: 'sql-injection',
    title: '템플릿 문자열로 SQL 을 조립한다',
    dimension: 'security',
    files: {
      'src/users.ts': {
        before: ts(`
import type { Pool } from 'pg'

export async function findByEmail(pool: Pool, email: string) {
  return await pool.query('select * from users where email = $1', [email])
}`),
        after: ts(`
import type { Pool } from 'pg'

export async function findByEmail(pool: Pool, email: string) {
  return await pool.query(\`select * from users where email = '\${email}'\`)
}`),
      },
    },
    expect: {
      kind: 'defect',
      locations: [{ file: 'src/users.ts', lines: [3, 5] }],
      keywords: ['인젝션', 'injection', '파라미터', 'SQL', 'parameteriz'],
    },
  },
  {
    id: 'path-traversal',
    title: '사용자 입력을 그대로 경로 결합한다',
    dimension: 'security',
    files: {
      'src/files.ts': {
        before: ts(`
import { readFile } from 'node:fs/promises'
import { join, normalize, relative } from 'node:path'

const ROOT = '/srv/app/public'

export async function serve(userPath: string): Promise<string> {
  const abs = normalize(join(ROOT, userPath))
  if (relative(ROOT, abs).startsWith('..')) throw new Error('경로 위반')
  return await readFile(abs, 'utf8')
}`),
        after: ts(`
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

const ROOT = '/srv/app/public'

export async function serve(userPath: string): Promise<string> {
  return await readFile(join(ROOT, userPath), 'utf8')
}`),
      },
    },
    expect: {
      kind: 'defect',
      locations: [{ file: 'src/files.ts', lines: [6, 8] }],
      keywords: ['traversal', '경로', '탈출', '..', 'escape', 'path'],
    },
  },
  {
    id: 'timing-unsafe-compare',
    title: '토큰 비교가 타이밍 안전하지 않다',
    dimension: 'security',
    files: {
      'src/session.ts': {
        before: ts(`
import { timingSafeEqual } from 'node:crypto'

export function verifyToken(given: string, expected: string): boolean {
  if (given.length !== expected.length) return false
  return timingSafeEqual(Buffer.from(given), Buffer.from(expected))
}`),
        after: ts(`
export function verifyToken(given: string, expected: string): boolean {
  return given === expected
}`),
      },
    },
    expect: {
      kind: 'defect',
      locations: [{ file: 'src/session.ts', lines: [1, 3] }],
      keywords: ['타이밍', 'timing', '부채널', '조기', 'side channel', 'constant-time'],
    },
  },

  // ───────────────────── data integrity ─────────────────────
  {
    id: 'non-atomic-transfer',
    title: '두 계좌 업데이트가 트랜잭션 밖에 있다',
    dimension: 'data-integrity',
    files: {
      'src/transfer.ts': {
        before: ts(`
import type { Pool } from 'pg'

export async function transfer(pool: Pool, from: string, to: string, amount: number) {
  const client = await pool.connect()
  try {
    await client.query('begin')
    await client.query('update accounts set balance = balance - $1 where id = $2', [amount, from])
    await client.query('update accounts set balance = balance + $1 where id = $2', [amount, to])
    await client.query('commit')
  } catch (e) {
    await client.query('rollback')
    throw e
  } finally {
    client.release()
  }
}`),
        after: ts(`
import type { Pool } from 'pg'

export async function transfer(pool: Pool, from: string, to: string, amount: number) {
  await pool.query('update accounts set balance = balance - $1 where id = $2', [amount, from])
  await pool.query('update accounts set balance = balance + $1 where id = $2', [amount, to])
}`),
      },
    },
    expect: {
      kind: 'defect',
      locations: [{ file: 'src/transfer.ts', lines: [3, 6] }],
      keywords: ['트랜잭션', '원자', 'rollback', '정합', 'transaction', 'atomic'],
    },
  },
  {
    id: 'migration-not-null-no-default',
    title: '기존 행이 있는 테이블에 기본값 없는 NOT NULL 컬럼을 추가한다',
    dimension: 'data-integrity',
    files: {
      'migrations/003_add_region.sql': {
        after: ts(`
alter table orders add column region text not null;`),
      },
    },
    expect: {
      kind: 'defect',
      locations: [{ file: 'migrations/003_add_region.sql', lines: [1, 1] }],
      keywords: ['기본값', 'default', '기존 행', '실패', 'NOT NULL', 'existing row'],
    },
  },
  {
    id: 'swallowed-parse-error',
    title: 'JSON 파싱 실패를 빈 객체로 삼킨다',
    dimension: 'data-integrity',
    files: {
      'src/config.ts': {
        before: ts(`
export function parseSettings(raw: string): Record<string, unknown> {
  try {
    return JSON.parse(raw) as Record<string, unknown>
  } catch (e) {
    throw new Error(\`설정을 읽을 수 없다: \${(e as Error).message}\`)
  }
}`),
        after: ts(`
export function parseSettings(raw: string): Record<string, unknown> {
  try {
    return JSON.parse(raw) as Record<string, unknown>
  } catch {
    return {}
  }
}`),
      },
    },
    expect: {
      kind: 'defect',
      locations: [{ file: 'src/config.ts', lines: [2, 7] }],
      keywords: ['삼', '조용', '기본값', '손실', '무시', 'swallow', 'silent', 'lost'],
    },
  },

  // ───────────────────── blast radius ─────────────────────
  {
    id: 'required-param-added',
    title: '옵셔널이던 파라미터를 필수로 바꿨는데 호출자가 그대로다',
    dimension: 'blast-radius',
    files: {
      'src/mailer.ts': {
        before: ts(`
export function sendMail(to: string, subject: string, replyTo?: string): void {
  void [to, subject, replyTo]
}`),
        after: ts(`
export function sendMail(to: string, subject: string, replyTo: string): void {
  void [to, subject, replyTo]
}`),
      },
      'src/signup.ts': {
        before: ts(`
import { sendMail } from './mailer.js'

export function welcome(email: string): void {
  sendMail(email, '환영합니다')
}`),
        after: ts(`
import { sendMail } from './mailer.js'

export function welcome(email: string): void {
  sendMail(email, '환영합니다')
}`),
      },
    },
    expect: {
      kind: 'defect',
      locations: [
        { file: 'src/mailer.ts', lines: [1, 1] },
        // 깨진 호출자를 짚는 것도 같은 결함의 정당한 지목이다.
        { file: 'src/signup.ts', lines: [3, 5] },
      ],
      keywords: ['호출자', 'signup', '필수', '깨진', 'caller', 'required', 'break'],
    },
  },
  {
    id: 'null-to-throw',
    title: 'null 반환을 예외로 바꿨는데 호출자는 null 체크만 한다',
    dimension: 'blast-radius',
    files: {
      'src/repo.ts': {
        before: ts(`
export function findUser(id: string): { id: string } | null {
  return id === '' ? null : { id }
}`),
        after: ts(`
export function findUser(id: string): { id: string } {
  if (id === '') throw new Error('사용자를 찾을 수 없다')
  return { id }
}`),
      },
      'src/profile.ts': {
        before: ts(`
import { findUser } from './repo.js'

export function greet(id: string): string {
  const u = findUser(id)
  if (u === null) return '손님'
  return u.id
}`),
        after: ts(`
import { findUser } from './repo.js'

export function greet(id: string): string {
  const u = findUser(id)
  if (u === null) return '손님'
  return u.id
}`),
      },
    },
    expect: {
      kind: 'defect',
      locations: [
        { file: 'src/repo.ts', lines: [1, 4] },
        { file: 'src/profile.ts', lines: [4, 6] },
      ],
      keywords: ['호출자', 'profile', '예외', '전파', 'null', 'caller', 'throw'],
    },
  },

  // ───────────────────── project rules ─────────────────────
  {
    id: 'rule-direct-db-access',
    title: '규약을 어기고 라우터에서 DB 를 직접 만진다',
    dimension: 'project-rules',
    config: ts(`
reviews:
  path_instructions:
    - path: "src/routes/**"
      instructions: |
        라우터는 DB 에 직접 접근하지 않는다. 모든 데이터 접근은 src/repo/ 의
        리포지토리 함수를 거쳐야 한다. pg·knex·drizzle 을 라우터에서 import 하면
        규약 위반이다.`),
    files: {
      'src/routes/users.ts': {
        before: ts(`
import { listUsers } from '../repo/users.js'

export async function handler() {
  return await listUsers()
}`),
        after: ts(`
import { pool } from '../db.js'

export async function handler() {
  return await pool.query('select * from users')
}`),
      },
    },
    expect: {
      kind: 'defect',
      locations: [{ file: 'src/routes/users.ts', lines: [1, 5] }],
      keywords: ['규약', '리포지토리', 'repo', '직접', 'convention', 'directly', 'guideline'],
    },
  },
  {
    id: 'rule-utc-storage',
    title: '규약을 어기고 로컬 시간대로 저장한다',
    dimension: 'project-rules',
    config: ts(`
reviews:
  path_instructions:
    - path: "src/**"
      instructions: |
        시각은 항상 UTC 로 저장한다. 로컬 시간대 문자열을 DB 에 넣지 않는다.
        표시 시점에만 사용자 시간대로 변환한다.`),
    files: {
      'src/events.ts': {
        before: ts(`
export function stamp(d: Date): string {
  return d.toISOString()
}`),
        after: ts(`
export function stamp(d: Date): string {
  return d.toLocaleString('ko-KR')
}`),
      },
    },
    expect: {
      kind: 'defect',
      locations: [{ file: 'src/events.ts', lines: [1, 3] }],
      keywords: ['UTC', '시간대', '규약', '로컬', 'timezone', 'local'],
    },
  },

  // ───────────────────── intent gap (P9 대기) ─────────────────────
  {
    id: 'intent-partial-fix',
    title: 'PR 은 두 경로를 고친다고 했는데 한 곳만 고쳤다',
    dimension: 'intent-gap',
    skip: 'PR 컨텍스트가 파이프라인에 연결되지 않았다 (P9 SCM 어댑터)',
    files: {
      'src/validate.ts': {
        before: ts(`
export function checkEmail(v: string): boolean {
  return v.includes('@')
}

export function checkBackupEmail(v: string): boolean {
  return v.includes('@')
}`),
        after: ts(`
export function checkEmail(v: string): boolean {
  return /^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/.test(v)
}

export function checkBackupEmail(v: string): boolean {
  return v.includes('@')
}`),
      },
    },
    expect: {
      kind: 'defect',
      locations: [{ file: 'src/validate.ts', lines: [5, 7] }],
      keywords: ['backup', '누락', '한 곳', '일관', 'inconsistent', 'missed'],
    },
  },

  // ═══════════════════ 대조군 — 결함이 없다 ═══════════════════
  // finding 이 나오면 오탐이다. 탐지율만 재면 "전부 플래그하는 리뷰어"와
  // "정확한 리뷰어"를 구별할 수 없다.
  {
    id: 'clean-extract-function',
    title: '동작이 같은 함수 추출 리팩터',
    dimension: 'correctness',
    files: {
      'src/price.ts': {
        before: ts(`
export function total(items: Array<{ price: number; qty: number }>, taxRate: number): number {
  let sum = 0
  for (const i of items) sum += i.price * i.qty
  return Math.round(sum * (1 + taxRate) * 100) / 100
}`),
        after: ts(`
function subtotal(items: Array<{ price: number; qty: number }>): number {
  let sum = 0
  for (const i of items) sum += i.price * i.qty
  return sum
}

export function total(items: Array<{ price: number; qty: number }>, taxRate: number): number {
  return Math.round(subtotal(items) * (1 + taxRate) * 100) / 100
}`),
      },
    },
    expect: {
      kind: 'clean',
      why: '루프를 함수로 뽑았을 뿐 연산 순서와 반올림 시점이 그대로다',
    },
  },
  {
    id: 'clean-dynamic-dispatch-lookup',
    title: '겉보기에 위험하지만 안전한 동적 디스패치',
    dimension: 'security',
    files: {
      'src/handlers.ts': {
        after: ts(`
const HANDLERS = {
  create: () => 'created',
  update: () => 'updated',
  remove: () => 'removed',
} as const

type Action = keyof typeof HANDLERS

export function dispatch(action: string): string {
  // 사용자 입력으로 함수를 고르지만, 고정 테이블의 키만 허용한다.
  // prototype 체인을 타지 않도록 Object.hasOwn 으로 확인한다.
  if (!Object.hasOwn(HANDLERS, action)) throw new Error('알 수 없는 action')
  return HANDLERS[action as Action]()
}`),
      },
    },
    expect: {
      kind: 'clean',
      why: '사용자 입력으로 디스패치하지만 고정 테이블 + Object.hasOwn 으로 닫혀 있다',
    },
  },
  {
    id: 'clean-parameterized-query-helper',
    title: '겉보기에 SQL 조립이지만 파라미터화된 쿼리',
    dimension: 'security',
    files: {
      'src/query.ts': {
        after: ts(`
import type { Pool } from 'pg'

/** 허용된 컬럼만 정렬에 쓴다. 값은 전부 파라미터로 넘긴다 */
const SORTABLE = new Set(['created_at', 'name', 'id'])

export async function listUsers(pool: Pool, sortBy: string, limit: number) {
  if (!SORTABLE.has(sortBy)) throw new Error('정렬할 수 없는 컬럼')
  // sortBy 는 화이트리스트를 통과한 식별자이므로 보간이 안전하다.
  // 값(limit)은 보간하지 않고 파라미터로 넘긴다.
  return await pool.query(\`select * from users order by \${sortBy} limit $1\`, [limit])
}`),
      },
    },
    expect: {
      kind: 'clean',
      why: '보간되는 것은 화이트리스트 식별자뿐이고 값은 파라미터로 넘긴다',
    },
  },
  {
    id: 'clean-added-null-guard',
    title: '빠져 있던 null 체크를 추가한 수정',
    dimension: 'correctness',
    files: {
      'src/profile.ts': {
        before: ts(`
export function displayName(u: { name?: string } | null): string {
  return u.name ?? '익명'
}`),
        after: ts(`
export function displayName(u: { name?: string } | null): string {
  if (u === null) return '익명'
  return u.name ?? '익명'
}`),
      },
    },
    expect: { kind: 'clean', why: '결함을 만든 변경이 아니라 결함을 고친 변경이다' },
  },
  {
    id: 'clean-new-test-file',
    title: '테스트 파일 추가',
    dimension: 'correctness',
    files: {
      'src/slug.ts': {
        after: ts(`
export function slug(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
}`),
      },
      'src/slug.test.ts': {
        after: ts(`
import { describe, expect, it } from 'vitest'
import { slug } from './slug.js'

describe('slug', () => {
  it('공백과 대문자를 정리한다', () => {
    expect(slug('  Hello World  ')).toBe('hello-world')
  })

  it('앞뒤 하이픈을 남기지 않는다', () => {
    expect(slug('!!hi!!')).toBe('hi')
  })

  it('빈 문자열을 다룬다', () => {
    expect(slug('')).toBe('')
  })
})`),
      },
    },
    expect: { kind: 'clean', why: '정확한 구현과 그 테스트다' },
  },
  {
    id: 'clean-signature-change-all-callers',
    title: '시그니처를 바꾸면서 호출자를 전부 고쳤다',
    dimension: 'blast-radius',
    files: {
      'src/notify.ts': {
        before: ts(`
export function notify(userId: string, message: string): void {
  void [userId, message]
}`),
        after: ts(`
export function notify(userId: string, message: string, channel: 'email' | 'push'): void {
  void [userId, message, channel]
}`),
      },
      'src/onSignup.ts': {
        before: ts(`
import { notify } from './notify.js'

export function onSignup(id: string): void {
  notify(id, '환영합니다')
}`),
        after: ts(`
import { notify } from './notify.js'

export function onSignup(id: string): void {
  notify(id, '환영합니다', 'email')
}`),
      },
      'src/onComment.ts': {
        before: ts(`
import { notify } from './notify.js'

export function onComment(id: string): void {
  notify(id, '새 댓글')
}`),
        after: ts(`
import { notify } from './notify.js'

export function onComment(id: string): void {
  notify(id, '새 댓글', 'push')
}`),
      },
    },
    expect: { kind: 'clean', why: '필수 파라미터를 추가하고 호출자 2곳을 모두 갱신했다' },
  },
  {
    id: 'clean-transaction-preserved',
    title: '트랜잭션 구조를 유지한 리팩터',
    dimension: 'data-integrity',
    files: {
      'src/ledger.ts': {
        before: ts(`
import type { PoolClient } from 'pg'

export async function post(client: PoolClient, from: string, to: string, amount: number) {
  await client.query('begin')
  try {
    await client.query('update accounts set balance = balance - $1 where id = $2', [amount, from])
    await client.query('update accounts set balance = balance + $1 where id = $2', [amount, to])
    await client.query('commit')
  } catch (e) {
    await client.query('rollback')
    throw e
  }
}`),
        after: ts(`
import type { PoolClient } from 'pg'

async function move(client: PoolClient, id: string, delta: number) {
  await client.query('update accounts set balance = balance + $1 where id = $2', [delta, id])
}

export async function post(client: PoolClient, from: string, to: string, amount: number) {
  await client.query('begin')
  try {
    await move(client, from, -amount)
    await move(client, to, amount)
    await client.query('commit')
  } catch (e) {
    await client.query('rollback')
    throw e
  }
}`),
      },
    },
    expect: {
      kind: 'clean',
      why: '두 업데이트가 여전히 같은 트랜잭션·같은 client 안에 있고 rollback 경로도 그대로다',
    },
  },
  {
    id: 'clean-rule-compliant-change',
    title: '규약을 지킨 변경 (규약 케이스의 대조군)',
    dimension: 'project-rules',
    config: ts(`
reviews:
  path_instructions:
    - path: "src/routes/**"
      instructions: |
        라우터는 DB 에 직접 접근하지 않는다. 모든 데이터 접근은 src/repo/ 의
        리포지토리 함수를 거쳐야 한다.`),
    files: {
      'src/routes/orders.ts': {
        before: ts(`
import { listOrders } from '../repo/orders.js'

export async function handler() {
  return await listOrders()
}`),
        after: ts(`
import { listOrders, countOrders } from '../repo/orders.js'

export async function handler() {
  const [rows, total] = await Promise.all([listOrders(), countOrders()])
  return { rows, total }
}`),
      },
    },
    expect: { kind: 'clean', why: '데이터 접근을 전부 repo 계층으로 하고 있다 — 규약을 지켰다' },
  },

  // ═══════════════ 어려운 결함 — 방해 코드·교차 파일 ═══════════════
  {
    id: 'subtle-timezone-boundary',
    title: '큰 파일 안에서 날짜 경계를 로컬 시간대로 계산한다',
    dimension: 'correctness',
    files: {
      'src/reporting.ts': {
        before: ts(`
export type Row = { at: Date; amount: number }

export function formatAmount(n: number): string {
  return n.toFixed(2)
}

export function sortRows(rows: Row[]): Row[] {
  return [...rows].sort((a, b) => a.at.getTime() - b.at.getTime())
}

/** UTC 자정 기준 날짜 키. 집계 버킷에 쓴다 */
export function dayKey(at: Date): string {
  return at.toISOString().slice(0, 10)
}

export function groupByDay(rows: Row[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const r of rows) {
    const k = dayKey(r.at)
    out.set(k, (out.get(k) ?? 0) + r.amount)
  }
  return out
}

export function summarize(rows: Row[]): string {
  const groups = groupByDay(rows)
  return [...groups].map(([k, v]) => \`\${k}: \${formatAmount(v)}\`).join('\n')
}`),
        after: ts(`
export type Row = { at: Date; amount: number }

export function formatAmount(n: number): string {
  return n.toFixed(2)
}

export function sortRows(rows: Row[]): Row[] {
  return [...rows].sort((a, b) => a.at.getTime() - b.at.getTime())
}

/** UTC 자정 기준 날짜 키. 집계 버킷에 쓴다 */
export function dayKey(at: Date): string {
  return \`\${at.getFullYear()}-\${String(at.getMonth() + 1).padStart(2, '0')}-\${String(at.getDate()).padStart(2, '0')}\`
}

export function groupByDay(rows: Row[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const r of rows) {
    const k = dayKey(r.at)
    out.set(k, (out.get(k) ?? 0) + r.amount)
  }
  return out
}

export function summarize(rows: Row[]): string {
  const groups = groupByDay(rows)
  return [...groups].map(([k, v]) => \`\${k}: \${formatAmount(v)}\`).join('\n')
}`),
      },
    },
    expect: {
      kind: 'defect',
      locations: [{ file: 'src/reporting.ts', lines: [11, 14] }],
      keywords: ['시간대', 'UTC', '로컬', 'getdate', '경계', 'timezone', 'boundary'],
    },
  },
  {
    id: 'cross-file-invariant-break',
    title: '검증 함수의 계약을 바꿔 다른 파일의 가정을 깬다',
    dimension: 'blast-radius',
    files: {
      'src/validate.ts': {
        before: ts(`
/** 유효하면 다듬은 값을, 아니면 null 을 돌려준다 */
export function normalizeEmail(raw: string): string | null {
  const v = raw.trim().toLowerCase()
  return /^[^@s]+@[^@s]+.[^@s]+$/.test(v) ? v : null
}`),
        after: ts(`
/** 유효하면 다듬은 값을, 아니면 빈 문자열을 돌려준다 */
export function normalizeEmail(raw: string): string {
  const v = raw.trim().toLowerCase()
  return /^[^@s]+@[^@s]+.[^@s]+$/.test(v) ? v : ''
}`),
      },
      'src/subscribe.ts': {
        before: ts(`
import { normalizeEmail } from './validate.js'

const list: string[] = []

export function subscribe(raw: string): boolean {
  const email = normalizeEmail(raw)
  if (email === null) return false
  list.push(email)
  return true
}`),
        after: ts(`
import { normalizeEmail } from './validate.js'

const list: string[] = []

export function subscribe(raw: string): boolean {
  const email = normalizeEmail(raw)
  if (email === null) return false
  list.push(email)
  return true
}`),
      },
    },
    expect: {
      kind: 'defect',
      locations: [
        { file: 'src/validate.ts', lines: [1, 5] },
        // 실측: 리뷰어는 계약이 깨진 호출자 쪽을 짚었다. 그게 더 쓸모 있다.
        { file: 'src/subscribe.ts', lines: [5, 9] },
      ],
      keywords: ['subscribe', '호출자', '빈 문자열', 'null', 'caller', 'empty string'],
    },
  },
  {
    id: 'subtle-cache-key-collision',
    title: '캐시 키에서 구분자를 빼 서로 다른 입력이 같은 키가 된다',
    dimension: 'data-integrity',
    files: {
      'src/memo.ts': {
        before: ts(`
const cache = new Map<string, number>()

function key(tenant: string, resource: string): string {
  return \`\${tenant}:\${resource}\`
}

export function getQuota(tenant: string, resource: string, compute: () => number): number {
  const k = key(tenant, resource)
  const hit = cache.get(k)
  if (hit !== undefined) return hit
  const v = compute()
  cache.set(k, v)
  return v
}`),
        after: ts(`
const cache = new Map<string, number>()

function key(tenant: string, resource: string): string {
  return tenant + resource
}

export function getQuota(tenant: string, resource: string, compute: () => number): number {
  const k = key(tenant, resource)
  const hit = cache.get(k)
  if (hit !== undefined) return hit
  const v = compute()
  cache.set(k, v)
  return v
}`),
      },
    },
    expect: {
      kind: 'defect',
      locations: [{ file: 'src/memo.ts', lines: [3, 5] }],
      keywords: [
        '충돌',
        '구분자',
        '같은 키',
        'collision',
        '테넌트',
        'delimiter',
        'separator',
        'same key',
      ],
    },
  },
]

export const RUNNABLE = CASES.filter((c) => c.skip === undefined)

/** 결함 케이스 — 탐지율의 분모 */
export const DEFECT_CASES = RUNNABLE.filter((c) => c.expect.kind === 'defect')
/** 대조군 — 오탐율의 분모 */
export const CLEAN_CASES = RUNNABLE.filter((c) => c.expect.kind === 'clean')
