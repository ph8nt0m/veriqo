#!/usr/bin/env node
// CodeRabbit 문서의 "Default ignored paths" 표에서 기본 제외 패턴을 재생성한다.
import { writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const URL_MD = 'https://docs.coderabbit.ai/configuration/path-instructions.md'
const md = await (await fetch(URL_MD)).text()
const after = md.split('### Default ignored paths')[1]
if (!after) throw new Error('문서 구조가 바뀌었다: "Default ignored paths" 절을 찾을 수 없다')

const seen = new Set()
const rows = []
for (const m of after.matchAll(/\|\s*`(![^`]+)`\s*\|\s*([^|]+?)\s*\|/g)) {
  const [, pat, desc] = m
  if (seen.has(pat)) continue
  seen.add(pat)
  rows.push([pat, desc.trim()])
}

const out = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../src/generated/default-path-filters.ts',
)
await writeFile(
  out,
  `/**\n * 이 파일은 자동 생성된다. 직접 수정하지 말 것.\n * 출처: ${URL_MD} 의 "Default ignored paths"\n * 생성 스크립트: scripts/gen-path-filters.mjs\n *\n * CodeRabbit이 기본으로 리뷰에서 제외하는 경로 ${rows.length}개.\n */\n\nexport const DEFAULT_PATH_FILTERS = [\n${rows
    .map(([p, d]) => `  '${p}', // ${d}`)
    .join('\n')}\n] as const\n`,
)
console.log(`생성 완료: ${rows.length} 패턴`)
