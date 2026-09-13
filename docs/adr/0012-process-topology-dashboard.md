# ADR-0012: 프로세스 토폴로지 & 대시보드 — 단일 Node 프로세스

**상태**: Revised 2회 (전수 정독) · 2026-09-13

> **⚠️ 2차 개정 (전수 정독) — 대시보드 범위에 2개 추가**
> - **⭐ 라이브 Preview 패널** (CodeRabbit의 설정 UI): **모의 PR 리뷰 코멘트**를 보여줘 설정이 출력에 어떤 영향을 주는지 시각화. 출력에 영향을 주는 설정에 **`Preview` 태그**를 붙이고, 변경 시 **영향 섹션으로 자동 스크롤 + 하이라이트**. 포함 섹션: PR 요약 / 생성 요약 / **변경 테이블이 있는 walkthrough** / 시퀀스 다이어그램 / pre-merge 체크 결과 / finishing touches
>   → 250키 설정을 손으로 이해할 수 없으므로 **Veriqo 설정 에디터에 이 Preview를 반드시 넣는다.** `Cmd+K` 커맨드 팔레트로 설정 검색도 함께
> - 설정 UI 모드 3: **Concise(기본)** / **All Settings** / **YAML Editor**(**기본값이 아닌 값만 표시**, 실시간 스키마 검증, **오류 해결 전 저장 불가**)
> - **CodeRabbit Reports는 별개 제품**(내 대조표에 없었다): 코드 접근 없이 요약만. **자연어 프롬프트로 리포트 정의**, 이메일·Slack·Discord·Teams 전달, 스케줄·온디맨드. → 1인 사용에는 🔷 후순위지만 "주간 내 PR 요약"은 실제 가치가 있다
> - 데이터 내보내기 CSV 필드에 **`estimated_complexity`(1~5)와 `estimated_review_minutes`(분)가 별도로 존재**하고, severity×6 + category×6의 posted/accepted가 개별 필드다 → ADR-0007의 `Finding`에 minutes 추정 추가


> **개정**: 대시보드 **범위**가 ADR-0020(Change Stack)으로 이관됐다. 이 ADR의 **토폴로지 결정은 그대로 유효**하다 — 단일 Node 프로세스, Hono + SSE, React/Vite SPA, `127.0.0.1` 바인딩, 인증 없음, Next.js 미사용.
>
> 패키지 구성 갱신 (ADR-0016~0021 반영):
> ```
> core/        엔진 (리뷰 파이프라인, 프로바이더, finding 스키마)
> config/      .coderabbit.yaml 스키마 + 계층 머지 + 출처 추적 (ADR-0006)
> store/       SQLite + Drizzle + 벡터 스토어 (ADR-0011, 0008)
> tools/       린터 프로비저닝 + 실행 (ADR-0005)
> commands/    @veriqo 명령 라우터 (ADR-0016)
> checks/      pre-merge checks + request changes workflow (ADR-0017)
> touches/     finishing touches (ADR-0018)
> issues/      enrichment + planner (ADR-0019)
> security/    security suite (ADR-0021)
> daemon/      Hono + SSE + 폴링 루프 + 스케줄러
> cli/         veriqo 커맨드
> dashboard/   Change Stack UI (ADR-0020)
> plugin/      Claude Code 플러그인
> ```
>
> 대시보드가 프로젝트 작업량의 지배적 부분이 되므로, ADR-0020의 티어 A(findings 4축 분류 + merge readiness)만으로 실사용 가능하게 만들고 B/C/D를 점진 추가한다.
**초안에서 삭제**: `npm i -g` 배포 제약, 대시보드 패키지 번들, `--host` + 인증 게이트, 팀 서버 모드 전환 고려

> **개정 요약 (개인용)**: 단일 Node 프로세스, Hono + SSE, React/Vite SPA, `127.0.0.1` 바인딩, 인증 없음 — **전부 유지**.
>
> 삭제된 제약: "`npm i -g veriqo`로 끝나야 한다"는 배포 요구. 내 머신에서 `pnpm dev` 또는 로컬 systemd/launchd로 띄운다. 따라서 **대시보드를 패키지에 번들하지 않는다** (Vite dev server 또는 빌드 산출물을 데몬이 서브, 둘 다 가능하게만).
>
> `--host` 옵션과 인증 게이트 논의도 삭제 — 필요하면 그때 만든다.
>
> 패키지 구성에서 `scm/` 패키지를 제거한다 (ADR-0013 개정: GitHub 직결). `providers/`는 구현체 1개이므로 `core/` 안으로 접는다.
>
> 최종 구성: `core/` (엔진 + 프로바이더) · `config/` · `store/` · `daemon/` · `cli/` · `dashboard/` · `plugin/`

## Context

TypeScript 단일 리포, 로컬 우선. 필요한 실행 주체: (a) CLI, (b) 상주 데몬(릴레이 pull, 리뷰 실행, 스케줄), (c) 웹 대시보드, (d) Claude Code 플러그인, (e) CI 러너. 이 다섯이 같은 엔진을 공유해야 한다(ADR-0003).

배포 제약: `npm i -g veriqo`로 끝나야 한다. 사용자가 프로세스 2개를 띄우거나 포트를 조정하게 만들면 안 된다.

## Decision

**단일 Node 프로세스가 데몬 + API + 대시보드 정적 자산을 모두 제공한다. 대시보드는 빌드 타임에 번들되어 패키지에 포함된다.**

