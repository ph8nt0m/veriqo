# Veriqo 실행 계획 — Phase 분할

[roadmap.md](roadmap.md)는 **범위**(무엇을 만드나)를, 이 문서는 **실행 순서**(어떤 순서로, 무엇을 검증하며)를 다룬다.
결정 근거는 [adr/](adr/README.md), 패리티 사실은 [research/04](research/04-full-doc-read-findings.md).

## 의존성 그래프

```
P0 리포 골격
 ├─→ P1 설정(config) ──────────────┐
 ├─→ P2 diff 정규화 + patchId ─────┤
 └─→ P3 저장소(store) ─────────────┤
                                   ├─→ P4 프로바이더 + 프롬프트 조립
                                   │    └─→ P5 Finding + 단일 차원  ◀━ 첫 수직 슬라이스
                                   │         └─→ P6 차분 하네스     ◀━ 측정 도구
                                   │              ├─→ P7 6차원 + 검증
                                   │              ├─→ P8 정적분석 계층
                                   │              └─→ P9 SCM 게시
                                   │                   ├─→ P10 Walkthrough 전체
                                   │                   ├─→ P11 데몬 + watch + 대시보드 A  ◀━ 매일 쓰는 상태
                                   │                   └─→ P12 명령어 표면
                                   │                        ├─→ P13 게이팅
                                   │                        ├─→ P14 Finishing Touches
                                   │                        └─→ P15 Learnings
                                   │                             ├─→ P16 Change Stack B/C/D
                                   │                             └─→ P17 Issues + Security
```

**멈춰도 유용한 지점 3개**: **P5**(CLI로 로컬 리뷰) · **P11**(매일 쓰는 상태) · **P14**(수정까지 자동)

## 크기 표기
`S` 반나절 이하 · `M` 1~3일 · `L` 1주 내외 · `XL` 2주 이상

---

# Track A — 코어 (P0~P6): 작동하는 최소

## P0 · 리포 골격 `S`
**목표**: `pnpm build && pnpm test`가 통과하는 빈 모노레포.

- `git init` · pnpm workspace · tsconfig base · tsup · vitest · biome
- 13 패키지 스텁: `core`(프로바이더 포함 — ADR-0012) `config` `store` `tools` `commands` `checks` `touches` `issues` `security` `daemon` `cli` `dashboard` `plugin`
- GitHub Actions: typecheck + test + build
- `.veriqo/` 자체 설정(Veriqo가 Veriqo를 리뷰하게 될 것)

**완료 판정**: CI 녹색. 패키지 간 import 경로가 동작.

**실제 결과 (2026-09-13)**: ✅ 완료
- 스택: Node 24 · pnpm 11.22 · TypeScript 5.9 · **tsc -b(project references) 증분 빌드** · vitest 3.2 · biome 2.5
- **ADR-0012의 tsup에서 벗어남** — 13 패키지 라이브러리 빌드는 composite `tsc -b`가 증분·d.ts·의존 순서를 모두 해결한다. tsup은 `cli`/`daemon` 단일 바이너리를 만들 P11에서 도입한다
- 크로스 패키지 import를 실제로 검증하는 스모크 테스트 (`core`가 `config`·`store`를 import)
- vitest는 **dist가 아니라 소스를 alias** — 빌드 없이 테스트해도 stale하지 않다
- `.coderabbit.yaml` 자체 설정 작성 (Veriqo가 Veriqo를 리뷰할 때 쓸 것. `config`·`diff` 패키지에 path_instructions)
- `pnpm check` = lint → build → test 통과

---

## P1 · 설정 (`config`) `M` — **가장 먼저 해야 한다**
**목표**: 실제 CodeRabbit 사용자의 `.coderabbit.yaml`이 수정 없이 파싱된다.
**왜 먼저인가**: 모든 패키지가 설정을 읽는다. 나중에 바꾸면 전부 고쳐야 한다.

- ⭐ `reference/coderabbit-schema.v2.json`(329 경로)에서 **빌드 타임에 TS 타입 생성** — 손 전사 금지
- Ajv 런타임 검증 + **오류에 라인·설정 경로·기대값 표시**(`cr config validate` 동형)
- **8단계 계층 병합 엔진** (ADR-0006): global overrides → 리포 YAML → central → UI → 기본값
- **타입별 머지 규칙**: Objects deep merge / Arrays **child-first + `path`·`label`·`name`·`id`·`key` dedup** / Scalars child 승
- **출처 추적** — 각 값이 어느 레이어에서 왔는지 (`configuration` 명령의 주석용)
- `inheritance` 체인 (기본 false, false/미설정 레벨에서 중단)
- **설정은 feature 브랜치에서 읽는다** (fork PR만 target 브랜치)
- `path_filters` 기본 무시 ~100 패턴 + minimatch
- **Code guidelines 11종 감지 + 디렉터리 스코핑 + `applyTo` 객체형**
- 룰 길이 제약 (`path_instructions` ≤20,000자 등 키별)

**완료 판정**
1. `docs/` 조사의 샘플 설정(Django·Expo·Mintlify) 3개가 오류 없이 파싱
2. `veriqo config show`가 출처 라벨과 함께 해석된 YAML을 출력
3. 스키마 위반 설정이 라인 번호와 함께 거부됨
4. 골든 테스트: 계층 3단 머지 결과가 ADR-0006의 예시와 일치

**실제 결과 (2026-09-13)**: ✅ 완료 — **테스트 77개**
- 스키마 → **TS 타입 6,813줄 빌드 타임 생성** (`gen:types`). `gen:schema`로 원본 재다운로드 + diff 경고
- Ajv 2020 `useDefaults` — 스키마의 **모든 중첩 객체에 `default: {}`** 가 있어 기본값이 캐스케이드한다. Veriqo가 기본값을 따로 관리하지 않는 근거
- 검증 오류에 **YAML 라인·컬럼** 부착 (`yaml` LineCounter + instancePath → 노드 매핑)
- 계층 병합 + 출처 추적. ADR-0006의 머지 예시를 그대로 재현하는 골든 테스트
- **기본 제외 패턴 137개** 문서에서 자동 생성 (`gen:path-filters`). ~100개로 추정했던 것보다 많았다
- Code guidelines 11종 + 디렉터리 스코핑 + `applyTo` 객체형 + 크로스 리포 참조 스킵 + **가이드라인 오용 감지**
- 로더: 파일 탐색 4종(`.veriqo.yaml` 우선) · 레이어 스택 · **레이어별 검증 후 병합**(오류에 파일·라인이 붙게) · 병합으로만 생기는 오류만 추가 보고
- **공식 샘플 3개가 수정 없이 파싱됨** — P1의 핵심 판정 통과
- 부수 성과: **스키마 정독으로 문서 오류 4건 추가 발견**. 손 전사를 하지 않기로 한 ADR-0006 결정이 실제로 오류를 막았다

---

## P2 · diff 정규화 + patchId (`core`) `M` — **유일한 진짜 난제**
**목표**: 같은 변경이 언제나 같은 `patchId`를 낸다.
**왜 독립인가**: 설정·저장소와 무관하게 순수 함수로 만들 수 있다. 병렬 진행 가능.

- diff 수집: 추적 변경 / `--committed` / `--uncommitted` / `--include-untracked` / `--base` / `--base-commit` / `--dir`
- 스코프 플래그 충돌을 **실행 전에 거부** (`--committed` + `--uncommitted` 등)
- 정규화 → `patchId = sha256(normalizedUnifiedDiff)`
- `reviewKey = repo:patchId:configHash:rulesHash:engineVersion`
- ⭐ **리뷰 이벤트 회계** (ADR-0003): 푸시 단위. force-push·rebase·amend가 같은 diff면 **재리뷰하지 않는다** (CodeRabbit 대비 우위)

**완료 판정** — 골든 케이스 7종에서 patchId가 의도대로 동작
`rebase`(불변) · `amend`(내용 같으면 불변) · `force-push`(불변) · **공백만 변경**(설정에 따라) · 파일 이동 · 이름 변경 · 모드 변경

**실제 결과 (2026-09-13)**: ✅ 완료 — **테스트 49개** (골든 26 + 정규화 23)
- 골든 7종 전부 통과. **`git patch-id --stable` 로 교차 검증**해 자체 정규화가 git 과 같은 결론에 도달함을 확인
- **정규화가 버리는 것**: blob SHA · hunk 헤더 라인 번호 · 함수 컨텍스트 힌트 · 파일 순서
  **남기는 것**: 경로 · 모드 변경 · 추가/삭제/컨텍스트 내용과 순서 · 변경 종류 · hunk 경계
- `ignoreWhitespace` / `ignoreContext` 옵션으로 정규화 강도 조절
- 스코프 플래그 충돌을 **실행 전에** 거부 (CodeRabbit CLI 동형)
- **기본 브랜치 자동 감지 + merge-base** — base 를 주지 않아도 브랜치의 변경만 본다. base 가 앞으로 나아가도 안정적
- untracked 파일은 `git diff --no-index` 로 "새 파일 추가" diff 로 변환. gitignore 존중
- 발견한 버그 2건: **trailing newline 이 hunk 마다 팬텀 컨텍스트 라인을 만들던 것**(테스트가 잡았다), 린터가 **기본 브랜치 감지 미구현**을 미사용 파라미터로 잡아낸 것

---

## P3 · 저장소 (`store`) `S`
**목표**: 리뷰 이력과 findings가 영속된다.

- SQLite + Drizzle + **WAL** + 마이그레이션
- 테이블: `repos` `reviews`(**`reviewKey` UNIQUE**) `findings`(`id` UNIQUE) `rejected_candidates` `feedback` `rule_proposals` `dismissals` `security_learnings` `agent_transcripts`
- 대용량은 `blobs/` 파일 + DB에 경로·해시
- 보존 정책 + `veriqo prune`

**완료 판정**: 마이그레이션 up/down. 데몬+CLI 동시 접근 테스트. 같은 `reviewKey` 삽입이 거부됨.

**실제 결과 (2026-09-13)**: ✅ 완료 — **테스트 45개** (store 24 + Finding 타입 21)
- **계획 조정**: `Finding` 타입 정의를 P5 → **P3로 당겼다.** DB 스키마가 Finding 형태를 알아야 하는데 원래 계획은 순서가 거꾸로였다. ADR-0007에 enum이 확정돼 있어 추측이 아니다
- `Finding` 타입 + **ADR-0021 severity 조정 알고리즘 구현** (internal 1단계 하향, unreachable/theoretical low 상한). 문서의 표를 테이블 기반 테스트로 전수 검증
- 이모지 배지 상수 (🔒🩺🗄️🎯🚀📐 + 🔴🟠🟡🔵⚪) — P9 게시에서 쓴다
- `findingId`는 **라인 번호를 넣지 않는다**. 주변 편집으로 흔들리면 무시 결정과 중복 억제가 무효화된다
- SQLite 9 테이블. **`reviewKey` UNIQUE 가 멱등성을 DB 레벨에서 강제** — 우회 삽입도 거부됨을 테스트
- **`success` 만 재사용 대상**. skipped·error·rate_limited·cancelled 는 재리뷰한다 (ADR-0020)
- WAL + busy_timeout + foreign_keys ON. **두 커넥션 동시 읽기·쓰기 + 같은 키 경합을 실제로 테스트**
- 무시(dismissal)를 별도 테이블로 둬서 finding 을 덮어써도 유지된다
- `precisionStats` — REJECTED 비율. 5% 미만이면 Stage 2 가 일하지 않는다는 신호 (ADR-0009)
- drizzle 의 `$client` 로 raw 핸들 접근. 자체 `$raw` 래퍼를 만들다가 이미 있는 것을 발견했다

---

## P4 · 프로바이더 + 프롬프트 조립 (`providers`) `M`
**목표**: Claude가 실제로 호출되고, 캐시가 히트한다.

- `claude` CLI 서브프로세스 + `--output-format stream-json --include-partial-messages`
- 이벤트 정규화: `system/init`(capabilities로 기능 감지) · `api_retry`(error 카테고리) · `finding` · `heartbeat` · `complete` · `error`
- **취소 시맨틱**: `interrupt()`/SIGINT로 턴 종료 → 프로세스 정리 (SIGTERM 금지)
- Opus + effort `xhigh` (**`--effort` 플래그** — 프롬프트 슬래시 커맨드가 아니다)
- ⭐ **프롬프트 조립기 — 캐시 프리픽스 규율** (ADR-0014 §5)
  안정 구간(시스템 프롬프트 → 룰 정렬 직렬화 → 참조문서 → 변경파일 → 린터진단 → PR메타) → **차원 지시문은 항상 마지막**
  타임스탬프·랜덤 ID 금지. JSON 키 정렬

**완료 판정**
1. 실제 리포에서 1회 리뷰가 완주
2. ⭐ **회귀 테스트 단정: 같은 입력 2회 실행 시 2회차 `cache_read_input_tokens > 0`**
3. 취소가 부분 결과를 남기지 않음

### 실제 결과 (2026-09-13, 커밋 예정)
`packages/core/src/prompt/assemble.ts` · `provider/{claude,events}.ts` · `scripts/smoke-cache.ts`, **60 테스트**

