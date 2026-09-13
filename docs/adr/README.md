# Veriqo 아키텍처 결정 기록 (ADR)

Veriqo = 로컬에서 실행되는 개인용 AI 코드리뷰 엔진 + 웹 대시보드.
추론은 내 Claude Code 자격증명으로, 코드는 내 머신을 떠나지 않는다.

## 전제

| 전제 | 값 |
|---|---|
| **용도** | **개인용. 수익화·배포·멀티유저 없음.** |
| **동기** | **CodeRabbit($24/월)·Greptile($30+/월)이 비싸다. 이미 내고 있는 Claude Code 구독으로 대체한다.** |
| **모델** | **전 리뷰 Opus, effort xhigh, 차원 6개 전부, 전체 검증. 비용 최적화 없음** (ADR-0014) |
| **기능 목표** | **CodeRabbit 100% 패리티** — 설정 스키마·명령어·산출물·게이팅·Finishing Touches까지 동일 동작 ([대조표](../research/02-coderabbit-parity-matrix.md)) |
| 설정 형식 | **`.coderabbit.yaml` 스키마 그대로.** 정본은 공개 JSON Schema(`schema.v2.json`, 329 경로) — 손 전사 금지 |
| 사용 형태 | 단일 프로세스 데몬 + localhost 대시보드, SQLite |
| 구현 스택 | TypeScript 단일 리포 — Hono + React/Vite + SQLite |
| 추론 | 내가 설치·인증해 둔 `claude` CLI |
| 웹훅 | 폴링 기본, cloudflared 터널은 옵션 |

### 전제 변경 기록

**2026-09-13 (초안)**: 상용 제품(로컬 우선, 팀 확장 가능, 수익화)을 전제로 ADR 0001~0013 작성.

**2026-09-13 (개정)**: **개인용 전용으로 확정.** 구현 전이므로 ADR을 제자리 수정했다. 사라진 것:

| 삭제 | 이유 |
|---|---|
| ToS 리스크 대응 (구독 경로 격리, API 키 1급화, Anthropic 사전 승인) | 3자에게 claude.ai 로그인/레이트리밋을 제공하지 않는다. 내 구독을 내가 쓰는 것은 그냥 Claude Code 사용이다 |
| Cloudflare Worker 릴레이 + Queue + 디바이스 토큰 + Worker 프록시 | 멀티테넌시용. 사용자 1명에게 고정 웹훅 URL·파티셔닝·토큰 격리가 필요 없다 |
| GitHub App | 리포 웹훅으로 충분 |
| 프라이버시 경계 강제 (릴레이 메타데이터 스키마 거부, Worker 오픈소스) | 내 머신, 내 토큰. 강제할 3자가 없다 |
| 팀 동기화 (`.veriqo/learned.md` git 커밋 세리머니, 조직 스코프) | 팀이 없다 |
| 마케팅용 벤치마크 (train/holdout 코퍼스, 공개 수치) | 회귀 게이트로서의 경량 버전만 남긴다 |
| CI 러너 모드 (v1) | 머지 게이트 강제·ToS 회피 목적이 모두 소멸 |
| `npm i -g` 배포, 대시보드 번들, `--host` + 인증 게이트 | 내 머신에서 `pnpm dev`로 돈다 |
| SCM 4종 어댑터 인터페이스 | GitHub 하나. 추상화 비용만 남는다 |
| Bedrock / Vertex / Foundry | 엔터프라이즈 조달이 없다 |

**2026-09-13 (3차 개정 — 폐기됨)**: 비용을 요구사항 1번으로 올려 티어링·모델 캐스케이드·예산 상한을 설계에 넣었다. **아래 4차 개정에서 기각.**

**2026-09-13 (4차 개정, 최종)**: **전 리뷰 Opus 확정. 비용 절감을 위한 설계 변경 없음.** 구독제이므로 달러 비용이 0이고, 절감을 위해 품질을 낮출 이유가 없다.

