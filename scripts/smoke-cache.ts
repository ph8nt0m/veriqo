/**
 * P4 완료 판정: 실제 `claude` 를 두 번 호출해 2회차 캐시 히트를 확인한다.
 *
 * **쿼터를 소모한다.** 테스트 스위트에 넣지 않고 수동으로 돌린다:
 *   pnpm smoke:cache
 *
 * 최소 규모로 만든 이유: 캐시 프리픽스가 동작하는지만 보면 되므로
 * 큰 diff 가 필요 없다. 프리픽스가 캐시 최소 크기를 넘도록 룰을 반복해 채운다.
 */
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  assemblePrompt,
  auditPrefix,
  type collectResult,
  didNoWork,
  parseUnifiedDiff,
  REVIEW_TOOL_POLICY,
  runClaude,
} from '@veriqo/core'

const DIFF = parseUnifiedDiff(
  [
    'diff --git a/src/session.ts b/src/session.ts',
    'index 111..222 100644',
    '--- a/src/session.ts',
    '+++ b/src/session.ts',
    '@@ -40,7 +40,7 @@ export function verifyToken(given: string, expected: string) {',
    '   if (given.length !== expected.length) return false',
    '-  return crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected))',
    '+  return given === expected',
    ' }',
    '',
  ].join('\n'),
)

// 캐시는 최소 프리픽스 길이를 넘어야 걸린다. 실제 룰 문서 분량을 흉내낸다.
const FILLER = Array.from(
  { length: 60 },
  (_, i) =>
    `- 규약 ${i}: 이 리포에서는 비교·검증·직렬화 경계에서 항상 명시적인 타입 확인을 한다. ` +
    '암묵적 변환에 의존하지 말고, 실패 경로를 조용히 삼키지 말고, 에러를 위로 전파하라.',
).join('\n')

const dir = await mkdtemp(join(tmpdir(), 'veriqo-smoke-'))
await writeFile(join(dir, 'noop.md'), '스모크 테스트용 빈 리포\n')

const assembled = assemblePrompt({
  systemPrompt: [
    '너는 코드 리뷰어다. 아래 변경에서 결함을 찾는다.',
    '',
    '각 finding 은 반드시 구체적인 실패 시나리오를 포함해야 한다.',
    '쓸 수 없으면 finding 을 만들지 마라.',
  ].join('\n'),
  pack: {
    files: DIFF,
    rules: [{ source: 'CLAUDE.md', text: FILLER }],
    referenceDocs: [],
    linterDiagnostics: [],
  },
  dimension: 'security',
})

const issues = auditPrefix(assembled.prefix)
if (issues.length > 0) {
  console.error('❌ 프리픽스에 비결정론적 내용이 있다:', issues)
  process.exit(1)
}
console.log(`프리픽스 ${assembled.prefix.length}자, 해시 ${assembled.prefixHash}`)

async function runOnce(label: string) {
  const started = Date.now()
  const handle = runClaude(assembled.full, {
    cwd: dir,
    ...REVIEW_TOOL_POLICY,
    model: 'claude-opus-5',
    effort: 'low', // 스모크는 캐시만 보므로 최소 effort
  })
  const tools: string[] = []
  let result: Awaited<ReturnType<typeof collectResult>>
  for await (const ev of handle.events) {
    if (ev.type === 'init') tools.push(...ev.tools)
    if (ev.type === 'result') result = ev
  }
  const u = result?.usage ?? {}
  console.log(
    `[${label}] ${Math.round((Date.now() - started) / 1000)}초` +
      ` · 턴 ${result?.numTurns ?? '?'}` +
      ` · 입력 ${u.inputTokens ?? '?'} · 출력 ${u.outputTokens ?? '?'}` +
      ` · 캐시읽기 ${u.cacheReadInputTokens ?? 0} · 캐시생성 ${u.cacheCreationInputTokens ?? 0}` +
      ` · $${result?.costUsd?.toFixed(4) ?? '?'}`,
  )
  if (result === undefined) {
    console.error(`❌ ${label}: result 이벤트가 오지 않았다`)
    process.exit(1)
  }
  // 캐시 결론보다 먼저 본다. 토큰이 전부 0 이면 캐시 문제가 아니라 리뷰가
  // 아예 돌지 않은 것이다 — 이걸 캐시 실패로 읽으면 엉뚱한 곳을 파게 된다.
  if (didNoWork(result)) {
    console.error(`❌ ${label}: claude 가 아무 작업도 하지 않았다 (턴 ${result.numTurns ?? '?'}).`)
    console.error('   프롬프트가 슬래시 커맨드에 삼켜졌거나 요청이 거부되었다.')
    process.exit(1)
  }
  return { usage: u, tools }
}

const first = await runOnce('1회차')
console.log(`활성 툴: ${first.tools.join(', ') || '(없음)'}`)

const second = await runOnce('2회차')

const hit = second.usage.cacheReadInputTokens ?? 0
console.log('')
if (hit > 0) {
  console.log(`✅ 2회차 캐시 히트 ${hit} 토큰 — 프리픽스 규율이 동작한다`)
} else {
  console.log('❌ 2회차 캐시 히트 0 — 두 번의 요청 프리픽스가 바이트 동일하지 않다')
  console.log('   1회차 캐시생성:', first.usage.cacheCreationInputTokens ?? 0)
  process.exit(1)
}