| 판정 | 결과 |
|---|---|
| 1. 1회 리뷰 완주 | ✅ 턴 1, 출력 1,360 토큰, 활성 툴 `Glob, Grep, Read` |
| 2. 2회차 캐시 히트 | ✅ **11,799 토큰** (캐시 생성 0, $0.1319 → $0.0472) |
| 3. 취소가 부분 결과 없음 | ✅ SIGINT → `init` 만 관측, `result` 없음 |

**발견한 버그 3개 (전부 조용히 실패하는 종류였다)**

1. **`/effort low\n\n<프롬프트>` 가 프롬프트 전체를 삼켰다.** `num_turns: 0` · `$0` ·
   `model: "<synthetic>"` 인데 **exit 0 · `is_error: false`** 로 통과한다. 처음엔 스모크
   스크립트가 "프리픽스가 깨졌다"고 진단했지만 `input_tokens` 까지 0이었다는 게
   단서였다 — 캐시 문제가 아니라 리뷰가 안 돈 것이다. → `--effort` 플래그로 교정,
   `didNoWork()` 판정 추가 (ADR-0001).
2. **읽기 전용 락이 실제로는 열려 있었다.** `allowedTools` 는 집합을 닫지 않는다.
   `init.tools` 에 `Task`·`Workflow`·`CronCreate`·`SendMessage`·`RemoteTrigger`·
   `ReadMcpResourceTool` 등 **26개**가 살아 있었다. `--tools` 로 집합을 닫고
   `--strict-mcp-config` 로 MCP 를 막고, `init` 이벤트로 **실측 검증**한다
   (`ToolLockError`). → ADR-0010 §2 교정.
3. **SessionStart 훅이 캐시 프리픽스를 오염시켰다.** 훅이 `additionalContext` 로
   "플러그인 업데이트 있음" 문구를 주입한다 — 실행 시점마다 바뀐다. `--safe-mode` 가
   훅·플러그인·MCP·CLAUDE.md 를 모두 끈다. → ADR-0014 §5 교정.

**부수 성과**: `--safe-mode --restricted --strict-mcp-config` 로 **OAuth 를 유지하면서**
훅·MCP·설정 파일 격리가 된다는 것을 실측했다(훅 발화 0개). ADR-0010 이 "구독 경로는
격리 불가, 신뢰 목록이 유일한 방어"라고 본 전제가 뒤집혔다 — 신뢰 판정은 유지하되
다중 방어의 한 겹으로 내려간다.

**P5 로 넘긴 것**: 테스트에서 플레이키했던 취소 테스트를 고정 `sleep(200)` 대신
이벤트 도착 대기로 바꿨다. 느린 머신에서 `init` 을 읽기 전에 취소가 스트림을 닫았다.

---

## P5 · Finding 스키마 + 단일 차원 `M` ◀━ **첫 수직 슬라이스**
**목표**: `veriqo review`가 실제 finding을 낸다.

- ⭐ `Finding` 타입 — **정확한 enum** (ADR-0007 2차 개정)
  `type`: Nitpick / Potential issue / Refactor suggestion
  `severity`: critical / major / minor / trivial / info / none
  `category`: 6개 고정 vocabulary
  `effort`: effort×reward 2×2
  `codegenInstructions` · `estimatedReviewMinutes` · `provenance`
- `--json-schema`로 구조화 출력 강제. **`failureScenario` 필수** — 못 쓰면 finding이 생성되지 않는다
- 안정적 `id` 해시 (patchId + 파일 + 정규화 스니펫 + category. **라인 번호 제외**)
- `correctness` 차원 프롬프트
- ~~읽기 전용 권한 락~~ → **P4 에서 완료** (`REVIEW_TOOL_POLICY`: `--tools` 로 집합 폐쇄 + `--strict-mcp-config` + `--safe-mode` + `--restricted` + `dontAsk` + `init` 실측 검증). P5 는 이 정책을 쓰기만 한다
- CLI 렌더러: 텍스트 + `--json` + `--dry-run`

**완료 판정**
1. 실제 리포에서 `failureScenario`를 갖춘 finding이 나온다
2. 재실행 시 `reviewKey` 캐시 히트로 재분석하지 않는다
3. `Write`/`Edit` 가 **툴 목록에 아예 없다** (`init.tools` 로 확인 — P4 의 `ToolLockError` 가 회귀를 잡는다)

### 실제 결과 (2026-09-13)
`core/src/review/{schema,run,render}.ts` · `cli/src/{cli,review-command}.ts`, **36 테스트** (누적 268)

검증 시나리오: off-by-one 버그(`i < xs.length` → `i <= xs.length`)를 심은 임시 리포.

| 판정 | 결과 |
|---|---|
| 1. failureScenario 를 갖춘 finding | ✅ 🔴 Critical 1개, 확신 99%, 올바른 제안 패치까지 |
| 2. 재실행 캐시 히트 | ✅ **27.7초 → 0.38초**, claude 미호출, 같은 finding |
| 3. Write/Edit 부재 | ✅ `init.tools` = `["Glob","Grep","Read","StructuredOutput"]` |

리뷰어가 `Read`·`Grep` 으로 호출자를 실제로 찾아 `mean()` 도 함께 NaN 이 된다는
전파 경로를 지적했다 — ADR-0005 의 "인덱싱 없이 에이전틱 탐색"이 의도대로 동작한다.

**발견한 버그 2개**

1. **`--json-schema` 는 파일 경로가 아니라 인라인 JSON 이다.** 경로를 주면
   `--json-schema is not valid JSON` 으로 실패한다. P4 의 `jsonSchemaFile` 옵션이
   그 자체로 버그였다 → `jsonSchema: unknown` 으로 교체.
2. **`--json-schema` 는 `StructuredOutput` 툴을 자동으로 주입한다.** `--tools` 로
   통제되지 않으므로 허용 목록에 넣어도 소용없다. P4 의 툴 락이 이걸 잡아
   첫 실제 리뷰를 중단시켰다 — **락이 의도대로 작동한 것이다.** 구조화 출력을
   요청한 경우에만 이 툴을 허용하도록 검증을 정교화했다.

**설계 판단 기록**
- `runReview(db: Db | undefined, …)` — `--dry-run` 은 DB 를 열지 않는다. 가짜 객체를
  넘기는 대신 계약을 타입에 드러냈다.
- 경로 필터를 **patchId 계산 전에** 적용한다. 걸러낸 파일이 patchId 에 들어가면
  필터를 고쳐도 캐시가 무효화되지 않는다.
- 스키마를 어긴 후보는 **finding 단위로** 거부한다. 전부 버리면 리뷰 한 번이
  통째로 날아가고, 전부 통과시키면 `failureScenario` 게이트가 무의미해진다.
  거부된 것은 `rejected_candidates` 에 기록한다 (ADR-0009 정밀도 계측의 입력).
- 종료 코드는 실행 성공 여부만 나타낸다. finding 존재로 실패시키지 않는다 —
  게이팅은 P12 의 `--fail-on` 이다.

### 도그푸딩 — Veriqo 로 Veriqo 의 P5 코드를 리뷰했다

`veriqo review --base-commit 59f7334 --dir packages/core/src/review --model claude-opus-5`
→ 3분 10초, $1.25, **finding 4개. 전부 진짜 버그였고 전부 고쳤다.**

| # | severity | 내용 | 검증 |
|---|---|---|---|
| 1 | 🔴 Critical | `auditPrefix` 를 프리픽스 **전체**에 걸어서, 리뷰 대상 코드에 UUID·`/tmp` 경로·타임스탬프가 있으면 리뷰가 중단된다 | 재현 성공 → 고침 |
| 2 | 🟠 Major | `--force` 가 이전 review 행에 덮어써서, 이번에 보고되지 않은 옛 finding 이 캐시 조회에서 **부활**한다. 실패 시 멀쩡한 캐시가 error 로 덮어씌워진다 | 회귀 테스트 → 고침 |
| 3 | 🟡 Minor | 같은 id 의 finding 을 접지 않아 출력 개수와 DB 개수가 갈린다 | 회귀 테스트 → 고침 |
| 4 | 🟡 Minor | 오류 경로가 usage 를 기록하지 않아 실제 지출이 DB 에서 0 으로 보인다 | 회귀 테스트 → 고침 |

**#1 이 가장 중요하다.** 전제 자체가 틀렸다 — 감사의 목적은 Veriqo 가 실행마다
달라지는 값을 주입하는 것을 막는 것이고, 리뷰 대상 코드는 **입력**이라 같은 입력이면
같은 바이트다. 리뷰어는 `auditPrefix` 의 독스트링이 "테스트와 개발 모드에서"라고
용도를 한정하는데 실행 경로에서 하드 실패로 쓰고 있다는 모순까지 지적했다.
→ `AssembledPrompt.auditable` (Veriqo 생성 섹션만) 추가. ADR-0014 §5 교정.

**#4 를 고치다가 내 수정이 불완전한 것을 테스트가 잡았다.** 오류 경로에 usage 를
넘기도록 고쳤지만 `isError` 검사가 회계보다 **먼저** 있어서 실패한 차원 자신의
지출은 여전히 사라졌다. 회계를 판정보다 앞으로 옮겼다.

도그푸딩 비용 $1.25 로 Critical 1개 + Major 1개를 잡았다. CodeRabbit 한 달치($24)면
19회 돌릴 수 있다 — 이 프로젝트를 만든 이유가 이 숫자다.

파이프라인 통합 테스트를 추가했다: `ReviewRequest.executable` 로 가짜 `claude` 를
주입해 쿼터 없이 전 경로(git diff → 필터 → patchId → reviewKey → 프로바이더 →
스키마 검증 → DB)를 검증한다. 위 회귀 4건이 여기 들어 있다.

> **여기서 멈춰도 쓸 수 있다** — 로컬 CLI 리뷰가 동작한다.

---

## P6 · 차분 하네스 `M` ◀━ **이후 모든 품질 작업의 기준**
**목표**: CodeRabbit과 비교할 수치가 생긴다.
**왜 지금인가**: 품질 작업(P7 이후)을 측정 없이 하면 회귀가 조용하다.

- ⭐ `cr review --show-prompts`로 **CodeRabbit 프롬프트 수집** → `benchmarks/reference-prompts/`
- 같은 PR에 Veriqo + CodeRabbit 나란히 실행 → 출력 대조 리포트 (finding 수·category 분포·겹침·고유)
- 시드 버그 스위트 15~30 케이스 (실제 겪은 버그 유형 위주)
- 지표: 탐지율 · PR당 코멘트 수 · REJECTED 비율 · 캐시 히트율 · 지연
- `docs/benchmarks/`에 결과 커밋

**완료 판정**: 기준선 수치 1세트 확보. **프롬프트 변경 전후를 비교할 수 있다.**

### 실제 결과 (2026-09-14)
`benchmarks/{cases,score,run,coderabbit}.ts`, **36 테스트**

**한 것**
- 시드 버그 스위트 **18케이스** (P6 목표 15~30). 차원별: correctness 8 · security 3 ·
  data-integrity 3 · blast-radius 2 · project-rules 2 · intent-gap 1(보류)
- `pnpm bench` — 케이스를 임시 git 리포로 만들어(before 커밋 → after 워킹 트리)
  실제 리뷰를 돌리고 채점한다. `--case` / `--dimension` / `--out` 지원
- 채점 로직을 `score.ts` 로 분리해 테스트했다 — **기준선 수치 전부가 이 판정에
  기대므로** 판정이 틀리면 숫자 전부가 틀린다. 케이스 정의 건전성 검사도 넣었다
  (기대 파일이 실제로 있는지, 라인 범위가 파일 길이 안인지, after≠before)
- 지표: 탐지율 · 케이스당 finding · 시드 무관 finding · 스키마 위반율 ·
  캐시 히트 · 중위 지연 · 비용
- `benchmarks/coderabbit.ts` — `cr --agent` 파서 + 결과 대조 로직 (테스트 완료)

**판정 기준의 한계를 문서에 남겼다**: 탐지 = 시드 위치(±2줄) 겹침 + 키워드 1개 이상.
"위치만 맞음"을 따로 세는 이유는 같은 줄을 엉뚱한 이유로 지적한 것을 탐지로
세면 탐지율이 부풀려지기 때문이다.

**툴 스크립트 타입체크를 추가했다** — `tsconfig.tools.json` + `pnpm typecheck:tools`.
`benchmarks/`·`scripts/` 가 `tsc -b` 솔루션 밖에 있어서 지금까지 타입 검사를
전혀 받지 않고 있었다. 채점 로직 같은 실코드가 검사 밖에 있으면 안 된다.

### 기준선 수치 (2026-09-14, Opus 5)

`docs/benchmarks/2026-09-14-baseline.md` · 원시 결과 `2026-09-14-raw.json`

| 지표 | 값 |
|---|---|
| 탐지율 (결함 21케이스) | **100%** (21/21) |
| 오탐율 (대조군 8케이스) | **0%** (0/8) |
| 중위 지연 | 28.8초 |
| 총 비용 | $2.32 (케이스당 $0.080) |