| 변경 | 내용 |
|---|---|
| **ADR-0015 기각** | 티어드 리뷰. 순수 비용 동기였으므로 전제 소멸. 스킵 규칙(문서만/락파일만/봇 PR)만 ADR-0009로 이전 — 이건 노이즈 대책 |
| **ADR-0004 전 PR 적용** | 모든 PR이 차원 6개 팬아웃 + 전체 finding 검증을 받는다. Opus, effort **xhigh** |
| **ADR-0014 재개정** | 모델 캐스케이드·건당 비용 목표·일일 예산·오프피크 배치 전부 삭제. `rate_limit`은 예산 가드가 아니라 **장애 처리**로만 |
| **ADR-0009 기본값 복귀** | 차원 2개·effort low·fileChangeLimit 60 하향 철회. 노이즈는 모델/차원 축소가 아니라 게이트로만 통제 |
| **유지: 캐시 프리픽스 규율** | 동기가 비용에서 **지연**으로 바뀌었다. Opus × 차원 6개가 같은 대용량 컨텍스트를 재독하므로 프리픽스 캐시 히트가 벽시계 시간을 줄인다. 조립 순서만 정하는 일이라 구현 비용 0, 품질 영향 0 |
| **비용 계측은 관측용** | M0 게이트에서 제외. `total_cost_usd`·캐시 히트율은 "어디가 느린가"를 보기 위한 텔레메트리 |
| **R6 해소** | "왜 만드나"에 답이 생겼다: 월 $24~80을 $0으로 |

**정정 기록**: "같은 세션이면 프롬프트 캐시가 공유된다"고 쓴 것은 부정확하다. 캐시는 **요청 프리픽스의 내용**으로 키가 잡힌다 — 세션 동일성이 아니다. 따라서 차원별 지시문을 프롬프트 **마지막**에 붙이는 조립 규율이 실제 레버다 (ADR-0014 §5).

## 결정 목록

| # | 결정 | 상태 |
|---|---|---|
| [0001](0001-inference-provider-adapter.md) | 추론 — `claude` CLI 단일 경로 | Revised |
| [0002](0002-cloudflare-webhook-relay.md) | PR 감지 — 폴링 기본, cloudflared 터널 옵션 | Revised |
| [0003](0003-trigger-matrix.md) | 트리거 3경로 + patch ID 중복 제거 | Revised |
| [0004](0004-review-pipeline-fanout-verify.md) | 리뷰 파이프라인 — 차원별 팬아웃 + 적대적 검증 (전 PR) | Accepted |
| [0005](0005-codebase-context-agentic.md) | 코드베이스 컨텍스트 — 에이전트 탐색, 인덱싱 없음 | Accepted |
| [0006](0006-config-schema-veriqo-dir.md) | 설정 — `.veriqo/` 캐스케이딩 + 기존 룰 파일 흡수 | Accepted |
| [0007](0007-finding-schema-and-outputs.md) | Finding 스키마 & 산출물 | Revised |
| [0008](0008-learning-and-memory.md) | 학습 — 승인 큐, 개인 스코프 | Revised |
| [0009](0009-noise-control.md) | 노이즈 제어 + 경량 회귀 스위트 | Revised |
| [0010](0010-sandboxing-supply-chain.md) | 샌드박싱 — 포크 PR이 적대적일 수 있다 | Accepted |
| [0011](0011-storage-sqlite.md) | SQLite + Drizzle | Revised |
| [0012](0012-process-topology-dashboard.md) | 단일 Node 프로세스, 인증 없음 | Revised |
| [0013](0013-scm-adapter.md) | GitHub — `gh` CLI 직접 사용 | Revised |
| [0014](0014-quota-budget.md) | **모델 정책 — 전 리뷰 Opus, 비용 최적화 없음** | Revised |
| [0015](0015-tiered-review.md) | ~~티어드 리뷰~~ | **Rejected** |
| [0016](0016-chat-command-surface.md) | **채팅 명령어 표면 — `@veriqo` 23개** | Accepted |
| [0017](0017-pre-merge-checks-and-request-changes.md) | **Pre-Merge Checks + Request Changes Workflow** | Accepted |
| [0018](0018-finishing-touches.md) | **Finishing Touches 7종 + Prompt for AI Agents** | Accepted |
| [0019](0019-issue-enrichment-and-planner.md) | **Issue Enrichment & Planner** | Accepted |
| [0020](0020-change-stack-ui.md) | **Change Stack 리뷰 UI** | Accepted |
| [0021](0021-security-suite.md) | **Security Suite (4단계)** | Accepted |

