# ADR-0021: Security Suite

**상태**: Revised (전수 정독, 전면) · 2026-09-13

> **⚠️ 전면 개정 (전수 정독) — 원안은 제목만 보고 썼다**
>
> - **PR Findings와 Agent Findings는 별개 결과 집합**이다(문서가 두 번 강조). PR Findings = PR 리뷰 코멘트에서 제기된 보안 이슈. Agent Findings = AI Deep Scan 결과. 원안은 둘을 뭉갰다
> - **severity 조정 알고리즘이 문서화되어 있다**: External reachability 변화없음 / Internal **1단계 하향**(토폴로지가 internal-only로 고확신 식별하면 **low 상한**) / Unreachable **low 상한** / Difficult exploitability **1단계 하향** / Theoretical **low 상한** / Unknown은 변화없음
> - **External reachability 성립 조건**: 명명된 public API·프레임워크 진입점에서 시작하고 sink에서 끝나며 **소스에서 확인된 완전한 호출자 체인**만. 불완전·모호·과거·휴리스틱 증거는 **planning lead로 남고 reachability를 성립시키지 못한다**
> - **AI Deep Scan 3단계**: **Map**(subsystem 그룹화 + 진입점·신뢰경계·통제·sink·설정 매핑) → **Investigate** → **Verify**(인용 코드를 다시 열고 **중복·완화됨·추측성·테스트전용·데드코드·도달불가 후보 기각**). **룰 기반 결과는 후보 신호일 뿐 리포 증거로 확인 전에는 보고되지 않는다**
> - **Attack surface는 5 lane**: Entry points / Trust boundaries / Access controls / Sinks / Security config. 맵 소스 3가지가 **커버리지 %의 의미를 결정**하며 **"알려진 리뷰된 표면의 100%는 리포 전체가 매핑·검증됐다는 뜻이 아니다"**
> - **Architecture Impact가 Blast Radius와 별개 아티팩트**다(원안에 없었다). 리스크 라벨 5(Minimal~Critical) + 섹션 7(**Hardening proposals**는 "관찰된 취약점이 아니라 제안")
> - **Security Learnings 스코프 3**: `Auto`(추론, 불확실하면 current file) / `Current file` / `Entire repository`. **learning 생성이 현재 finding을 dismiss하지 않는다.** 동작과 스코프가 **모두** 일치할 때만 적용. 최신 **100개**까지 나열
> - **Dismiss ≠ Resolve**: Dismiss 3옵션(Ignore / Create a learning / **Create a path instruction**) vs Resolve(공백 아닌 보충 컨텍스트 **≤10,000자** 필요, 이미 resolved면 재실행 불가)
> - **내보내기: CSV·JSON·SARIF·PDF** — **SARIF가 존재한다.** PDF만 현재 필터를 반영
> - 공유 2방식: `For humans`(링크) / **`For agents`(finding 상세+권고를 담은 자기완결적 Markdown)**
> - 접근 권한이 **read/write/delete 3단계**로 구분된다
> - AI Deep Scan은 **SCA도 SBOM도 하지 않는다.** **AI·LLM 애플리케이션 취약점(prompt injection, improper output handling, excessive agency)** 을 탐지 범위에 포함한다
> - 설정 한도: path exclude **100항목×512자**, repository context **4,000자**, Custom Path Instructions **100개×4,000자**, 주간 스케줄 1개(IANA 타임존)
> - 4단계(Attack Surface / Blast Radius 그래프)는 여전히 별도 프로젝트급이며 **ADR-0005를 뒤집어야 한다**는 판단은 유효하다

**근거**: [패리티 대조표 §11](../research/02-coderabbit-parity-matrix.md)

## Context

CodeRabbit Security는 문서 4페이지에 독립 제품으로 기술되어 있고, PR 리뷰의 `security` 차원과는 별개다. Veriqo 설계에는 ADR-0004의 `security` 리뷰 차원만 있었다.

이 영역은 패리티 대상 중 **가장 무겁다.** Attack Surface 맵과 Blast Radius 그래프는 각각 별도 프로젝트급이다. 따라서 난이도 순으로 단계를 나눈다.

## Decision

**4단계로 나누고, 1·2단계를 PR 리뷰 패리티와 함께 넣고 3·4단계를 후순위로 둔다.**

### 1단계 — PR Findings 등급화 (쉬움, 가치 높음)

| 기능 | 내용 |
|---|---|
| **Reachability 등급** | 취약 코드가 실제로 실행 경로에 도달하는가. ADR-0004의 `blast-radius` 차원과 동일 기법(호출자 역추적) |
| **Exploitability 등급** | 도달 가능하다면 실제 악용 가능한가 |
| PR Findings 필터 | 등급 기준 필터 |

`Finding`에 `reachability` / `exploitability` 필드를 추가한다 (ADR-0007). 두 등급이 ADR-0009의 노이즈 게이트에 입력으로 들어간다 — 도달 불가 취약점은 게시 우선순위를 낮춘다.