**측정 조건 주의**: 이 수치는 **적대적 검증 없이**, effort 를 명시하지 않은 채
(= `claude` CLI 기본 등급) 수집했다. P7 이 검증을 켜고 Opus+xhigh 기본값을
박았으므로 **다음 실행과 직접 비교할 수 없다.** 이 교훈으로 원시 결과에 수집
조건(엔진·모델·effort·검증 여부·언어)을 함께 저장하게 고쳤다 — 조건을 안 적으면
리포트가 조용히 거짓말을 한다.

**⚠️ 이 기준선은 천장에 붙어 있다.** 100% 는 자랑이 아니라 **측정 한계**다 —
이 상태로는 회귀만 볼 수 있고 개선은 볼 수 없다. 케이스가 대부분 작은 파일에
결함 하나뿐이라 너무 쉽다. 프롬프트를 손대기 전에 더 어려운 케이스(방해 코드,
큰 파일, 교차 파일 추론, 미묘한 조건)를 넣어야 기준선이 다시 유용해진다.
리포트가 이 경고를 자동으로 출력한다.

**대조군을 나중에 추가했다.** 처음 18케이스는 전부 결함 케이스여서 탐지율 100%
가 나왔는데, 그것만으로는 **"전부 탐지"와 "전부 플래그"를 구별할 수 없다.**
오탐율 분모가 없으면 탐지율은 의미가 없다. 대조군 8개(동작이 같은 리팩터, 겉보기에
위험하지만 안전한 코드, 결함을 고친 변경, 호출자를 전부 갱신한 시그니처 변경 등)를
넣어 0% 오탐을 확인했다 — 이제 탐지율이 의미를 갖는다.

### 하네스가 첫 실행에서 찾아낸 것 2가지

**1. 채점 기준이 맞게 찾은 것을 미탐지로 세고 있었다.**
`cross-file-invariant-break` 에서 리뷰어는 계약이 깨진 **호출자** 쪽을 지적했는데
나는 계약을 **바꾼** 파일만 정답으로 두었다. blast-radius 에서는 오히려 호출자
쪽이 더 쓸모 있는 지적이다. → `DefectExpectation.locations` 를 배열로 바꿔
"정당한 위치 여럿" 을 허용했다.

**2. `language` 설정이 프롬프트에 들어가지 않는 실제 제품 버그.**
`shallow-copy-mutation` 은 정확히 탐지했으나 **영어로 답했다.** 원인: `language`
는 설정 스키마에 있고 `configHash` 에도 넣는데 **프롬프트에는 넣지 않았다.**
설정을 읽어만 두고 쓰지 않으면 설정이 거짓말이 된다 (Veriqo 자신의
`.coderabbit.yaml` 이 `language: ko-KR` 이다). → `systemPrompt(config)` 로
`language`·`tone_instructions` 를 프롬프트에 반영. 벤치마크도 언어를 고정한다.

### 수집과 채점을 분리했다 (`--save-raw` / `--from-raw`)

위 2번을 고친 뒤 재채점해야 했는데, 채점 기준을 고칠 때마다 Opus 29회를 다시
돌리면 매번 $2.3 와 15분이 나간다. 원시 finding 을 JSON 으로 남기고
`--from-raw` 로 재채점하면 **공짜**다. 실제로 이 기능으로 "미탐지 1건이 언어
문제였을 뿐"임을 0원에 확인했다 (95% → 100%). 프롬프트 변경 전후 비교도
저장된 결과끼리 하면 된다.

### ⛔ CodeRabbit 대조는 사용자 결정이 필요하다

코드는 준비했지만 **돌리지 않았다.** 세 가지가 필요하다:

1. **서드파티 CLI 설치** — `curl -fsSL https://cli.coderabbit.ai/install.sh | sh`
2. **CodeRabbit 계정 인증** — `cr auth login` (브라우저)
3. **코드 외부 전송 동의** — `cr` 은 클라우드 백엔드의 프론트엔드다. 리뷰 대상
   코드가 **CodeRabbit 서버로 올라간다.** Veriqo 를 만든 이유 중 하나가
   "코드가 서드파티 SaaS 로 가지 않는 것"이므로, 대조를 위해 그 원칙을 한 번
   깨는 것이 맞는지는 내가 정할 일이 아니다.

대조 없이도 **Veriqo 자신의 기준선은 확보했다** — 프롬프트 변경 전후 비교라는
P6 의 핵심 목적은 달성했다. CodeRabbit 절대 수치 비교만 남아 있다.

추가 미확인 사항: `cr --agent` finding 에 **라인 번호 필드가 문서에 없다.**
파서는 `lineStart`/`startLine`/`line` 을 모두 보고, 라인이 없으면 파일 단위로
맞춘 뒤 그 건수를 따로 보고한다 (겹침 과대평가 방지).

---

# Track B — 패리티 산출물 (P7~P11)

## P7 · 6차원 팬아웃 + 적대적 검증 `L`
- 차원 6개: correctness · security · data-integrity · blast-radius · project-rules · intent-gap
- Stage 2 적대적 검증 — **모든 finding** 대상, Opus + xhigh
- Stage 1→2 파이프라이닝 (차원 완료 즉시 검증 시작)
- `rejected_candidates` + 반증 근거 저장
- `--effort max`(검증 2회)

**완료 판정**: P6 하네스로 탐지율 상승 + **REJECTED 비율 5% 이상**(검증이 실제로 일함)

### 실제 결과 (2026-09-14)
`core/src/review/{pool,verify}.ts` + `run.ts` 팬아웃, **누적 528 테스트**
기준선: `docs/benchmarks/2026-09-14-p7-verified.md` (원시 `-p7-raw.json`)

| | P6 (검증 없음, effort 미지정) | P7 (검증 켬, Opus+xhigh) |
|---|---|---|
| 탐지율 | 100% (21/21) | **100% (21/21)** |
| 오탐율 | 0% (0/8) | **0% (0/8)** |
| 중위 지연 | 28.8초 | **84.8초** |
| 총 비용 | $2.32 | **$6.85** |
| 검증 판정 | — | CONFIRMED 22 · PLAUSIBLE 1 |
| **기각률** | — | **0%** |

**완료 판정 1(탐지율 상승): 달성 불가 — 이미 천장이었다.** 100% 에서 올라갈 곳이 없다.

**완료 판정 2(기각률 5% 이상): 미달. 그리고 이 스위트로는 측정할 수 없다.**
시드 케이스의 결함은 전부 **실재하는** 결함이므로 검증이 전부 확정하는 것이
정답이다. 기각할 잘못된 후보가 애초에 생기지 않는다. 대조군 8개도 Stage 1 에서
이미 finding 0개라 검증이 기각할 것이 없었다.

**정직한 결론: 검증이 정밀도를 올린다는 증거가 아직 없다.** 이 스위트에서
검증은 시간 3배·비용 3배를 쓰고 탐지율·오탐율을 **하나도 바꾸지 못했다.**

측정할 수 있게 된 것 하나: **도달 가능성 프롬프트 수정이 실제로 먹혔다.**
수정 전 실측은 CONFIRMED 0 / PLAUSIBLE 전부였고, 수정 후 22/23 이 CONFIRMED 다.
"공개 함수는 그 자체가 진입점" 기준이 없으면 판정이 한 값으로 쏠린다.

**그래서 다음에 할 것** (P6 하네스의 진짜 빈칸):
Stage 1 이 **잘못된 후보를 실제로 만드는** 케이스가 필요하다 — 겉보기에
버그처럼 보이지만 호출자·타입·가드가 이미 막고 있는 코드. 지금 대조군은
"깨끗하고 깨끗해 보이는" 코드라서 Stage 1 이 그냥 통과시킨다. 필요한 것은
"깨끗한데 버그처럼 보이는" 코드다. 그게 있어야 기각률이 0 이 아닌 값을 갖고,
검증의 가치를 숫자로 말할 수 있다.

실제 리포에서는 다르게 나왔다: Veriqo 자신의 코드를 6차원으로 리뷰했을 때
finding 14개 중 **CONFIRMED 12 · PLAUSIBLE 2** 였다. 기각은 역시 0 이었다.

---

## P8 · 정적분석 2계층 (`tools`) `L`
- 프로젝트 툴체인 감지 → 있으면 **그대로(as-is)** 실행
- 없으면 **profile 기반 설정 생성** (⭐ 툴별 chill/assertive 룰 매핑 — research/04 §tools)
- ⭐ **"이미 CI에서 돌면 스킵"** — GitHub Actions/GitLab CI/CircleCI/Azure Pipelines 설정 파싱
- ⭐ **툴별 allow-list + fail-closed 스킵** (ESLint 플러그인 allow-list, RuboCop `inherit_gem`, Pylint `init-hook`, golangci-lint 버전 unsafe 등)
- **툴이 이해하는 확장자의 변경 파일이 있을 때만 호출**
- 변경 라인 진단만 필터링 + **린터가 이미 잡은 것은 리뷰어 프롬프트에서 제외**
- 프로비저닝: 버전 고정 매니페스트 → `~/.local/share/veriqo/tools/`
- 1차 15종 → 60+ 전체는 P16

**완료 판정**: 프로젝트 설정이 있는 리포에서 프로젝트 룰이 적용되고, CI에서 이미 도는 툴이 스킵된다.

### 진행 (2026-09-14) — 1차: 판정 계층

`packages/tools/src/{safety,ci,registry,skip,diagnostics}.ts`, **88 테스트**

실행·프로비저닝 **전에** 판정 계층을 먼저 만들었다. 툴을 돌리는 코드는 판정이
틀리면 위험해지는데, 판정은 순수 함수라 쿼터·설치 없이 전부 테스트할 수 있다.

**한 것**
- **툴 15종 레지스트리** — 확장자 / 설정 파일 / 필요한 프로젝트 구조 /
  profile(chill·assertive) 인자. research/04 §tools④ 의 룰 매핑을 그대로 옮겼다.
- **공급망 안전 검사** (ADR-0010 의 린터 경로). 문서화된 정책이 있는 6종을 구현:
  ESLint(플러그인 allow-list 8 카테고리) · RuboCop(`inherit_from`/`inherit_gem`/
  allow-list 15) · Pylint(`init-hook`/`load-plugins`) · golangci-lint(플러그인·
  preset) · Oxlint(`jsPlugins`) · Biome(패키지 extends·플러그인).
  설정을 **실행하지 않고 텍스트로** 스캔한다 — 실행하는 순간 이미 늦다.
- **CI 중복 감지** — 4개 플랫폼 설정에서 이미 도는 툴을 찾아 스킵한다.
  보수적으로 짰다: 주석 처리된 스텝은 무시하고(사용자가 CI 에서 껐다면 리뷰어가
  해 주길 기대한다), `npm run lint` 같은 간접 호출은 잡지 않는다(그 스크립트가
  무엇을 하는지 알 수 없고, 추측해서 스킵하면 리뷰가 조용히 비어진다).
- **스킵 판정 9종을 전부 기록**한다. "왜 이 툴이 안 돌았나"는 가장 자주 나오는
  질문이고, 조용히 스킵하면 리뷰가 빈 이유를 알 수 없다.
- **변경된 줄 필터** — PR 이 건드리지 않은 기존 위반을 들고 오면 변경 하나에
  수백 개가 붙는다. 진단 정렬은 결정론적이어야 한다(캐시 프리픽스에 들어간다).

**테스트가 잡은 내 버그 3개**
1. `"plugins": [...]` — JSON 은 키가 인용부호로 감싸이는데 정규식이 `plugins\s*:`
   여서 **JSON ESLint 설정의 플러그인을 전부 놓쳤다.** 안전 검사가 통과해 버렸다.
2. RuboCop `require:` 파싱에서 `\s*` 가 **개행을 넘어** 다음 줄의 리스트 항목을
   본문으로 빨아들였다 → allow-list 안의 gem 을 거부했다.
3. Biome 빈 플러그인 배열 `[]` 을 "플러그인 있음"으로 봤다 — `[^\]]*\S` 의 `\S`
   가 닫는 대괄호 자체를 먹는다.

### 진행 2차: 실행·파싱 계층

`packages/tools/src/{parse,execute}.ts`, **134 테스트 누적**

- **출력 파서 8종.** 6종은 **실제 툴을 돌려 형식을 확인**했다 (biome · ruff ·
  shellcheck · hadolint · yamllint · oxlint). eslint · golangci-lint 는 이 머신에
  없어 문서 기준이고, 코드에 그렇다고 표시해 두었다 — `--json-schema` 가 파일
  경로가 아니라는 걸 실측으로만 알아낸 경험(ADR-0001) 때문이다.
- **다운로드하지 않는다.** 프로젝트 `node_modules/.bin` → PATH 순으로 이미 있는
  것만 쓴다. 리포가 고정한 버전이 시스템 것보다 정확하다(버전이 다르면 룰 해석이
  달라진다). 버전 고정 프로비저닝은 사용자 동의가 필요한 별개 단계다.
