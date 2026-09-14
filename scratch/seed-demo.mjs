import {
  finishReview,
  openDb,
  saveFindings,
  saveRejected,
  startReview,
  upsertRepo,
} from '@veriqo/store'

const db = openDb()
upsertRepo(db, {
  repoId: 'github.com/dongjun/veriqo',
  path: '/Users/me/veriqo',
  defaultBranch: 'main',
})

const base = {
  file: 'packages/core/src/review/run.ts',
  lineStart: 712,
  lineEnd: 719,
  type: 'Potential issue',
  category: 'functional correctness',
  effortEffort: 'low',
  effortReward: 'high',
  confidence: 900,
  verdict: 'CONFIRMED',
  suggestedPatch: null,
  comment: null,
  estimatedReviewMinutes: null,
  reachability: null,
  exploitability: null,
}

// 런 1: success — 4섹션이 전부 채워지게
const a = startReview(db, {
  reviewKey: 'k-success',
  repoId: 'github.com/dongjun/veriqo',
  patchId: 'p1',
  trigger: 'cli',
  provider: 'local-claude-code',
}).review
saveFindings(db, [
  {
    ...base,
    id: 'c1',
    reviewId: a.id,
    severity: 'critical',
    category: 'security and privacy',
    file: 'packages/daemon/src/server.ts',
    lineStart: 118,
    lineEnd: 125,
    shortSummary: 'CSRF 토큰이 타이밍 안전 비교를 쓰지 않는다',
    summary: '토큰 비교가 === 이므로 길이·접두사에 따라 응답 시간이 달라진다',
    failureScenario:
      '로컬 페이지가 토큰 후보를 반복 전송하면 응답 시간 차이로 앞 바이트부터 알아낼 수 있다',
    agentPrompt:
      'packages/daemon/src/server.ts 118-125 줄의 토큰 비교를 crypto.timingSafeEqual 로 바꾸라. 길이가 다르면 먼저 거부하라.',
    provenance: { dimension: 'security', verifiedBy: 'adversarial-verify' },
    reachability: 'internal',
    exploitability: 'difficult',
    suggestedPatch:
      "--- a/packages/daemon/src/server.ts\n+++ b/packages/daemon/src/server.ts\n@@ -118,7 +118,9 @@\n-    if (c.req.header('X-Veriqo-Token') !== token) {\n+    const given = c.req.header('X-Veriqo-Token') ?? ''\n+    if (!timingSafeEqualStr(given, token)) {\n       return c.json({ error: 'CSRF 토큰이 없거나 틀렸다' }, 403)\n     }",
  },
  {
    ...base,
    id: 'c2',
    reviewId: a.id,
    severity: 'critical',
    category: 'data integrity and integration',
    file: 'packages/store/src/reviews.ts',
    lineStart: 140,
    lineEnd: 152,
    shortSummary: 'saveFindings 가 트랜잭션 밖에서 부분 실패할 수 있다',
    summary: '루프 중간에 던지면 일부 finding 만 저장된다',
    failureScenario:
      'provenance JSON 이 직렬화 불가한 값을 담으면 3번째 행에서 던지고 앞 2개만 남는다 — 다음 캐시 조회가 불완전한 결과를 재사용한다',
    agentPrompt:
      'saveFindings 의 루프 전체를 db.$client.transaction 으로 감싸고, 부분 실패 시 전부 되돌리라.',
    provenance: { dimension: 'correctness', verifiedBy: 'adversarial-verify' },
  },
  {
    ...base,
    id: 'm1',
    reviewId: a.id,
    severity: 'major',
    shortSummary: 'gated 가 스코프 밖에서 참조될 수 있다',
    summary: 'catch 블록에서 gated 를 읽으면 TDZ 오류가 난다',
    failureScenario:
      'applyGate 가 던지면 catch 의 finishReview 가 gated.held 에 접근해 ReferenceError 로 원래 오류를 가린다',
    agentPrompt: 'gated 를 try 밖에 let 으로 선언하고 catch 에서는 옵셔널 체이닝으로 읽으라.',
    provenance: { dimension: 'logic', verifiedBy: 'adversarial-verify' },
  },
  {
    ...base,
    id: 'm2',
    reviewId: a.id,
    severity: 'major',
    category: 'performance and scalability',
    file: 'packages/dashboard/src/App.tsx',
    lineStart: 168,
    lineEnd: 180,
    shortSummary: '진행 중 폴링이 필터 변경마다 재시작된다',
    summary: 'filter 가 의존성에 있어 인터벌이 초기화된다',
    failureScenario:
      '사용자가 필터를 빠르게 토글하면 4초 인터벌이 매번 리셋되어 진행 중 리뷰의 갱신이 영구히 지연된다',
    agentPrompt: 'filter 를 ref 로 읽어 인터벌 의존성에서 빼라.',
    effortEffort: 'low',
    effortReward: 'low',
    provenance: { dimension: 'performance', verifiedBy: 'adversarial-verify' },
  },
  {
    ...base,
    id: 'p1',
    reviewId: a.id,
    severity: 'major',
    verdict: 'PLAUSIBLE',
    file: 'packages/dashboard/src/useEvents.ts',
    lineStart: 44,
    lineEnd: 52,
    shortSummary: 'SSE error 이벤트에 data 가 없을 수 있다',
    summary: '연결 끊김과 서버 오류를 data 유무로 구분하는 것이 브라우저마다 다를 수 있다',
    failureScenario:
      'Safari 가 error 이벤트에 빈 문자열 data 를 실으면 연결 상태가 잘못 내려간다 — 다만 실제로 그러는지 확인하지 못했다',
    agentPrompt: 'error 이벤트 구분을 readyState 로 하라. CLOSED 면 연결 문제다.',
    provenance: { dimension: 'stability' },
  },
  {
    ...base,
    id: 'n1',
    reviewId: a.id,
    severity: 'minor',
    type: 'Refactor suggestion',
    category: 'maintainability and code quality',
    file: 'packages/dashboard/src/App.tsx',
    lineStart: 262,
    lineEnd: 262,
    shortSummary: '항상 같은 값을 내는 삼항 연산자',
    summary: "className={selected === undefined ? 'app' : 'app'} 은 분기가 없다",
    failureScenario:
      '동작은 맞지만 독자가 조건에 의미가 있다고 읽는다 — 다음 편집자가 클래스를 잘못 바꾼다',
    agentPrompt: 'App.tsx 262 줄의 삼항을 className="app" 으로 바꾸라.',
    effortEffort: 'low',
    effortReward: 'low',
    provenance: { dimension: 'maintainability', linterSource: 'biome:noUselessTernary' },
  },
  {
    ...base,
    id: 'n2',
    reviewId: a.id,
    severity: 'trivial',
    type: 'Nitpick',
    category: 'maintainability and code quality',
    file: 'packages/dashboard/src/main.tsx',
    lineStart: 10,
    lineEnd: 10,
    shortSummary: '주석 오타 — 좌비 → 좀비',
    summary: '주석에 오타가 있다',
    failureScenario: '동작에 영향은 없으나 주석을 검색으로 찾을 때 걸리지 않는다',
    agentPrompt: 'main.tsx 10 줄의 좌비를 좀비로 고치라.',
    effortEffort: 'low',
    effortReward: 'low',
    provenance: { dimension: 'maintainability' },
  },
])
saveRejected(db, a.id, [
  {
    file: 'packages/core/src/triage.ts',
    dimension: 'logic',
    summary: 'severityRank 가 none 을 처리하지 않는다',
    rebuttal:
      'SEVERITY_RANK 에 none: 0 이 있다 — 타입이 Record<Severity, number> 이므로 누락이 불가능하다',
  },
])
finishReview(db, a.id, {
  status: 'success',
  costUsdMicros: 6_850_000,
  inputTokens: 412_000,
  outputTokens: 38_000,
  cacheReadTokens: 1_200_000,
  durationMs: 84_800,
  toolsRan: 4,
  heldCount: 2,
})