로드맵(범위): [../roadmap.md](../roadmap.md) · **실행 계획(순서): [../plan.md](../plan.md)**

### 조사 근거
| 문서 | 내용 |
|---|---|
| [research/01](../research/01-competitive-feature-surface.md) | 경쟁사 5사 기능 표면 |
| [research/02](../research/02-coderabbit-parity-matrix.md) | 16영역 패리티 대조표 |
| [research/03](../research/03-coderabbit-config-defaults.md) | 설정 기본값·enum·길이 제약 |
| **[research/04](../research/04-full-doc-read-findings.md)** | **전수 정독 발견 사항 (18,200 단어)** |
| **[research/05](../research/05-doc-coverage-report.md)** | **커버리지 보고 + 설계 오류 21건** |
| [reference/coderabbit-schema.v2.json](../../packages/config/schema/coderabbit-schema.v2.json) | **공식 JSON Schema 정본** (329 경로) |

### 2026-09-13 (5차 개정): CodeRabbit 100% 패리티

docs.coderabbit.ai **261 페이지 전수 조사** 결과를 반영했다. 패리티 표면이 기존 설계의 약 10배였다.

**신규 ADR 6개**: 0016(채팅 명령어 23개) · 0017(pre-merge checks + request changes) · 0018(finishing touches 7종 + Prompt for AI Agents) · 0019(issue enrichment/planner) · 0020(Change Stack UI) · 0021(security suite)

**개정 ADR 7개**

| ADR | 변경 |
|---|---|
| 0005 | 정적분석 **2계층** — 프로젝트 툴체인 우선 + 온디맨드 프로비저닝(60+ 도구, ast-grep 커스텀 룰 포함) |
| **0006** | **설정 형식 전면 교체** — Greptile식 `.veriqo/` → **`.coderabbit.yaml` 스키마 250+ 키**. path_filters 기본 무시 ~100 패턴, code guidelines 11종 + 디렉터리 스코핑 |
| 0007 | **PR 설명에 요약 직접 쓰기** + Walkthrough **11 섹션 + poem + fortune** + **Prompt for AI Agents 블록**. `Finding`에 `agentPrompt`/`type`/`effort`/`reachability`/`exploitability` 추가 |
| 0008 | learnings 전수 — 벡터 검색, **자격증명 타입 마커 마스킹**, 사용 카운터, CSV, **소스 PR 스코핑**, `approval_delay` 기본 0, path instructions 우선 |
| 0009 | `profile` 3단계 **정확한 의미** (quiet은 버리지 않고 접힌 섹션으로 **재배치**), `tone_instructions` vs `profile` 구분, `language: ko`, `slop_detection` |
| 0010 | 읽기 전용 락 충돌 3건 해결 — web search 옵트인, MCP 화이트리스트, **Finishing Touches는 별도 쓰기 세션** |
| 0012 | 대시보드 범위를 0020으로 이관. 토폴로지는 유지. 패키지 13개로 재구성 |

**❌ 대상 없음으로 확정** (멀티테넌트 SaaS 운영 기능 — 1인 사용에 대응 개념 부재): 시트 관리 · 과금/플랜/구독 · 역할/권한 · 조직 관리 · 감사 로그 · API 토큰 · org 단위 리포트/메트릭. 🔷 후순위: Slack/Discord Agent, Triage 크로스리포 큐, GitLab/Bitbucket/Azure DevOps, VS Code 확장.

**미완 리스크**: ADR-0021 4단계(Attack Surface 맵 / Blast Radius 그래프)는 별도 프로젝트급이며, ADR-0005(인덱싱 없음)를 뒤집어야 한다. 이것 없이는 "100% 패리티"를 주장할 수 없다.

경쟁사 조사 문서는 **그대로 유지한다.** 기능 표면·노이즈 레버·설정 스키마 수렴 형태는 개인용에도 전부 유효한 참조다. 가격 모델 섹션만 무관해졌다.