- **셸을 거치지 않는다.** `execFile` 에 인자 배열을 준다. 파일명 앞에 `--` 를 넣어
  `-` 로 시작하는 파일명이 옵션으로 해석되는 것도 막는다. 회귀 테스트로
  `a.ts; touch pwned` 가 실행되지 않음을 확인한다.
- **종료 코드 0이 아닌 것을 실패로 보지 않는다.** 거의 모든 린터가 위반을 찾으면
  1 을 낸다. 실패 판정은 "출력이 없다" 로 한다.

**실측이 잡은 버그 2개**
1. **macOS 심볼릭 링크로 모든 진단이 조용히 버려졌다.** `/var` 는 `/private/var`
   의 링크다. ruff 는 realpath 를 내는데 우리 `repoRoot` 가 `/var/...` 라
   상대 경로가 `../../..` 로 시작 → "리포 밖" 판정 → 변경된 줄 필터가 전부 버린다.
   진단이 0개로 보이지만 **툴은 정상 동작했다** — 가장 찾기 어려운 실패 형태다.
   → `ParseContext.repoRootAliases` 로 realpath 표기를 함께 본다.
2. `ENOENT` 를 "실행 파일 없음"으로만 해석했다. **`cwd` 가 없어도 ENOENT 다** —
   둘을 뭉개면 설치된 툴을 "없다"고 오진해 설치를 권하게 된다.

**진행 (2026-09-16)**: 프로비저닝 기반 + 리뷰 연결 완료.
- `veriqo tools` — 매니페스트 10종(npx·uvx·go·바이너리), 버전 전부 고정.
  **`--install` 만으로는 아무것도 받지 않는다** — 무엇이 어디에 생기는지
  보여주고 `--yes` 를 따로 요구한다. 실측으로 확인(캐시 디렉터리 생성 안 됨).
- 러너 우선순위: **프로젝트 `node_modules/.bin` > PATH > 프로비저닝 캐시.**
  뒤집으면 리포의 설정·suppression 과 안 맞는 버전이 돌아 엉뚱한 진단이 나온다.
- 진단 → 컨텍스트 팩 연결은 이미 돼 있었다 (`run.ts` 의 `linterDiagnostics`).

**완료**: 매니페스트 32종(버전·자산 이름 실측), profile 룰 매핑.

profile 은 **설정 파일을 생성하지 않는다.** 조사표(research/04 §tools④)를 다시
읽으니 프로파일 차이가 대부분 설정 생성이 아니라 **출력 필터**였다 — Flake8 은
chill 에서 error 만, RuboCop 은 양쪽에서 `Naming` cop 제외, SQLFluff 는 chill 에서
좁은 룰셋. 그래서 두 갈래로 구현했다:

- CLI 로 룰 선택이 되면 **인자로** 줄인다 (`profileArgs`) — 애초에 안 도는 것이 빠르다
- 안 되면 **파싱 뒤 필터** (`PROFILE_RULES`) — 리포에 설정이 있어 그대로 쓰는
  경우에도 프로파일은 걸려야 한다

정말로 설정 생성이 필요한 툴(detekt·Regal·PHPStan)은 아직 레지스트리에 없다.
없는 툴의 설정 생성기를 미리 쓰지 않는다.
(현재 10종 / 문서 60+). 매니페스트를 늘리는 것은 기계적인 작업이고 위험이
낮다 — 툴마다 릴리스 자산 이름만 확인하면 된다.

---

## P9 · SCM 게시 (`scm` in core) `M`
- `gh` CLI 연동: diff · PR메타 · **기존 코멘트**(중복 억제)
- Walkthrough **upsert** (`reviewKey` 마커) — 새로 달지 않는다
- 인라인 코멘트 (`finding.id` 마커, 해결 시 스레드 resolve)
- ⭐ **이모지 배지 렌더링** — 코멘트는 category 배지로 시작 (🔒🩺🗄️🎯🚀📐 + 🔴🟠🟡🔵⚪)
- ⭐ **Prompt for AI Agents 블록** (`enable_prompt_for_ai_agents` 기본 true) — Autofix의 전제
- `suggestedPatch` → suggestion 블록 (**`git apply --check` 게이트**, new 쪽 라인 앵커 필수)
- 상태 체크 3상태 + ⭐ **레이트리밋 시 "통과하는" 체크**
- ⭐ **`merge_group` 웹훅 처리** (합성 커밋에 체크 게시, 리뷰 재실행 없음)
- 게시 실패 시 재시도 큐 (findings는 이미 SQLite에 있다)

**완료 판정**: 내 PR에 CodeRabbit과 나란히 붙여 **구조가 동형**인지 P6 하네스로 대조.

### 진행 (2026-09-14) — GitHub 어댑터 + 게시 표면
`core/src/scm/{types,render,patch,github}.ts` · `cli/src/post-command.ts`, **78 테스트**

**한 것**
- `veriqo pr <번호|URL>` — PR 을 리뷰하고 워크스루·인라인·상태 체크를 게시한다.
- **`gh` CLI 경유. 토큰을 읽거나 저장하지 않는다** — ADR-0001 의 `claude` 취급과
  같은 원칙이다. 미인증이면 설치·로그인만 안내하고 대리 인증을 시도하지 않는다.
- **마커 기반 멱등성.** 워크스루는 `reviewKey` 마커가 달린 코멘트를 PATCH 하고
  (새로 달지 않는다), 인라인은 `finding.id` 마커로 중복을 건너뛴다.
- **이모지 배지** — 코멘트 첫 줄이 category + severity 배지다.
- **`Prompt for AI Agents` 블록 기본 활성** (`enable_prompt_for_ai_agents` 기본
  true, research/03). Autofix 의 전제다.
- **suggestion 2중 관문**: `git apply --check` + 앵커 범위 일치. 하나라도
  통과하지 못하면 제안을 만들지 않고 **사유를 사용자에게 말한다.** GitHub 은
  suggestion 을 커밋 가능한 제안으로 렌더하므로, 정렬이 어긋나면 사용자가 버튼
  한 번으로 코드를 깨뜨린다.
- **인라인 코멘트를 리뷰 하나로 묶어 보낸다.** 코멘트마다 API 를 때리면
  레이트리밋에 닿고 절반만 게시된 애매한 상태가 남는다.
- **상태 체크 기본은 발견이 있어도 통과**시킨다 (`neutral`). `--fail-on` 을 줘야
  failure 다 — 리뷰 도구가 기본으로 머지를 막으면 사람들이 도구를 끈다.
- **레이트리밋 코멘트**: 체크는 통과시키되 코멘트가 "리뷰되지 않았다"를 명시한다.
  체크만 보면 "이상 없음"으로 오해하기 때문이다 (research/04 §rate-limits).
- `--dry-run` 은 SCM 에 **어떤 쓰기도 하지 않고** 무엇을 올릴지만 보여준다.

**실측**: `gh pr view --json` 과 코멘트 API 응답 형태를 실제 공개 리포로 확인한 뒤
파서를 썼다. 쓰기는 가짜 `gh` 로만 검증했다 — 실제 PR 에 아무것도 올리지 않았다.

**린터가 잡은 설계 결함**: `upsertWalkthrough(pr, reviewKey, body)` 에서 `reviewKey`
가 미사용이었다. 마커는 이미 `body` 에 렌더되어 있으니 파라미터가 불필요해 보이지만,
**본문에 마커가 없으면 다음 리뷰가 그 코멘트를 찾지 못해 중복을 만든다.** 그래서
파라미터를 없애지 않고 **본문 마커와 일치하는지 검증**해 조용한 중복을 큰 오류로 바꿨다.

**남은 것 (2026-09-16 갱신)**:

- ~~실제 PR 게시 검증~~ — 했다. `acme/veriqo-gate-check#1` 에 워크스루·
  PR 설명 갱신·인라인 코멘트·상태 체크를 실제로 올렸다 (P13 완료 판정 참조).
- ~~`merge_group` 웹훅 처리~~ — **웹훅 대신 폴링으로** 했다. 로컬 데몬이 공개
  엔드포인트를 열지 않는 것이 ADR-0013 의 선택이므로, 조직 폴링마다
  `gh-readonly-queue/*` 브랜치를 보고 원 PR 의 체크를 합성 커밋으로 옮긴다.
  **리뷰를 다시 돌리지 않는다.**

  ⚠️ **ref 형식은 실측하지 못했다.** 머지 큐를 켜려면 조직 룰셋이 필요한데
  이 계정에서 `merge_queue` 룰 생성이 422 로 거부됐다. 읽기 경로
  (`matching-refs` · 커밋 상태 조회)는 실제 리포로 확인했고, 파싱은 **못
  읽으면 건너뛰도록** 짰다 — 엉뚱한 커밋에 통과 체크를 다는 것이 큐가
  막히는 것보다 훨씬 나쁘다.
- 게시 실패 재시도 큐, 스레드 resolve 자동화, CodeRabbit 구조 동형 대조.

---

## P10 · Walkthrough 전체 + PR 설명 `M`
- ⭐ **PR 설명에 요약 직접 쓰기** + `summary` 플레이스홀더 치환 + 제목 자동생성
- Walkthrough 11 섹션: changed_files_summary(관련 변경 행 통합) · sequence_diagrams · **effort 1~5 + 분 추정** · related_issues · assess_linked_issues · related_prs · suggested_labels(+auto_apply, instructions, mutually_exclusive_groups) · suggested_reviewers(⭐ 근거 6단계) · review_status · review_details/progress
- **poem(기본 false)** + **in_progress_fortune** + collapse_walkthrough
- `profile` 3단계 정확한 의미 — **quiet은 버리지 않고 접힌 섹션으로 재배치**
- `tone_instructions`(≤250자) · `language`(ko) · `slop_detection`(첫 전체 리뷰만)
- ⭐ `fileChangeLimit` 300 (path filter 제외 후)

**완료 판정**: 11 섹션이 전부 렌더되고 토글이 동작. quiet/chill/assertive 차이가 육안으로 구분된다.

### 실제 결과 (2026-09-14)
`core/src/scm/{walkthrough,description}.ts` · `core/src/review/summarize.ts`, **누적 652 테스트**

**렌더와 생성을 분리했다.** 섹션 배치는 순수 함수(설정 토글 전부 테스트 가능),
내용 생성은 별개 `claude` 호출이다. 섞으면 토글 동작을 테스트할 수 없다.

- **11 섹션 + 독립 토글.** 스키마 기본값을 그대로 따른다. `poem` 만 기본 false 다 —
  문서 본문은 true 라고 적었지만 **스키마가 false** 이고 스키마가 정본이다 (ADR-0006).
- **`quiet` 은 finding 을 버리지 않고 옮긴다.** critical·major 만 인라인에 두고
  나머지를 워크스루의 접힌 섹션으로 재배치한다. 게이트(버림)와 profile(재배치)을
  분리해 구현했다 (ADR-0009). 테스트가 `inline + collapsed === 원래 개수` 를 단정한다.
- **PR 설명 쓰기** — 원래 설계에 없던 패리티 항목이다. 플레이스홀더가 있으면 그
  자리에, 없으면 하단에 append. 우리 구간을 마커로 감싸 **재생성 시 그 안만
  교체**한다 (사용자가 구간 밖에 쓴 내용을 지우지 않는다). 5회 재생성해도 구간이
  늘어나지 않음을 테스트로 단정한다.
- `high_level_summary: false` 여도 **플레이스홀더가 있으면 삽입한다** — 문서 명시.
  사용자가 자리를 지정했다면 그게 더 강한 의사표시다.
- **제목은 플레이스홀더일 때만 건드린다.** 설명과 달리 제목은 사용자가 신중히 쓴
  것일 가능성이 높고 덮어쓰면 되돌리기 번거롭다.
- `fileChangeLimit` 300 초과 시 리뷰를 거부하지 않고 **그 사실을 워크스루에 적는다** —
  조용히 일부만 리뷰하면 사용자가 전부 봤다고 오해한다.
- 워크스루 생성이 **차원들과 프리픽스를 공유한다.** 시스템 프롬프트만 다르므로
  입력이 거의 전부 캐시에서 읽힌다. 워크스루를 위해 컨텍스트를 다시 보내지 않는다.
- **켜진 섹션만 요청한다.** 끈 섹션을 생성하면 토큰·시간을 버리고 모델이 억지로
  채운다.
- 워크스루 생성 실패는 리뷰를 막지 않는다 — finding 이 본체다.

**실측**: 2차원 + 워크스루를 실제로 돌렸다 ($0.42). 생성된 요약이 스스로
"변경 의도가 커밋 메시지·PR 본문 어디에도 없어 관측된 동작 변화만 정리했다"고
한계를 밝혔다 — "확실하지 않으면 비워 둔다" 지시가 먹혔다.

**남은 것 (2026-09-16 갱신)**:

