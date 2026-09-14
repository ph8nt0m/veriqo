#!/usr/bin/env node
// 공식 스키마를 재다운로드하고 TS 타입을 생성한다. 스키마 값을 손으로 전사하지 않는다 (ADR-0006).
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compile } from 'json-schema-to-typescript'

const here = dirname(fileURLToPath(import.meta.url))
const schemaPath = resolve(here, '../schema/coderabbit-schema.v2.json')
const typesPath = resolve(here, '../src/generated/types.ts')
const SCHEMA_URL = 'https://www.coderabbit.ai/integrations/schema.v2.json'

if (process.argv.includes('--fetch')) {
  const res = await fetch(SCHEMA_URL)
  if (!res.ok) throw new Error(`스키마 다운로드 실패: ${res.status} ${SCHEMA_URL}`)
  const next = JSON.stringify(await res.json(), null, 2)
  const prev = await readFile(schemaPath, 'utf8').catch(() => '')
  await writeFile(schemaPath, `${next}\n`)
  console.log(
    next === prev.trimEnd() ? '스키마 변경 없음' : '⚠️  스키마가 변경되었다 — diff를 확인하라',
  )
}

const schema = JSON.parse(await readFile(schemaPath, 'utf8'))
const ts = await compile(schema, 'CodeRabbitConfig', {
  bannerComment: [
    '/**',
    ' * 이 파일은 자동 생성된다. 직접 수정하지 말 것.',
    ' * 생성: pnpm --filter @veriqo/config gen:types',
    ' * 정본: schema/coderabbit-schema.v2.json (ADR-0006)',
    ' */',
  ].join('\n'),
  additionalProperties: false,
  style: { singleQuote: true, semi: false, printWidth: 100 },
  unknownAny: true,
})
await writeFile(typesPath, ts)
console.log(`타입 생성 완료: src/generated/types.ts (${ts.split('\n').length}줄)`)
