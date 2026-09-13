import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Ajv2020, type ErrorObject, type ValidateFunction } from 'ajv/dist/2020.js'
import { type Document, isCollection, isScalar, LineCounter, parseDocument } from 'yaml'
import type { CodeRabbitConfig } from './generated/types.js'

export type { CodeRabbitConfig }

/**
 * 스키마 정본을 런타임에 읽는다. 값을 손으로 전사하지 않는다 (ADR-0006).
 * dist에서도 schema/ 가 패키지에 포함되므로 같은 상대 경로로 해석된다.
 */
// src/schema.ts → ../schema/, dist/schema.js → ../schema/ 로 동일하게 해석된다.
const schemaPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../schema/coderabbit-schema.v2.json',
)

let cached: { schema: object; validate: ValidateFunction } | undefined

function build() {
  if (cached) return cached
  const schema = JSON.parse(readFileSync(schemaPath, 'utf8')) as object
  const ajv = new Ajv2020({
    // 스키마의 default를 그대로 채운다. 중첩 객체 전부에 `default: {}` 가 있어
    // 캐스케이드가 성립한다 — Veriqo가 기본값을 따로 관리하지 않는 근거.
    useDefaults: true,
    allErrors: true,
    strict: false,
    allowUnionTypes: true,
  })
  cached = { schema, validate: ajv.compile(schema) }
  return cached
}

export function rawSchema(): object {
  return build().schema
}

export type ConfigIssue = {
  /** 점 표기 설정 경로. 예: `reviews.profile` */
  path: string
  message: string
  /** 스키마가 기대하는 값 (enum·타입·길이 등) */
  expected?: string
  /** YAML 소스가 주어졌을 때의 1-indexed 위치 */
  line?: number
  column?: number
}

function instancePathToDotted(instancePath: string): string {
  return instancePath.replace(/^\//, '').replace(/\//g, '.')
}

function describeExpectation(e: ErrorObject): string | undefined {
  const p = e.params as Record<string, unknown>
  switch (e.keyword) {
    case 'enum':
      return `허용 값: ${(p.allowedValues as unknown[]).map((v) => JSON.stringify(v)).join(', ')}`
    case 'type':
      return `타입: ${String(p.type)}`
    case 'maxLength':
      return `최대 길이 ${String(p.limit)}`
    case 'minLength':
      return `최소 길이 ${String(p.limit)}`
    case 'maximum':
      return `최대값 ${String(p.limit)}`
    case 'minimum':
      return `최소값 ${String(p.limit)}`
    case 'maxItems':
      return `최대 항목 수 ${String(p.limit)}`
    case 'additionalProperties':
      return `알 수 없는 키: ${String(p.additionalProperty)}`
    case 'required':
      return `필수 키: ${String(p.missingProperty)}`
    default:
      return undefined
  }
}

/** instancePath(`/reviews/path_instructions/0/path`)를 YAML 노드 위치로 매핑한다. */
function locate(
  doc: Document,
  lineCounter: LineCounter,
  instancePath: string,
): { line: number; column: number } | undefined {
  const segs = instancePath.split('/').filter(Boolean)
  let node: unknown = doc.contents
  for (const seg of segs) {
    if (!isCollection(node)) return undefined
    const key: string | number = /^\d+$/.test(seg) ? Number(seg) : seg
    node = node.get(key, true)
    if (node === undefined) return undefined
  }
  const range = isScalar(node) || isCollection(node) ? node.range : undefined
  if (!range) return undefined
  const pos = lineCounter.linePos(range[0])
  return { line: pos.line, column: pos.col }
}

export type ValidationResult<T = CodeRabbitConfig> =
  | { ok: true; value: T; issues: [] }
  | { ok: false; value: undefined; issues: ConfigIssue[] }

/**
 * 값을 스키마로 검증하고 **기본값을 채운 사본**을 돌려준다.
 * `source`(원본 YAML)를 주면 오류에 라인·컬럼이 붙는다 — `cr config validate` 동형.
 */
export function validateConfig(input: unknown, source?: string): ValidationResult {
  const { validate } = build()
  // useDefaults가 입력을 변형하므로 사본에 적용한다.
  const value = structuredClone(input)
  if (validate(value)) return { ok: true, value: value as CodeRabbitConfig, issues: [] }

  const lineCounter = new LineCounter()
  const doc = source ? parseDocument(source, { lineCounter }) : undefined
  const issues: ConfigIssue[] = (validate.errors ?? []).map((e) => {
    const dotted = instancePathToDotted(e.instancePath)
    const path =
      e.keyword === 'additionalProperties'
        ? [dotted, String((e.params as { additionalProperty: string }).additionalProperty)]
            .filter(Boolean)
            .join('.')
        : dotted
    const pos = doc ? locate(doc, lineCounter, e.instancePath) : undefined
    const expected = describeExpectation(e)
    const issue: ConfigIssue = { path: path || '(루트)', message: e.message ?? '검증 실패' }
    if (expected !== undefined) issue.expected = expected
    if (pos !== undefined) {
      issue.line = pos.line
      issue.column = pos.column
    }
    return issue
  })
  return { ok: false, value: undefined, issues }
}

/** 스키마 기본값만으로 채운 설정. 계층 병합의 최하위 레이어 (ADR-0006 우선순위 7). */
export function schemaDefaults(): CodeRabbitConfig {
  const r = validateConfig({})
  if (!r.ok) throw new Error(`스키마 기본값 생성 실패: ${JSON.stringify(r.issues)}`)
  return r.value
}

export function formatIssue(i: ConfigIssue): string {
  const loc = i.line ? `${i.line}:${i.column ?? 1}` : ''
  return [loc, i.path, i.message, i.expected].filter(Boolean).join('  ')
}