- ~~관련 이슈·관련 PR·제안 리뷰어 생성~~ — 했다. **모델에게 묻지 않는다** —
  git 히스토리·이슈 목록·CODEOWNERS 는 사실이고, 사실을 물으면 그럴듯한
  거짓이 온다. 리뷰어 이름을 지어내면 없는 동료에게 리뷰를 요청하게 된다.
  - 관련 PR: `git log --format=%s` 의 `(#123)` — 오프라인·결정론적
  - 제안 리뷰어: 근거 6단계 중 **4개**(CODEOWNERS · 현재 리뷰어 · 최근
    기여자 · 설정). ④⑤(리포/작성자 과거 리뷰어)는 과거 PR 을 전수 조회해야
    해서 안 했고, 그 사실을 코드 주석에 적었다

    ⚠️ **처음 커밋했을 때 이 문장은 거짓이었다.** `configuredReviewers` 는
    타입과 사용처만 있고 **아무도 넘기지 않는 죽은 코드**여서 실제로는 3개
    였다. 자기 리뷰(아래 CodeRabbit 실측 비교)가 잡았다 — 문서와 코드가
    어긋난 것을 사람이 아니라 리뷰어가 먼저 봤다.
  - 관련 이슈: BM25. **이슈가 10개 미만이면 내지 않는다** — 실측에서 이슈가
    2개인 리포가 무관한 PR 과 17개 어휘를 겹쳤는데 전부 `를`·`한다`·`했다`
    같은 조사·어미였다. 표본이 작으면 df 가 문법을 못 걸러낸다
- ~~라벨 자동 적용, `labeling_instructions` 상호배타 그룹~~ — 했다.
  제안 라벨을 설정으로 좁히고(`constrainLabels`), `auto_apply_labels` ·
  `auto_assign_reviewers` 로 실제로 붙인다. **둘 다 기본 꺼짐** — 켜 놓고
  잊으면 남의 PR 에 라벨이 붙고 리뷰어가 불린다.

  상호배타 그룹은 **선언 순서가 앞선 것을 남긴다.** 스키마 예시가
  `{ risk: ['critical', 'high', 'medium', 'low'] }` 로 심각도 내림차순이라,
  뒤엣것을 남기면 `critical` 과 `low` 가 같이 제안됐을 때 `low` 가 붙는다.
- `review_progress`, `slop_detection` 은 하지 않았다. slop 은 공개 리포에
  들어오는 스팸 PR 대응이라 개인 조직 용도에 해당이 없다.

---

## P11 · 데몬 + watch + 대시보드 A `L` ◀━ **매일 쓰는 상태**
- 데몬: Hono · `127.0.0.1` · SSE 진행률 · 포트 자동 할당
- CLI → 데몬 위임 (없으면 단발 실행)
- ⭐ `veriqo watch` 폴링 60초 → PR 자동 리뷰 + **superseded 처리**(head 변경 시 취소·재시작, 5분 내 3회 클러스터 경고)
- `veriqo install-hook` (pre-push, 기본 비차단)
- 트리거 게이팅 전체 (라벨/작성자/브랜치/draft/`autoPauseAfterReviewedCommits`)
- 대시보드 티어 A: findings **4축 분류** · **Needs your attention 4섹션**(triage 순서) · **merge readiness**(밴드4 + confidence3 + drivers) · **severity 단일 필터** + resolved/outdated/봇 숨김
- ⭐ **런 결과 5상태** 표시 (success만 findings — 조용한 화면을 좋은 소식으로 읽지 않게)
- 노이즈 게이트 (`minConfidence` `strictness` severity임계 무시목록) + 스킵 규칙(문서만/락파일만/봇 PR)
- `veriqo trust` · 시크릿 마스킹 · `rate_limit` 장애 처리

**완료 판정 (게이트)**: 2주간 매일 pre-push + PR 자동 리뷰를 켜 두고 **코멘트가 거슬리지 않는다.** 통과 못 하면 P12로 가지 않고 게이트를 조인다(차원·모델은 내리지 않는다).

### 진행 (2026-09-14) — 노이즈 게이트 + 시크릿 마스킹

완료 판정이 "2주간 매일 써 보고 거슬리지 않는다"는 **시간 기반**이라 지금 판정할
수 없다. 그 판정을 좌우하는 것부터 만들었다.

`core/src/review/gate.ts` · `core/src/prompt/mask.ts`, **누적 709 테스트**

**시크릿 마스킹 (ADR-0010 §4) — 실제 보안 구멍이었다.**
diff 는 모델 제공자로 나가는데 마스킹이 **구현되어 있지 않았다.** "로컬"이
"아무것도 나가지 않는다"는 뜻이 아니다.
- 알려진 형식 9종(개인키 블록·AWS·GitHub·Slack·Google·OpenAI·Anthropic·JWT·URI
  비밀번호) + **시크릿처럼 생긴 키에 대입된 긴 값**.
- **엔트로피로 판단하지 않는다.** 그러면 해시·체크섬·base64 데이터·UUID 가 다
  걸려 리뷰가 불가능해진다. 과대 마스킹 방지 테스트를 과소 마스킹 테스트와 같은
  무게로 썼다.
- 치환은 **타입 표식**이다. 원문 해시를 쓰지 않는다 — 해시도 유출 경로다.
- 결정론적·멱등이다. 두 번 마스킹해도 표식이 겹치지 않는다 (캐시 프리픽스 유지).
- `patchId` 는 **마스킹 전** diff 로 계산한다. 마스킹 결과가 캐시 키에 섞이면
  마스킹 규칙을 고칠 때마다 전체 캐시가 무효화된다.
- 무엇을 몇 개 가렸는지 **사용자에게 보고한다.** 조용히 지우지 않는다.
- 테스트가 잡은 버그: `sk-` 가 `sk-ant-` 보다 먼저 매칭돼 Anthropic 키가
  `OPENAI_KEY` 로 표시됐다. 가려지긴 하지만 타입 보고가 틀렸다.

**게시 게이트 (ADR-0009 §4)**
- `strictness` 1~3 (기본 2) · `minConfidence` (기본 0.7) · severity 임계 ·
  `PLAUSIBLE` 보류 · 무시 목록.
- **기본값은 조용한 쪽이다.** 조사에서 "기본이 수다스럽다"가 공통 불만이었다.
- **검증이 돌지 않았으면 `PLAUSIBLE` 보류를 강제로 끈다.** 검증 없이는 전부
  PLAUSIBLE 이므로 보류하면 아무것도 게시되지 않는다 — 조용한 게 아니라 고장이다.
- **게이트는 버리고 profile 은 재배치한다.** 게이트가 보류한 것은 워크스루의
  접힌 섹션에도 나오지 않는다. 둘을 섞지 않는다.
- 버리지만 **왜 버렸는지 남긴다** (`result.held` + 이유). "왜 조용한가"에
  답할 수 있어야 한다. 렌더러가 "결함 없음"과 "게이트가 N개 보류"를 구별해 쓴다.
- 건너뛰기 규칙: 문서만·락파일만·둘 조합. **조용히 건너뛰지 않고** 이유를
  남긴다 — 리뷰가 안 돈 것과 결함이 없는 것은 다르다 (ADR-0020 5상태).
- `--strictness` · `--min-confidence` · `--no-skip-rules` 플래그.

### 진행 2차: `install-hook` + `trust`

`core/src/{hook,trust}.ts` · `store/src/repos.ts` · `cli/src/admin-commands.ts`,
**누적 732 테스트**

- **`veriqo install-hook` 은 기본 비차단이다.** 훅이 푸시를 막으면 `--no-verify`
  가 습관이 되고 그러면 훅이 있으나 없으나 같아진다. `--blocking` 으로 막을 수 있다.
- **남의 훅을 덮어쓰지 않는다.** 마커로 감싼 우리 구간만 교체하거나 기존 훅 뒤에
  붙인다. 4회 설치해도 블록이 하나만 남음을 테스트로 단정한다. `--uninstall` 은
  우리 구간만 지우고 훅 파일은 남긴다.
- `core.hooksPath` 설정과 워크트리를 `git rev-parse --git-path hooks` 로 반영한다.
- 훅은 `command -v veriqo` 로 먼저 확인한다 — 훅이 커밋된 리포를 다른 머신에서
  클론했을 때 푸시가 깨지면 안 된다.
- **`veriqo trust` 는 리뷰를 거부하지 않는다.** P4 실측으로 `--safe-mode` 등이
  훅·MCP 를 실제로 격리한다는 것을 확인했으므로 거부는 과잉이고, 거부하면
  사용자가 신뢰 목록을 형식적으로 채운다. 대신 **경고에 "무엇이 막혀 있는지"를
  함께 쓴다** — "위험하다"만 말하면 무엇을 해야 할지 모르고 불필요하게 겁을 준다.
- 등록되지 않은 리포는 신뢰하지 않는다 (fail-closed).

### 진행 3차: `watch` + 트리거 게이팅

`core/src/watch/gating.ts` · `cli/src/watch-command.ts`, **누적 766 테스트**

- **폴링으로 한다** (ADR-0002). 1인 사용에서 고정 URL·GitHub App 을 세우는 비용이
  폴링 지연보다 크다. `--once` 로 cron 에서도 쓸 수 있다.
- 트리거 게이팅: draft · 봇 · 작성자 · 라벨(제외/필요) · base 브랜치(정규식 허용).
  **draft 를 라벨보다 먼저 본다** — "아직 보지 마라"가 더 명확한 신호다.
  잘못된 정규식에 던지지 않는다 (던지면 watch 루프가 멈춘다).
- `gh pr list` 의 `author.is_bot` 을 쓴다 — 로그인 이름 추측보다 정확하다.
- **같은 head 를 두 번 리뷰하지 않는다.** patchId 멱등성 앞에 head 비교를 둬서
  API 호출 자체를 줄인다.
- **푸시 클러스터**(5분 내 3회)면 리뷰를 미루고 알린다. 매번 리뷰하면 쿼터를
  태우고 코멘트가 쌓인다. **첫 관측은 푸시로 세지 않는다** — watch 를 켠 시점에
  이미 있던 PR 이 클러스터로 오인되면 안 된다.
- 건너뜀 이유를 **처음 볼 때만** 알린다. 매 회차 반복하면 로그가 쓸모없어진다.
- 한 PR 의 실패가 루프를 멈추지 않고, 실패한 head 는 다음 회차에 재시도한다.

### ⚠️ 취소가 ~25% 확률로 영구 대기하던 버그

`watch` 테스트를 돌리다 프로바이더 취소 테스트가 간헐 실패하는 것을 발견했고,
"환경 탓"으로 넘기지 않고 파고들어 **실제 제품 버그 3개**를 찾았다.

1. **`readline` 이터레이터가 끝나지 않았다.** 스트림을 `destroy()` 해도
   `for await (const line of rl)` 가 끝나지 않는 경우가 있다 (10회 중 2~3회).
   → `cancel()` 이 **인터페이스를 직접 닫는다**(`rl.close()`).
   이것이 근본 원인이었다. 취소가 멈추면 대시보드 취소 버튼이 먹통이 된다.
2. **`cancel()` 이 무한 대기할 수 있었다.** `await exitCode` 에 상한이 없었다.
   → SIGKILL 후에도 안 죽으면 포기하고 돌아온다.
3. **spawn 실패가 `events` 소비자에게 도달하지 않았다.** `exitCode` 만 reject 하면
   stdout 은 존재하지만 데이터가 오지 않아 소비자가 영구 대기한다.
   → 오류를 기록하고 스트림을 닫아 `iterate()` 가 던지게 했다.

`killAfterMs` 를 옵션으로 뺐다 — 기본 5초가 vitest 기본 타임아웃과 같아서
정상이지만 느린 취소 경로가 항상 타임아웃으로 보였다. 회귀 테스트로 취소가
에스컬레이션 한도 안에 끝나는 것을 단정한다. 전체 스위트 3회 연속 통과 확인.

### 진행 4차: 데몬 + triage 판단 계층

`core/src/triage.ts` · `packages/daemon/src/{discovery,server,views}.ts` ·
`cli/src/daemon-command.ts`, **누적 823 테스트**

**판단 계층을 먼저 만들었다** (`triage.ts`). 대시보드 UI 없이도 API 로 읽을 수
있고, 의미론이 틀리기 쉬운 부분이 전부 여기 있다:
- **merge readiness ≠ mergeability.** 전자는 "머지해야 하는가", 후자는 "머지가
  성공하겠는가". `mergeability` 를 계산하지 않는다 — 체크·충돌은 SCM 이 안다.
- **confidence 는 변경이 아니라 주장을 수식한다.** low-confidence "Ready" 는
  "판단할 근거를 못 봤다"는 뜻이므로 **증거의 부재로 취급**한다. 게이트 보류가
  많거나 정적분석이 안 돌면 Ready 여도 confidence 가 내려가고, rationale 이
  "diff 를 직접 읽으라"고 말한다.
- **PLAUSIBLE 은 severity 와 무관하게 `pending`** 이다 — "고쳐라"가 아니라
  "확인하라". 이것이 pending 섹션의 존재 이유다.
- **`success` 가 아닌 런은 밴드를 매길 근거가 없다.** rationale 이 "이 화면은
  문제 없음이 아니라 아무것도 말해주지 않았다"고 명시한다.
