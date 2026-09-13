# ADR-0009: 노이즈 제어 — 다층 억제 + 정밀도 벤치마크

**상태**: Revised 2회 (전수 정독) · 2026-09-13

> **⚠️ 2차 개정 (전수 정독)**
> - **`fileChangeLimit` 기본값 정정**: CodeRabbit의 Files/review는 **Essentials 150, Team 이상 300**이고 **path filter 제외 후에 센다.** 300 초과 리뷰는 usage pricing으로도 지원하지 않는다. → Veriqo 기본값을 **300**으로, 하드 상한을 300으로 둔다 (내가 쓴 60·150은 근거 없었다)
> - **`profile`은 툴별로 정확한 룰 매핑을 갖는다** — 전수는 [04-full-doc-read-findings.md](../research/04-full-doc-read-findings.md) §tools 참조. 예: Trivy `--severity CRITICAL,HIGH` vs 전체 / PHPStan level 3(error) vs level 8(warning) / **PHPCS는 chill에서 완전 스킵** / YAMLlint `relaxed` vs `default` / Ruff 9룰셋 vs +20룰셋. Veriqo의 프로비저닝 계층(ADR-0005)이 이 매핑을 그대로 구현해야 패리티다
> - **`slop_detection`은 첫 전체(비증분) 리뷰에서만** 실행
> - 노이즈 억제에 추가할 것: **툴이 이미 CI에서 돌고 있으면 스킵**(ADR-0005 참조) — 중복 findings의 최대 원천


> **개정 (CodeRabbit 패리티)** — `profile` 3단계의 **정확한 의미**를 반영한다. 원안은 이름만 차용했다.
>
> | Profile | CodeRabbit 정의 (그대로 구현) |
> |---|---|
> | `quiet` | **critical·major이면서 동시에 high-impact인 것만 인라인 게시.** 나머지는 전부 리뷰 요약의 **접힌 섹션에 그룹화** — 피드백을 잃지 않으면서 PR 대화를 깨끗하게 유지 |
> | `chill` | **기본값.** 중요한 이슈에 집중 — 버그·보안·필수 수정 중심으로 적은 수의 고신호 코멘트 |
> | `assertive` | 포괄적 피드백 — 스타일·베스트프랙티스·마이너 개선 포함. 코멘트 수가 많아지고 nitpicky하게 느껴질 수 있음 |
>
> **핵심**: `quiet`은 finding을 **버리지 않는다.** 인라인에서 요약의 접힌 섹션으로 **옮긴다**. 원안의 "게이트에서 보류"와 의미가 다르다 — 게이트는 버리고, profile은 재배치한다. 둘을 분리해 구현한다.
>
> **`tone_instructions`** (≤250자): 코멘트 작성 **문체**만 바꾼다. 개수는 바꾸지 않는다 — 개수는 `profile`. CodeRabbit 문서가 이 구분을 명시한다.
>
> **`language`**: 리뷰 출력 언어. ISO 코드. **`ko` / `ko-KR` 지원** — 한국어 리뷰가 1급 기능이다.
>
> **`slop_detection`** (신규): `{enabled, include_all_authors(false), label}`. 저품질 AI 생성 PR 탐지. **첫 전체(비증분) 리뷰에서만** 실행. 기본적으로 collaborator/contributor/org member/owner는 면제되며 `include_all_authors: true`로 포함 가능(서비스·자동화 계정은 여전히 면제). 머지를 차단하지 않고 Walkthrough에 노트 + 선택적 라벨.
>
> **`abort_on_close`**: PR이 닫히거나 머지되면 진행 중 리뷰 중단.
>
> ADR-0015에서 이전된 스킵 규칙은 유지한다.
**초안에서 삭제**: 마케팅 자산으로서의 벤치마크, train/holdout 코퍼스, 공개 수치, 실제 PR 코퍼스 대조

> **개정 요약 (개인용)**: **노이즈 5계층은 전부 유지한다.** 노이즈가 이탈 사유인 건 사용자가 나 혼자여도 같다 — 오히려 내가 매일 보는 코멘트라 더 민감하다.
>
> **기본값 하향은 철회됐다** (ADR-0014 재개정, ADR-0015 기각). 차원 6개 전부, Opus, `effort: xhigh`, 전체 검증. `fileChangeLimit`은 150으로 복귀 — 노이즈가 아니라 비용 때문에 내렸던 값이다.
>
> 노이즈 통제는 **모델·차원을 줄이는 방식이 아니라 게이트로만** 한다: `minConfidence`, `strictness`, severity 임계, 중복 억제, 무시 목록, 시간 감쇠.
>
> ADR-0015에서 살아남은 스킵 규칙을 여기로 흡수한다 (비용이 아니라 노이즈 대책):
> - 문서만 변경된 PR (`**/*.md` only) — 기본 스킵, 설정으로 켤 수 있음
> - 락파일·생성 파일·스냅샷만 변경된 PR — `pathFilters`로 전부 제외되면 스킵
> - 의존성 봇 PR (`excludeAuthors`) — 락파일 외 변경이 있으면 리뷰
>
> 벤치마크는 **경량 회귀 스위트**로 축소한다:
> - 시드 버그 케이스 15~30개 (직접 주입, 내가 실제로 겪은 버그 유형 위주)
> - 프롬프트 변경 전후로 수동 실행 → 탐지율/코멘트 수/REJECTED 비율 비교
> - `docs/benchmarks/`에 결과 커밋
> - **train/holdout 분리, 실제 PR 코퍼스, CI 자동 실행은 하지 않는다**
>
> 유지 이유: 프롬프트는 회귀가 조용한 종류의 코드다. 규모와 무관하게 "고쳤는데 다른 게 나빠졌다"를 모르면 안 된다. 다만 30개 케이스 수동 실행으로 충분하다.