### 2단계 — Security Repository Learnings (쉬움, 가치 높음)

문서 명시: 취약점을 ignore할 때 **수용 위험 가이던스**로 저장되고, 이후 스캔에서 **동작과 파일/리포 스코프가 일치하는 동등 findings를 억제**한다. **일반 learnings와 별도 저장소**다.

- SQLite에 `security_learnings` 테이블을 별도로 둔다 (ADR-0011)
- ADR-0008의 일반 learnings와 섞지 않는다 — CodeRabbit이 분리한 이유를 따른다
- `Dismiss finding` → security learning 생성. `Resolve finding`은 별개(실제로 고침)
- **Fix with AI** → ADR-0018의 Finishing Touches 파이프라인 재사용

### 3단계 — AI Deep Scan (중간)

diff가 아니라 **리포 전체**를 대상으로 하는 심층 스캔.

| 설정 | 내용 |
|---|---|
| 브랜치 + 제외 경로 | 스캔 대상 |
| 리포 컨텍스트 | 추가 컨텍스트 |
| **반복 스케줄** | 주기적 자동 스캔 |
| 상태 추적 | 진행/완료/실패 |
| 커버리지·증거 | 무엇을 봤고 근거가 무엇인지 |

로컬 등가: ADR-0012의 데몬 스케줄러에 스캔 잡을 추가한다. 리포 전체 스캔은 비싸므로 **시간 분리**(내가 코딩하지 않는 시간)가 여기서는 정당하다 — 비용이 아니라 리포 전체 스캔이 수십 분 걸리기 때문.

`security/index`의 **Security Architecture Review**(언제 나타나나 / 평가 해석 / 증거 추적 / 한계)도 이 단계에 포함한다.

### 4단계 — Attack Surface & Blast Radius 그래프 (무거움, 후순위)

| 기능 | 내용 |
|---|---|
| **Attack Surface 맵** | 맵 구성, 생성 방식, **검증 커버리지** 읽기, 커버리지 개선·갱신, 지속 포스처 관리 |
| **Security Blast Radius 그래프** | 영향 맵 탐색, 그룹 컴포넌트 확장, 컴포넌트/관계 검사, diff로 복귀, 그래프 최신화 |

**⚠️ 이 단계는 ADR-0005(인덱싱 없음)와 충돌한다.** 지속적인 컴포넌트 그래프와 커버리지 추적은 영속 인덱스를 요구한다. 로컬 에이전트 탐색으로는 PR 단위 blast-radius는 되지만 리포 전체의 상시 최신 그래프는 안 된다.

해결: 4단계에 진입하면 **ADR-0005를 supersede하는 새 ADR**을 쓴다. `.veriqo/cache/`에 git SHA로 무효화되는 컴포넌트 그래프를 두고, 3단계 Deep Scan 실행 시 갱신한다. ADR-0005의 revisit 조건("blast-radius 탐지가 약하면 경량 온디맨드 인덱스")이 여기서 발동한다.

### 툴 연계
ADR-0005 개정의 프로비저닝 계층이 보안 도구를 담당한다: TruffleHog, Betterleaks, Semgrep/OpenGrep, Checkov, Trivy, OSV-Scanner, Presidio(PII), Brakeman, SkillSpector. 전부 단일 바이너리로 로컬 실행 가능하다.

## Consequences

- (+) 1·2단계가 싸고 가치가 크다. reachability 등급은 이미 있는 blast-radius 기법 재사용이고, security learnings는 테이블 하나다.
- (+) `Dismiss → security learning → 동등 findings 억제`는 보안 스캐너의 최대 불만(같은 오탐이 계속 나옴)을 해결한다.
- (+) Fix with AI가 Finishing Touches 파이프라인 재사용이라 추가 작업이 작다.
- (−) 3단계 Deep Scan은 리포 전체이므로 느리고 쿼터를 많이 먹는다. 스케줄 실행 + 진행률 표시가 필수.
- (−) 4단계는 사실상 별도 프로젝트다. 이것 없이 "100% 패리티"를 주장할 수 없다는 점을 명시한다 — 미완료로 남는다면 그렇게 기록한다.
- (−) 4단계 진입 시 ADR-0005(인덱싱 없음)를 뒤집어야 한다. 로컬 아키텍처의 최대 이점 하나를 부분적으로 포기하는 결정이므로 그때 별도 ADR로 명시적으로 판단한다.

## Alternatives considered

| 대안 | 기각 이유 |
|---|---|
| `security` 리뷰 차원만 유지 | CodeRabbit Security는 독립 제품 축이다. 패리티 불가 |
| 4단계를 먼저 | 가장 비싸고 1인 가치가 가장 불확실하다. 1·2단계가 압도적으로 효율적 |
| security learnings를 일반 learnings에 병합 | CodeRabbit이 분리했다. 스코프 매칭 규칙("동작 + 파일/리포 스코프 일치")이 다르다 |