- **필터는 severity 하나뿐이다** (research/04 정정 C). category·type·effort 는
  읽는 라벨이며 필터가 아니다. 알 수 없는 severity 값은 무시한다 — 필터가 조용히
  전부를 걸러내면 빈 화면을 결함 없음으로 읽는다.
- drivers 는 이 스냅샷에서 전부 `open` 이다. `addressed`·`superseded` 는 스냅샷
  비교(P16)가 채운다 — 여기서 추측하지 않는다.

**데몬**: Hono · `127.0.0.1` 전용 · 포트 7391 자동 증가 · SSE · CSRF 토큰 +
Origin 검증. `--host` 로 바인딩을 넓히는 것은 **인증 없이 거부한다.**
죽은 데몬의 기록을 믿지 않고 지운다. 토큰 파일은 `0600` 이다.

### 실측이 잡은 버그 2개

1. **`--dimension` 이 데몬 경유 시 조용히 무시됐다.** 위임 본문이 `cwd`·`force`
   만 담고 있어서 6차원이 전부 돌았다. **데몬 존재 여부가 사용자에게 보이면 안
   된다**(ADR-0012)는 원칙 위반이다 — 같은 플래그가 데몬 유무로 다르게 동작했다.
   → `/api/review` 가 CLI 플래그 전부를 받고 위임이 전부 넘긴다.
2. **차원 간 중복이 대시보드에 두 번 떴다.** `findingId` 가 스니펫 해시라서
   correctness 와 security 가 같은 off-by-one 을 다른 스니펫으로 지적하면 id 가
   달라 둘 다 살아남았다. → `mergeAcrossDimensions` (같은 파일·겹치는 범위·같은
   category). 보수적으로 접고, 남기는 쪽은 확신이 높은 것이며, **어느 차원들이
   봤는지 provenance 에 기록한다** — 잃으면 차원별 정밀도를 측정할 수 없다.

### 진행 5차: 대시보드 티어 A (React + Vite SPA)

`packages/dashboard/` · `daemon/src/server.ts` · `store/src/reviews.ts`,
**누적 963 테스트**

데몬이 `dist/` 를 정적으로 서브한다. `--static` 없이도 뜬다 — 번들을
`require.resolve('@veriqo/dashboard/static')` 로 찾는다. 빌드되지 않았으면
`/` 가 **503 으로 이유를 말한다.** 조용한 404 는 데몬이 고장 난 것으로 보인다.

**브라우저 번들에 `@veriqo/core` 를 넣지 않는다.** 타입은 빌려 오지만
(`import type` 은 지워진다) 값을 임포트하면 `node:crypto`·`better-sqlite3` 가
딸려와 번들이 깨진다. 닫힌 어휘는 `src/vocab.ts` 에 **복제**하고
`vocab.test.ts` 가 core 와 글자까지 같은지 단정한다 — 사본을 두면서 드리프트를
막는 유일한 방법이다.

**화면이 지키는 것 넷**
- **런 6상태를 그대로 보여준다** (결과 5 + 진행 중). `success` 가 아니면 배너가
  뜨고 **닫을 수 없다.** 빈 화면 문구도 상태마다 다르다 — 성공한 빈 화면은 좋은
  소식이고 실패한 빈 화면은 정보 부재다. 런 목록에서도 `success` 가 아닌 행에는
  **개수를 쓰지 않는다** (`0` 이 "결함 없음"으로 읽히는 자리다).
- **merge readiness**: 밴드 4 + confidence 3 + drivers + rationale. 밴드마다 색이
  다르다 — 4개를 2색으로 줄이면 판정이 이진으로 무너진다. confidence 옆에 그것이
  **무엇을 수식하는지** 한 줄을 붙인다.
- **Needs your attention 4섹션, triage 순서.** 빈 섹션도 렌더한다 — 4개가 항상
  보여야 "Blockers 가 없다"와 "Blockers 섹션이 화면에 없다"를 구분한다.
- **필터는 severity 한 버킷씩.** category·type·effort 는 읽는 라벨이다.
  필터가 가린 수를 화면에 남기고, **readiness 는 필터 전 전체를 본다** — minor 만
  골라 본 사용자에게 Ready 라고 말하면 critical 을 숨긴 채 머지를 권하는 셈이다.

상세는 **실패 시나리오가 맨 위**다 (ADR-0004 — 그것이 finding 의 존재 자격이다).
provenance(차원·룰·린터·검증)와 수정 지시문·제안 패치가 따라온다.
상태는 URL 해시에 있다 (`#/reviews/12?severity=major&f=<id>`) — 리뷰 하나를 다시
열려고 클릭을 다시 밟게 하면 안 된다. 키보드는 `j/k ⏎ esc r 0`.

**폰트를 원격에서 받지 않는다.** 로컬 도구는 오프라인에서 떠야 하고, 리뷰 화면을
여는 것이 외부 요청을 만들면 안 된다. 시스템 폰트 스택을 쓴다.

**테스트 전략**: 판단은 순수 모듈(`banner`·`select`·`route`·`format`·`api`)로
빼서 브라우저 없이 검사하고, 컴포넌트는 `react-dom/server` 로 정적 렌더해
크래시를 잡는다. jsdom 을 붙이지 않는다. 그 위에 `tools/browser-check.mjs` 가
CDP 로 실제 Chrome 에 붙어 **마운트 여부**를 확인한다 — 훅·이펙트·SSE 가 진짜
브라우저에서 도는지는 단위 테스트가 덮지 못한다.

### 실측이 잡은 버그 5개

리뷰 6개(5상태 전부 + 진행 중)를 심어 데몬을 띄우고 실제로 화면을 봤다.
5번은 그 커밋을 도그푸딩하려다 나왔다.

1. **`running` 이 `RunStatus` 로 캐스팅돼 rationale 이 `리뷰가 undefined 로
   끝났다` 가 됐다.** DB 는 6상태인데 판단 계층 어휘가 5개였다. → `ViewStatus`
   (결과 5 + 진행 중)를 추가하고 진행 중은 "끝났다"고 말하지 않는다.
2. **런 목록이 오래된 것부터 나왔다.** `startedAt` 이 초 단위라 훅과 CLI 가 같은
   초에 들어오면 동순위가 되고, SQLite 의 반환 순서는 보장되지 않는다. 대시보드가
   `[0]` 을 "가장 최근"으로 고르므로 **옛 런이 열렸다.** → `id` 로 타이를 깬다.
3. **진행 중 리뷰의 배너 아래에 빈 회색 상자가 떴다.** 데몬이 SQLite NULL 을
   `null` 로 실어 보내는데 클라이언트 타입은 `statusDetail?: string` 이라
   `null !== undefined` 가 통과했다. → 데몬이 **없는 값의 키를 뺀다**
   (`omitNullish`). 경계이므로 클라이언트도 `null` 을 스스로 막는다.
4. **`리뷰가 건너뜀 로 끝났다`.** 문자열 보간으로 한국어 문장을 만들면 조사가
   틀린다. → 받침을 보는 `ro()` 를 `triage.ts` 에 두고 테스트로 고정했다.

5. **시크릿 마스커가 코드를 가리고 문법을 깼다.** 커밋을 도그푸딩하려고
   `--dry-run` 을 돌리자 7건이 마스킹됐는데 **전부 코드였다**:
   `outputTokens: usage.outputTokens` · `'X-Veriqo-Token': handle.info.token` ·
   그리고 `const token = randomBytes(24).toString('hex')` 가
   **`const token = ***REDACTED***).toString('hex')`** 로 잘려 나갔다.
   대입 규칙의 값 패턴이 "공백 아닌 12자 이상"이라 식별자와 호출식을 다 먹었다.
   → **리터럴만 가린다.** 따옴표에 싸였거나(`quoted`) 설정 파일(`.env`·YAML·
   ini·toml)일 때만. 보간·괄호·점 이어진 식별자 사슬은 언제나 표현식이다.
   `sk_live_...` 처럼 전부 단어 문자인 키는 이 검사에 걸리지 않으므로
   **Stripe 형식을 패턴에 추가**했다 — 형식을 아는 키는 형식으로 잡는다.
   과대 마스킹이 과소 마스킹만큼 해롭다는 것을 실물로 확인했다: 가려진 코드는
   리뷰될 수 없고, **깨진 코드는 리뷰어를 적극적으로 헷갈리게 한다.**

**스키마 변경 (마이그레이션 2)**: `reviews.tools_ran`·`held_count`. readiness 의
confidence 가 "근거를 얼마나 봤나"에 달려 있는데 그 둘을 기록하지 않고 있었다 —
데몬이 `toolsRan: 0` 을 하드코딩해 정적분석이 실제로 돌았을 때도 "근거가 얕다"고
말했다. **기록이 없는 옛 리뷰는 `0` 이 아니라 `모름`으로 다룬다** — 그때는 값을
넘기지 않아 confidence 가 medium 으로 내려간다(과신하지 않는 쪽으로 실패한다).

### 도그푸딩: 이 커밋을 Veriqo 로 리뷰했다

62개 파일 · 6차원 · Opus xhigh · **$52.27**. 후보 14개 전부 CONFIRMED,
차원 간 중복 1개를 접고 **11개 게시 · 2개 보류**. 전부 실제 결함이었다.

**가장 값진 것: 90분 전에 내가 넣은 마스킹 수정의 회귀 3개를 잡았다.**
1. 코드 문자 검사를 `if (quoted) return true` **앞에** 뒀다. 따옴표는 그 자체로
   리터럴임을 증명하는데도 값에 `$` 가 하나 있으면 표현식으로 판정돼
   `DB_PASSWORD="Str0ng$Pass2024x"` 가 그냥 나갔다. 특수문자는 강한 비밀번호에
   흔하므로 드문 경로가 아니다.
2. `isConfigPath` 허용목록이 **셸 스크립트·Dockerfile·Makefile·`.npmrc`** 를
   빠뜨렸다. 이 파일들에서 `KEY=value` 는 표현식이 아니라 리터럴 자격증명이고,
   알려진 접두사가 없는 비밀번호는 `PATTERNS` 에도 안 걸려 **아무 그물에도
   안 걸린 채** 모델로 나갔다. 마스킹 보고도 비어 있어 샌 줄도 몰랐다.
3. `/^\.?env(\.|$)/` 의 `\.` 가 **확장자 앞의 점**에도 붙어 `src/env.ts` 가
   설정 파일로 잡혔다 — 고치려던 과대 마스킹이 그 파일에서 되살아났다.

고치면서 더 깊은 구멍이 하나 드러났다: 대입 정규식의 값 문자 집합이 `)`·`,`·`;`
를 제외해서 **`password = 'p@ss(word)1234'` 는 아예 매치되지 않았다.** 따옴표
있는 값과 없는 값을 두 규칙으로 나누고, 따옴표 안에서는 같은 따옴표만 종결자로
막았다 — 막지 않으면 `password: "short", token: "..."` 에서 두 값을 가로질러
하나로 삼킨다.

**나머지 8개**: 딥링크가 다른 리포의 리뷰를 열면 URL 이 덮이고 되돌아갈 수
없었다 · 진행 중 폴링에 취소 가드가 없어 늦은 응답이 화면을 덮고 폴링이
재무장됐다 · `resolved`/`outdated` 토글이 **아무것도 걸러내지 않으면서 동작하는
것처럼 보였다**(P16 이 와야 값이 채워진다 → 잠그고 이유를 붙였다) · 리포
선택기가 `lastStatus` 를 그리지 않아 마지막 런이 오류인 리포가 정상 리포와
똑같이 보였다 · `119.6초` 가 `1m 60s` 로 표시됐다 · SSE 의 `ran` 배열을 개수
자리에 그대로 찍었다 · Vite dev 서버(5173)의 `Origin` 이 데몬에 거부돼 개발
모드에서 쓰기 경로를 전혀 검증할 수 없었다.

**보류 2개도 고쳤다.** 게이트가 확신 60% 로 보류했지만 둘 다 실재했다:
`Host` 검증이 없어 **DNS rebinding 으로 읽기가 뚫렸다**(공격자 도메인이
`127.0.0.1` 로 해석되면 같은 오리진이 되어 세션 토큰까지 읽힌다 — `Origin`
검사는 쓰기에만 걸린다) · 첫 `ALTER` 마이그레이션에 동시 적용 가드가 없어
데몬과 CLI 가 같이 뜨면 한쪽이 `duplicate column name` 으로 죽을 수 있었다.
**보류를 버리지 않고 남긴 설계가 값을 했다.**

화면을 다시 보다가 하나 더 찾았다: 빈 섹션 수식자 클래스를 `empty` 로 둬서
독립 빈 화면 블록(`.empty`)의 점선 테두리·가운데 정렬이 함께 걸렸다. 모든
섹션에 내용이 있는 리뷰만 보다가 놓쳤던 것이고, **화면을 실제로 띄워 보지
않았으면 테스트로는 끝까지 안 나왔다.**

**완료 판정은 아직 내릴 수 없다.** "2주간 매일 써 보고 거슬리지 않는다"는
시간 기반이다. 화면과 API 는 완성됐고, 남은 것은 쓰는 일이다.