// 런 2: error — "조용한 화면은 좋은 소식이 아니다" 배너 확인용
const b = startReview(db, {
  reviewKey: 'k-error',
  repoId: 'github.com/dongjun/veriqo',
  patchId: 'p2',
  trigger: 'hook',
  provider: 'local-claude-code',
}).review
finishReview(db, b.id, {
  status: 'error',
  statusDetail: '툴 락이 깨졌다: StructuredOutput 이 init 이벤트에 나타났다',
  costUsdMicros: 1_250_000,
  durationMs: 22_100,
  toolsRan: 4,
  heldCount: 0,
})

// 런 3: rate_limited
const c = startReview(db, {
  reviewKey: 'k-rate',
  repoId: 'github.com/dongjun/veriqo',
  patchId: 'p3',
  trigger: 'watch',
  provider: 'local-claude-code',
}).review
finishReview(db, c.id, {
  status: 'rate_limited',
  statusDetail: '5시간 한도에 도달했다. 14:30 에 재시도하라',
  costUsdMicros: 3_100_000,
  durationMs: 41_000,
})

// 런 4: skipped
const d = startReview(db, {
  reviewKey: 'k-skip',
  repoId: 'github.com/dongjun/veriqo',
  patchId: 'p4',
  trigger: 'watch',
  provider: 'local-claude-code',
}).review
finishReview(db, d.id, {
  status: 'skipped',
  statusDetail: '문서·락파일만 바뀌었다 (--no-skip-rules 로 강제할 수 있다)',
})

// 런 5: success 인데 결함 0 — Ready 화면
const e = startReview(db, {
  reviewKey: 'k-clean',
  repoId: 'github.com/dongjun/veriqo',
  patchId: 'p5',
  trigger: 'cli',
  provider: 'local-claude-code',
}).review
finishReview(db, e.id, {
  status: 'success',
  costUsdMicros: 890_000,
  durationMs: 18_400,
  toolsRan: 4,
  heldCount: 0,
})

// 런 6: running — 진행 중 배너
const f = startReview(db, {
  reviewKey: 'k-running',
  repoId: 'github.com/dongjun/veriqo',
  patchId: 'p6',
  trigger: 'cli',
  provider: 'local-claude-code',
}).review

console.log(
  JSON.stringify({
    success: a.id,
    error: b.id,
    rate: c.id,
    skip: d.id,
    clean: e.id,
    running: f.id,
  }),
)