## Context

조사에서 반복 확인된 사실: **모든 AI 리뷰어가 기본 설정에서 너무 수다스럽고, 설정 튜닝 없이는 쓸 수 없다.** 상위권은 precision 98%를 주장한다. 노이즈가 곧 이탈 사유이므로, 이를 단일 대책이 아니라 계층으로 다뤄야 한다.

또 한 가지: **측정 없이는 개선이 불가능하다.** 경쟁사들이 "시드 버그 82% vs 44%", "false positive 2건/run" 같은 수치로 경쟁하고 있으므로 벤치마크는 마케팅 자산이기도 하다.

## Decision

### 노이즈 억제 5계층 (앞 단계가 뒤 단계보다 항상 저렴하다)

| # | 계층 | 수단 |
|---|---|---|
| 1 | **입력 제한** | `pathFilters`(생성 파일·스냅샷·벤더 제외), `fileChangeLimit`, 증분 리뷰 기본, 기본 차원 3개(style·maintainability 기본 비활성) |
| 2 | **생성 제약** | `failureScenario` 필수(ADR-0007) — 구체적 실패 경로를 못 쓰면 finding이 생성되지 않는다 |
| 3 | **적대적 검증** | Stage 2에서 REJECTED 폐기 (ADR-0004) |
| 4 | **게시 게이트** | `minConfidence`, `strictness` 1~3, severity 임계, `verdict: PLAUSIBLE` 처리 정책, 기존 PR 코멘트와 중복 억제, `finding.id` 무시 목록 |
| 5 | **시간 감쇠** | 반복 무시 카테고리/룰의 신뢰도 점진 하향 → 3주 후 임계 아래 (ADR-0008) |

### 사용자 노출 레버 (조사에서 검증된 것만)
`strictness` 1~3 · `minConfidence` · `effort` low/default/high/max · `profile` quiet/chill/assertive · `dimensions` on/off · `output.summaryOnly` (인라인 생략) · `output.confidenceScore` (신뢰도 노출) · `autoApproveLowRisk` (저위험 PR 자동 승인)

**기본값은 보수적으로 잡는다.** `strictness: 2`, `minConfidence: 0.7`, `profile: chill`, 차원 3개, `PLAUSIBLE`은 기본 보류. 조사 결과 "기본 설정이 수다스러워서 튜닝해야 함"이 공통 불만이므로, **기본값이 조용한 쪽**이 차별점이 된다. 탐지율이 아쉬운 사용자는 올릴 수 있지만, 노이즈에 질린 사용자는 이미 떠난다.

### 정밀도 벤치마크 (M2부터 상시 운영)

경쟁 서술의 근거이자 회귀 방지 장치. 세 가지를 구축한다:

1. **시드 버그 스위트** — 공개 OSS 리포에 알려진 결함 유형(off-by-one, null, 경쟁 조건, 인젝션, 트랜잭션 경계 등)을 주입한 PR 세트. 탐지율(recall) 측정. Greptile 82% / CodeRabbit 44%가 공개된 비교 기준선.
2. **실제 PR 코퍼스** — 리뷰가 완료된 실제 PR. Veriqo finding을 사람 리뷰 코멘트와 대조해 (a) 정밀도 (b) 미탐지 측정.
3. **노이즈 지표** — PR당 코멘트 수, 무시율, REJECTED 비율. `REJECTED` 비율이 5% 미만이면 Stage 2가 일하지 않는 것이므로 ADR-0004의 revisit 트리거.

CI에서 매 엔진 변경마다 돌리고, 추적 지표를 `docs/benchmarks/`에 커밋한다. **프롬프트 변경을 벤치마크 없이 머지하지 않는다** — 프롬프트는 회귀가 조용한 종류의 코드다.

## Consequences

- (+) 5계층이 각각 독립적으로 조정 가능하다. 노이즈 문제가 생겼을 때 어느 계층인지 특정할 수 있다.
- (+) 계층 순서가 비용 순이라, 값싼 필터가 비싼 추론 이전에 걸러낸다.
- (+) 벤치마크가 마케팅 자산 + 회귀 게이트를 동시에 한다.
- (−) 보수적 기본값은 초기 사용자가 "별로 안 잡는다"고 느낄 위험이 있다. 온보딩에서 `effort: high`로 한 번 돌려보게 유도하고, 대시보드에 "게이트에서 보류된 N건" 카운트를 노출해 조절 가능함을 알린다.
- (−) 벤치마크 구축은 실제 비용이 드는 작업이며 M2로 미뤄진다. 그 전까지 프롬프트 변경은 회귀 위험을 안고 간다 — 알고 감수한다.
- (−) 시드 버그 스위트는 과적합 위험이 있다. 주기적으로 새 케이스를 추가하고, train/holdout을 분리한다.

## Alternatives considered

| 대안 | 기각 이유 |
|---|---|
| 공격적 기본값 + 사용자 튜닝 기대 | 조사에서 확인된 공통 불만 그대로. 사용자는 튜닝하지 않고 떠난다 |
| 단일 레버(strictness)만 노출 | 노이즈 원인이 다양해 하나로 못 잡는다. 단 레버가 10개면 아무도 안 쓰니 위 목록으로 제한 |
| 벤치마크 없이 체감으로 튜닝 | 프롬프트 회귀가 조용하다. 경쟁사가 수치로 경쟁하는 시장에서 근거 없는 주장은 불가 |
| ML 분류기로 노이즈 필터 | 학습 데이터가 없다. Stage 2의 모델 반증이 더 정확하고 즉시 가능 |