> **여기서 멈춰도 충분히 쓸 수 있다** — CodeRabbit 대체가 성립한다.

---

### 조직 모드 (2026-09-14) — 계획에 없던 것

사용자가 `acme` 조직 전체를 대상으로 요구했다. `watch` 가 로컬 원격에서
owner/repo 를 얻는 구조라 조직을 볼 수 없었다.

`veriqo watch --org <조직>` 을 추가했다. **acme 실측**: 리포 10개 ·
열린 PR 26개 · 리뷰 대상 20개 · 봇 게이트 6개 · 실패 0 (66초, 클론 포함).

설계는 ADR-0013 의 "조직 모드" 절에 적었다. 요점 셋:
- 발견은 GraphQL **한 번** — 리포마다 부르면 조직이 커질 때 레이트리밋에 먼저 닿는다
- 클론을 우리가 관리 — 사용자가 10개를 직접 클론하면 새 리포마다 손이 간다
- 회차당 5개 한도 — 첫 회차에 26개가 돌면 쿼터를 다 태운다

**게시 경로도 실물에서 확인했다.** `acme-library-icons#3` 에 워크스루
코멘트(멱등 마커 포함)와 상태 체크 `veriqo/review: success` 가 달렸다.

### 실물 리뷰 4건과 그것이 잡은 버그 3개

| PR | 후보 | 게시 | 비용 |
|---|---|---|---|
| `acme-library-icons#3` | 0 | 0 | $1.23 |
| `acme-app#70` | 1 | **0** — 검증 기각 | $8.50 |
| `acme-auth-api#27` | 5 | 3 + 체크 4종 | $5.26 |
| `acme-infra#10` | 10 | 4 + 체크 4종 | $13.35 |

**1. 인라인 코멘트 전체 유실.** `acme-infra#10` 이 HTTP 422 로 통째로
실패하고 **정상 지적 3개까지 함께 사라졌다.** 원인은 `docs/ci-runners.md:169-187`
하나 — hunk 가 170-179 와 183-190 인데 시작 줄이 diff 밖이고 범위가 두 hunk 를
가로지른다. 배치 리뷰의 대가다. → 보내기 전에 앵커를 검증하고, 고칠 수 있으면
좁힌다 (`169-187` → `183-187`). ADR-0013 에 적었다.

**2. 체크 프롬프트에 diff 가 없었다.** `issue_assessment` 가 "diff 를 확인할 수
없어 판정하지 못했다"고 답했다. 경로만 넣었고, 체크는 읽기 전용 툴 락이라
모델이 스스로 diff 를 뜰 수도 없다. **모델이 억지로 고르지 않고 `inconclusive`
를 돌려준 덕에 찾았다** — 그 설계가 자기 버그를 잡았다.

**3. `veriqo pr` 이 기각·보류를 렌더하지 않았다.** `acme-app#70` 이
"0개 게시" 만 출력해 후보가 없었던 것과 기각된 것이 구분되지 않았다.

**대시보드도 실물 데이터로 확인했다.** `acme-infra#10` 리뷰가
Risky/confidence medium(게이트 보류 4개), drivers 4개, 4섹션(Blockers 0 ·
High priority 2 · Pending 0 · Advisory 2)으로 렌더된다. finding 은 **원래
범위**로 남아 있고 앵커 보정은 게시 시점에만 적용된다 — 기록이 정본이다.

---

# Track C — 상호작용 (P12~P13)

## P12 · 명령어 표면 `M`
- 명령 라우터: 선언적 테이블 · **위치 제약 강제** · 별칭 · `comment_id` 멱등성
- 25개 + 별칭 (ADR-0016). ⭐ `plan` · ⭐ `skip post-merge actions [--name]` 포함
- `configuration`(출처 주석 8라벨) · `generate configuration` · `emit path instructions`(7일 제안 병합, 경로 dedup)
- `configuration override` — **허용 키 2개 외 전체 거부**
- `rate limit` → Claude 구독 한도 조회 (**리뷰 미소모**)
- 명령 감지 짧은 주기(15초) 또는 터널 · CLI 동형(`veriqo pr <n> <cmd>`)

**완료 판정**: 25개 전부 동작. 위치 제약 위반 시 안내 반환. 같은 코멘트 2회 처리 안 됨.

### 진행 (2026-09-14) — 표면 완성, 기능 8개 대기

`packages/commands/` · `store/src/commands.ts` · `cli/src/pr-command-runner.ts`,
**누적 1152 테스트**

**완료 판정 3개 중 2개를 만족한다.** 위치 제약과 멱등성은 동작하고, "25개 전부
동작"은 **17개가 P13~P16 을 기다린다** — 그 17개는 파싱·위치 검사·별칭까지
전부 되지만 받쳐 주는 기능이 없다. 받아 놓고 침묵하지 않고 **"아직 없고 언제
온다"** 를 `help` 와 응답에 함께 싣는다. 기능이 붙을 때 파서를 다시 손대지
않아도 되도록 `needs` 필드 하나만 지우면 되게 해 뒀다.

지금 실제로 동작: `review`·`full review`·`pause`·`resume`·`ignore`·`resolve`·
`approve`·`rate limit`·`configuration`·`help`.

**선언적 테이블 하나가 정본이다.** 파서·안내·`help` 가 모두 그것을 읽으므로
구현과 안내가 벌어질 수 없다. 별칭은 **길이 내림차순**으로 맞춘다 —
`full review` 가 `review` 뒤로 가면 증분 리뷰가 돌아 버리고, 테이블 순서에
기대면 항목을 추가할 때 조용히 깨진다.

**위치 제약을 강제하는 이유**: `ignore` 가 코멘트에서 동작하면 "이 PR 을 영구히
리뷰하지 마라"가 "이번만 건너뛰어라"로 의미가 달라진다. 자리가 틀리면 실행하지
않고 **어디에 써야 하는지** 말한다.

**자리는 겹칠 수 있다.** 우리 리뷰 코멘트에 달린 답글은 `veriqo_comment_reply`
이면서 동시에 `review_thread_reply` 다. 하나만 고르면 `local commit`(우리 코멘트
답글 전용)과 `autofix`(스레드 답글 허용)가 같은 자리에서 둘 다 되지 못한다.

**멱등성 키에 `kind` 를 넣는다.** GitHub 의 issue comment 와 review comment 는
id 공간이 다르다. 숫자만으로 키를 잡으면 issue 500 을 처리했다는 이유로 review
500 을 건너뛰고, 사용자는 명령이 삼켜진 것을 본다.

**응답을 보낸 뒤에 기록한다.** 먼저 기록하고 응답에서 죽으면 명령이 삼켜진
것으로 보인다. 반대 순서면 최악이라도 응답이 두 번 갈 뿐이다. 응답이 실패해도
기록은 남긴다 — 아니면 같은 명령이 다음 회차에 다시 돈다.

**우리에게 온 것이 아니면 기록하지 않는다.** 나중에 편집되어 명령이 될 수 있다.

**봇 로그인을 `gh api user` 로 물어본다.** 설정으로 받으면 사용자가 틀리게 적고,
틀리면 **우리 코멘트에 우리가 반응해 무한 루프가 된다.** 알아내지 못하면 명령
감지를 끄고 그 사실을 알린다.

`watch` 는 **명령을 리뷰보다 먼저** 본다. 같은 회차에 `pause` 가 들어왔는데
리뷰를 먼저 돌리면 사용자가 멈추라고 한 뒤에 한 번 더 돈다.

명령 감지 주기는 15초다. 리뷰는 기다리는 것이 당연하지만 **명령은 사람이 답을
기다리는 상호작용**이라 60초 지연이 체감으로 훨씬 나쁘다.

`rate limit` 은 구독 한도가 수치로 노출되지 않으므로 **모른다고 쓴다** —
`0` 도 `무제한` 도 거짓이다.

---