```
veriqo/
  packages/
    core/          # 엔진. 경로에 독립적인 순수 로직
                   #   ReviewTask → Finding[]  (ADR-0003·0004·0005·0007)
    providers/     # InferenceProvider 구현 (ADR-0001)
    scm/           # SCM 어댑터 (ADR-0013)
    config/        # .veriqo/ 로딩·병합·JSON Schema (ADR-0006)
    store/         # SQLite + Drizzle (ADR-0011)
    daemon/        # Hono 서버: REST + SSE + 릴레이 pull 루프 + 스케줄러
    cli/           # veriqo 커맨드. 데몬 있으면 위임, 없으면 단발 실행
    dashboard/     # React + Vite SPA → 빌드 결과가 daemon이 서브하는 정적 자산
    plugin/        # Claude Code 플러그인 (/veriqo:review)
  relay/           # Cloudflare Worker (별도 배포, 오픈소스) — ADR-0002
```

### 데몬
- **Hono** 서버. `127.0.0.1`에만 바인딩(기본 포트 7391, 점유 시 자동 증가하고 `~/.config/veriqo/daemon.json`에 기록).
- 진행 상황은 **SSE**로 대시보드에 스트리밍한다. `claude --output-format stream-json --include-partial-messages`의 이벤트를 정규화해 릴레이한다. WebSocket을 쓰지 않는 이유: 단방향 진행률 스트림에 양방향 프로토콜은 과잉이고, SSE는 재접속 시맨틱이 기본 제공된다.
- `system/api_retry` 이벤트(`error` 카테고리: `authentication_failed`, `oauth_org_not_allowed`, `rate_limit`, `overloaded`, `billing_error`)를 대시보드 상태로 노출한다. 사용자가 왜 리뷰가 느린지/멈췄는지 알 수 있어야 한다.
- `total_cost_usd` + 모델별 breakdown을 리뷰마다 기록(프로바이더가 지원할 때). 클라이언트 측 추정치임을 UI에 명시.
- 릴레이 pull 루프, 스케줄러(감쇠·prune·제안 집계)를 같은 프로세스의 태스크로 돌린다.

### 대시보드
- **React + Vite SPA.** 빌드 산출물을 데몬이 정적 서브.
- 화면: 리뷰 목록/상세 · finding 상세(+ provenance, 반증 근거) · 차원별 분해 · 트랜스크립트 뷰어 · 룰 제안 승인 큐 · 설정 에디터(JSON Schema 기반) · 벤치마크 추이 · 비용.
- **인증 없음** (v1). `127.0.0.1` 바인딩 + `Origin` 검증 + CSRF 토큰으로 로컬 브라우저 공격만 방어한다. 로컬 단일 사용자 전제이므로 로그인 화면은 순수 마찰이다.
- localhost 바인딩을 해제하는 옵션(`--host`)은 제공하되, **인증 설정 없이는 거부**한다. 팀 서버 모드로 가는 문은 여기다.

### CLI
데몬이 떠 있으면 HTTP로 위임(진행률을 터미널에 렌더). 없으면 인프로세스 단발 실행. 사용자에게 데몬 존재 여부가 보이지 않아야 한다.

### Next.js를 쓰지 않는 이유
SSR·라우트 핸들러·서버 컴포넌트가 필요한 지점이 없다. 데이터는 전부 로컬 SQLite이고 클라이언트는 단일 브라우저다. Next.js는 단일 바이너리 배포와 `npm i -g` 설치를 무겁게 만들고, 데몬이 이미 API 서버이므로 서버 런타임이 둘이 된다.

## Consequences

- (+) `npm i -g veriqo && veriqo start`로 데몬 + 대시보드가 동시에 뜬다. 사용자가 알아야 할 것이 없다.
- (+) 엔진이 `core`에 순수 함수로 격리되어 5개 실행 경로가 같은 코드를 공유한다. ADR-0003의 테스트 매트릭스 폭발을 억제한다.
- (+) SSE 스트림이 Claude Code의 stream-json과 자연스럽게 매핑된다.
- (−) 대시보드를 패키지에 번들하면 npm 패키지 크기가 커진다. 수 MB 수준이면 수용.
- (−) 단일 프로세스라 대시보드가 리뷰 실행과 이벤트 루프를 공유한다. 리뷰는 자식 프로세스(`claude`)에서 도므로 CPU 블로킹은 제한적이지만, diff 정규화·해싱 같은 CPU 작업은 worker thread로 빼야 할 수 있다.
- (−) 인증 없는 대시보드는 `--host` 오사용 시 위험하다. 인증 미설정 시 하드 거부로 막는다.
- (−) 팀 서버 모드로 갈 때 인증·RBAC·멀티테넌시를 새로 얹어야 한다. 의도적 미래 비용이다.

## Alternatives considered

| 대안 | 기각 이유 |
|---|---|
| Next.js 대시보드 | 서버 런타임이 둘이 된다. SSR 필요 지점 없음. 단일 바이너리 배포가 무거워짐 |
| Electron/Tauri 데스크톱 앱 | 배포 파이프라인(코드사인, 자동업데이트, 3플랫폼)이 v1 범위를 압도한다. 브라우저로 충분 |
| 데몬과 대시보드 프로세스 분리 | 사용자가 2개를 관리해야 한다. 포트 2개, 실패 모드 2배 |
| CLI 전용(대시보드 없음) | 트랜스크립트·승인 큐·벤치마크 추이는 터미널에서 못 다룬다. 사용자가 명시적으로 대시보드를 요구 |
| WebSocket 대신 폴링 | 리뷰가 수십 초~수 분 걸리는데 진행률 없이 기다리게 만든다 |