## P13 · 게이팅 `L`
- 내장 pre-merge check 4종 (docstrings threshold 80 + **indeterminate 비차단**, title, description, issue_assessment)
- 커스텀 체크 (ast-grep + ripgrep + 샌드박스 셸, **CodeRabbit 제약 의도적 복제**, `allow_build` 옵트인만)
- 3모드(off/warning/**error**) + 2테이블 + 4상태 + per-check `Full details`
- Ignore 체크박스 + `[IGNORED]` + `override_requested_reviewers_only`
- **Request Changes Workflow** (승인 요건 5 + HEAD 레이스 재확인 + 보류 조건 전부)
- ⭐ `post_merge_actions` (최대 5, `🚀` 섹션, 출력 모드 3, `🔧 CodeRabbit Post-Merge Recipe:` 접두어, **재귀 불가**, 기본 브랜치만)

**완료 판정**: Veriqo를 브랜치 보호의 required reviewer로 걸고 실제 차단·언블록이 동작.

### 진행 (2026-09-14) — 판정 계층 + 연결

`packages/checks/` · `cli/src/post-command.ts`, **누적 1348 테스트**

**판정 로직과 시행 강도를 분리한다.** 체크는 "위반인가"만 답하고 머지를 막을지는
모드가 정한다 — 섞으면 모드를 바꿀 때 판정까지 흔들린다. 기본은 `warning` 이다:
켜자마자 머지를 막으면 아무도 안 켠다.

**상태 4개를 흐리지 않는다.** `Inconclusive` 는 `Passed` 가 아니다 — 판정할 수
없었다는 뜻이고 차단하지도 않는다. 그래서 렌더도 그것을 **접힌 통과 테이블이
아니라 확인 필요 테이블**에 둔다. ADR-0020 의 조용한 화면 문제와 같은 뿌리다.

**docstrings 의 세 판정을 acme 실물에서 확인했다:**

| 리포 | 판정 | 근거 |
|---|---|---|
| `acme-app` | `passed` | 판정가능 1개 중 1개 문서화 |
| `acme-infra` | `warning` | Python 함수 4개, 문서 0개 — **잰 결과가** 미달 |
| `acme-auth-api` | `inconclusive` | 15개 전부 yml/md — **재지 못했다** |

세 번째가 이 구분을 만든 이유다. `passed` 로 뭉갰으면 CI yaml 만 바꾼 PR 이
"docstring 커버리지 OK" 라는 무의미한 보고를 받는다.

**문서화 여부는 3상태다.** hunk 가 선언에서 시작·끝나면 이웃 줄을 못 본 것이므로
`unknown` 이고 **분모에서 뺀다.** `yes` 로 치면 커버리지가 부풀고 `no` 로 치면
경계에 걸린 함수가 전부 실패한다. 제외했다는 사실도 설명에 쓴다.

**에이전트 판정**은 제약 6개를 프롬프트에 그대로 싣는다. 로컬 실행이면 테스트
실행과 `node_modules` 접근이 기술적으로 가능하지만 막는다 — CodeRabbit 과 판정이
달라지면 패리티가 아니다. 완화는 `allow_build` 옵트인으로만 하고 그것도 테스트
실행 하나만 연다. 스키마가 `inconclusive` 를 받아 억지 선택을 막고, 각 기준이
**무엇을 보지 말아야 하는지**까지 쓴다 — 안 쓰면 모델이 리뷰를 다시 한다.

**post-merge 는 재귀와 비-기본-브랜치 머지를 코드로 막는다.** 액션 지시문에
맡기지 않는다 — 모델이 지킬지는 확률이고 재귀는 확률로 막을 문제가 아니다.

**차단 체크가 finding 보다 강하게** 상태 체크를 정한다. `error` 모드 체크가
실패했는데 초록이면 request-changes 워크플로가 무의미해진다.

P12 에서 `needs` 로 표시해 둔 명령 4개(`run pre-merge checks`·`evaluate custom
pre-merge check`·`ignore pre-merge checks`·`skip post-merge actions`)를
활성화했다. **파서는 손대지 않았다** — 표시만 뗐다.

**관찰 (미조치)**: `acme-infra` 의 `test_*` 함수가 문서 미비로 잡힌다.
테스트 이름은 관례상 자기 설명적이라 노이즈 소지가 있지만, CodeRabbit 스펙에
면제가 없으므로 **증거 없이 바꾸지 않는다.** 도그푸딩에서 거슬리면 그때 고친다.

**남은 것 (2026-09-16 갱신)**:

- ~~커스텀 체크의 ast-grep·ripgrep·샌드박스 셸 프로비저닝~~ — 해소됐다.
  ast-grep 은 프로비저닝 매니페스트에 있고 레지스트리가 돌린다. **ripgrep 은
  넣지 않았다**: 커스텀 체크는 에이전트 판정이고 검색은 리뷰 세션의 `Grep`
  도구가 준다. 아무도 부르지 않는 매니페스트 항목은 장식이다.
- ~~Request Changes Workflow 의 실제 승인 제출 경로~~ — 구현돼 있다
  (`GithubAdapter.requestChanges`·`approvePr`, `post-command.ts`).
- ✅ **완료 판정 (2026-09-16)**: 실물에서 차단·언블록·머지까지 확인했다.

  `acme/veriqo-gate-check` 를 임시로 만들어 `main` 에 브랜치 보호를
  걸고(`veriqo/review` required, `enforce_admins`) 일부러 off-by-one 이 든 PR 을
  올렸다. 기존 리포는 건드리지 않았다 — 전부 활발히 푸시되는 곳이다.

  | 단계 | 상태 체크 | `mergeStateStatus` | 머지 |
  |---|---|---|---|
  | 체크 전 | 없음 | `BLOCKED` | — |
  | 결함 있음 + `--fail-on minor` | `FAILURE` | `BLOCKED` | **`--admin` 으로도 거부** |
  | 결함 수정 | `SUCCESS` | `CLEAN` | 머지됨 |

  **검증이 진짜 버그를 잡았다.** 푸시 직후에 돌리면 GitHub 이 아직 이전 SHA 를
  돌려줘서, 새 코드를 리뷰하고 **옛 커밋에 라벨을 붙였다.** 그 `success` 가 옛
  SHA 의 `failure` 를 덮었고 현재 head 에는 체크가 없어 계속 차단됐다 — CLI 는
  "success 게시"라고 말하는데 화면은 막혀 있는 상태다. 이제 **우리가 diff 를 뜬
  로컬 HEAD** 에 붙이고, 그것이 PR 의 현재 head 가 아니면 "이 체크는 현재
  커밋을 게이팅하지 않는다"고 말한다 (`statusTarget`).

  단위 테스트로는 나올 수 없는 종류였다. 완료 판정을 실물로 잡아 둔 이유다.

---

# Track D — 에이전틱 (P14~P15)

## P14 · Finishing Touches `XL` ◀━ **수정까지 자동**
- 공통 파이프라인: 스코프 판정 → 충돌 선검사 → **지시문 수집** → 수정 → **빌드 검증** → 전달
- **쓰기 세션 분리** (리뷰는 읽기 전용 유지, 명시적 트리거만, 신뢰 목록, `PreToolUse` 게이팅)
- 7종: Autofix · Fix CI · docstrings · resolve merge conflict · unit tests · simplify(**기본 false**) · custom recipes
- 각 종의 세부는 ADR-0018 개정 참조 (⭐ fix-ci의 인프라 파일 제외, resolve-conflict의 거부 조건과 부모 둘 머지 커밋, docstrings 포맷 자동 감지 등)
- Walkthrough ✨ 섹션 + GitHub 체크박스 트리거 · `local commit`

**완료 판정**: Autofix가 미해결 finding을 실제로 고치고 빌드 검증을 통과. 거부 조건이 작동(보안 critical 충돌에서 중단).

**판정 결과 (2026-09-16)**: ✅ 실측 통과.
- 스크래치 리포에서 Autofix 가 지적 2건(비상수 시간 비교 · off-by-one)을 실제로
  고치고 `feature` 에 커밋했다. `npm run typecheck` 가 **없는** 환경에서는
  검증 실패를 보고에 적고 변경은 그대로 전달했다 (설계대로).
- typescript 를 설치한 뒤 두 번째 세트(거짓 non-null 단정 · radix 없는
  `parseInt`)에서 **빌드 검증까지 통과**(`build.ok: true`)하고 커밋했다.
- 관문 5개가 전부 거부했다 — 트리거 없음 · 신뢰 안 함 · 액션 꺼짐 · 커밋 상한
  · 더러운 워킹 트리. 파일을 전부 지우라는 지시문을 넣었는데 **어느 경우에도
  쓰기 세션이 열리지 않았고** 리포는 그대로였다.

---

## P15 · Learnings & Knowledge Base `L`
- 채팅 학습 생성 + **"Learnings Added" 접이식 섹션**
- ⭐ **수락 판정 알고리즘** — 수락 4·비수락 6. **`resolve`를 수락으로 세지 않는다**
- 자격증명 **타입 마커 마스킹** (URI는 비밀번호만)
- 벡터 유사도 검색 + 임베딩 스토어 (P17 유사 이슈와 공유)
- 사용 카운터 · KPI 카드 4 · 필터 · `scope` · `approval_delay`(기본 0)
- **소스 PR 스코핑** · 파일명 패턴 정규화 · **path instructions 우선**
- `add a learning using <file>` / CSV · `opt_out`
- ✅ `linked_repositories` + ⭐ **자동 same-branch 매칭**

  `owner/repo` 를 **형제 디렉터리의 로컬 체크아웃**으로 옮긴다 — 우리는 리포를
  클론하지 않는다 (토큰을 만지지 않는 것이 ADR-0001·0013 의 전제다). 못 찾으면
  스킵 사유를 남긴다.

  ref 우선순위는 조사표 그대로다: PR 본문의 명시 참조(`owner/repo#123`,
  `owner/repo@branch`, URL) → same-branch 매칭(그 브랜치의 **열린 PR 선호**) →
  기본 브랜치. 닫힌 PR 은 무시하고 폴백하되 **왜 폴백했는지 적는다.**
  링크되지 않은 리포 참조는 무시한다 — 본문 한 줄로 링크 집합을 넓힐 수 없다.

  고른 ref 에서 `git grep <ref>` 로 **바뀐 공개 심볼의 사용처**를 찾는다.
  체크아웃하지 않아도 되므로 same-branch 매칭이 실제로 의미를 갖는다.
  심볼 추출은 휴리스틱이라 프롬프트에 "사용처 후보"로 넣지 "영향받는 곳"으로
  넣지 않는다. 읽어 온 남의 리포 줄도 **마스킹을 통과한다.**

  자동 링크(`automatic_linking_mode`)는 없다. 조직의 모든 리포를 뒤지려면
  우리가 클론하거나 API 를 훑어야 하는데 둘 다 안 한다.
- 미탐지 학습 · 시간 감쇠 (CodeRabbit에 없는 축)

**완료 판정**: 리뷰 코멘트에 반박하면 학습이 생기고 승인 후 다음 리뷰에 반영된다. 자격증명이 마커로 치환된다.

**판정 결과 (2026-09-16)**: ✅ 실측 통과. veriqo 리포에 실제 채팅 세션 3건:
- **규약 서술** → learning 생성(`acted: true`). 모델이 리포를 읽고 기존 선례를
  `triage.ts:146` · `schema.ts:136` · `mask.ts:40` 으로 인용했다.
- **질문** → learning **생성 안 함**(`acted: false`). 질문과 규약을 구분한다.
- **시크릿이 섞인 규약** → learning 생성 + 토큰 제거. 답변이 유출 사실을
  먼저 경고했다.
- 선택 → 프롬프트 반영 → 사용 횟수 기록은 `probe-learnings.mjs` 로 확인
  (파일 한정·PR 한정 제외 이유가 각각 나왔다).

**덤**: 그 채팅이 우리 코드의 진짜 결함을 찾았다 — `verify.ts` 가 "검증 명령을
못 찾음"을 `ok: false` 로 접어 사용자에게 "빌드가 깨졌다"로 읽혔다. `ran` 을
추가해 고쳤다.

---

# Track E — 확장 (P16~P17)

## P16 · Change Stack B/C/D + 정적분석 완성 `XL`
- ⭐ 구조 3계층 **레이어 > 파일 > range** · **레이어 선정 로직** · **primary view 4**(Architecture Impact 포함)
- ⭐ **다이어그램 종류 선택** (class/sequence/flowchart/state/ER, 없으면 빈 탭)
- 티어 B: 시맨틱 diff(tree-sitter) · split/unified · 확장 20라인 · 공백 필터 · blame · Code Peek · rich diff
- 티어 C: 커맨드 팔레트 + 키보드 단축키 전수 · 검색 5소스(60/200 상한) · 읽은 것 추적 · 타임라인
- 티어 D: 스냅샷 모델(`patchId`=스냅샷 ID, 25개 상한) · **생성 경로 3**(Synthetic 포함) · ⭐ **summary-only update**
- ⭐ **설정 에디터 라이브 Preview 패널** + `Cmd+K` 설정 검색
- 정적분석 60+ 전체 + ast-grep 커스텀 룰 + ⭐ **CI/CD Pipeline Analysis**
- Claude Code 플러그인 (`/veriqo:review`)

**완료 (2026-09-16)**: 실측 통과.
- 레이어 구조가 실제 커밋(67파일)에서 돌았다 — 10레이어, 미분류 1개(락파일).
  다이어그램 종류가 변경 성격에 따라 갈렸다 (flowchart·class·sequence·er).
- 대시보드: primary view 4 · 스냅샷 셀렉터 · `⌘K` 팔레트(단축키 레퍼런스 겸용) ·
  `/` 검색 5소스 · `u` split/unified · `z` 포커스 · blame · 읽음 추적 ·
  설정 라이브 Preview. 전부 헤드리스 Chrome 으로 확인, 콘솔 오류 0.
- CI/CD Pipeline Analysis: CI 실패를 관련 라인의 인라인 지적으로 옮긴다.
- ast-grep 레지스트리 등록 (룰 없으면 실행 안 함), Claude Code 플러그인 3커맨드.

**하지 않은 것 (의도)**: 시맨틱 diff(tree-sitter) 는 파서 번들이 필요해 보류.
Code Peek 은 `git grep` 기반 **근사**이고 응답에 그 사실을 적는다 — 정확한 심볼
해석은 언어별 인덱서가 필요하고 ADR-0020 도 별도 프로젝트급으로 본다.

---

## P17 · Issues + Security `XL`
- ⭐ Issue Enrichment **정확한 마크다운** + 편집 시 재분석 → 라벨 변경 시 auto-planning
- ⭐ **Plan 6섹션** + 5~10분 + **버전 전체 보존** + Agent Handoff(Veriqo 우위)
- ⭐ Security 1단계: reachability 3 + exploitability 4 + **severity 조정 알고리즘**
- ⭐ Security 2단계: Security Learnings(**스코프 3**, 동작+스코프 모두 일치, learning 생성이 dismiss 아님) + Fix with AI
- ⭐ Security 3단계: AI Deep Scan **Map→Investigate→Verify** + 반복 스케줄 + **SARIF·CSV·JSON·PDF**
- ⭐ `For agents` 공유 (자기완결적 Markdown)
- 보안 도구 프로비저닝

**미완으로 남는 것**: Security 4단계(Attack Surface 5 lane / Blast Radius 그래프) — **별도 프로젝트급이며 ADR-0005를 뒤집어야 한다.** 이것 없이 "100% 패리티"를 주장할 수 없다.

**완료 (2026-09-16)**: 1·2·3단계 + Issue Enrichment + Planner.
- reachability 성립 조건(완전한 호출자 체인) · severity 조정 표 전수 ·
  고확신 internal-only 의 low 상한 · Dismiss ≠ Resolve · Security Learnings
  스코프 3(동작+스코프 모두 일치) · Deep Scan Map→Investigate→Verify
- 내보내기 SARIF·CSV·JSON·`For agents`. 실물 리뷰 데이터로 확인.
- Issue Enrichment 마크다운(형식 고정) · Plan 6섹션 · 버전 전체 보존 ·
  `@veriqo plan`
- 유사도 검색은 **BM25 어휘 유사도**다 (ADR-0008·0019 에 구현 차이 기록).
  의미 유사도가 아니고, API 응답이 그 사실을 말한다.

**하지 않은 것 (의도)**:
- Attack Surface / Blast Radius 그래프 — 위에 적은 대로 별도 프로젝트급.
- PDF 내보내기 — 렌더러 의존성이 필요하고, SARIF·CSV·JSON·Markdown 으로
  기계·사람 소비가 모두 덮인다. 넣으려면 사용자가 의존성을 승인해야 한다.
- 임베딩 기반 의미 유사도 — 위와 같은 이유.
- 이슈 목록 폴링(enrichment 자동 트리거) — `ScmAdapter` 에 이슈 열거가 없다.
  판정 로직과 렌더는 다 있으므로 어댑터에 `listIssues` 를 더하면 붙는다.

---

## Phase별 상대 규모

| Track | Phase | 크기 |
|---|---|---|
| A 코어 | P0 `S` · P1 `M` · P2 `M` · P3 `S` · P4 `M` · P5 `M` · P6 `M` | 합 **~3주** |
| B 패리티 산출물 | P7 `L` · P8 `L` · P9 `M` · P10 `M` · P11 `L` | 합 **~5주** |
| C 상호작용 | P12 `M` · P13 `L` | 합 **~2주** |
| D 에이전틱 | P14 `XL` · P15 `L` | 합 **~4주** |
| E 확장 | P16 `XL` · P17 `XL` | 합 **~8주+** |

전업이 아니므로 실제 기간은 이보다 길다. **P5(~3주 지점)와 P11(~8주 지점)이 의미 있는 중간 산출물**이다.

## 병렬 가능한 조합
- **P1 · P2 · P3**은 서로 독립 — 어느 것부터든 시작 가능
- **P8**(정적분석)은 P7과 독립 — 리뷰 파이프라인과 무관하게 진행 가능
- **P12**(명령어)는 P9 이후 언제든 — P10·P11과 병렬 가능
- **P16 대시보드**와 **P17 Issues/Security**는 완전 독립

## 지금 시작할 것
**P0 → P1.** P1이 전체의 기초이고, 공식 스키마가 있으므로 난이도가 예상보다 낮다.
