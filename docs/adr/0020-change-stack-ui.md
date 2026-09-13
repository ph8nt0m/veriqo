# ADR-0020: Change Stack — 리뷰 UI

**상태**: Revised (전수 정독, 전면) · 2026-09-13

> **⚠️ 전면 개정 (전수 정독) — 원안은 제목만 보고 썼다**
>
> Change Stack 9페이지(16,548 단어)를 정독한 결과 원안의 상당 부분이 부정확했다. 정정 요점:
> - **구조는 3계층**: 레이어 > 파일 > **range**(소스 라인 스팬). 요약·finding·리뷰 앵커가 **파일이 아니라 range에 붙는다** — "the range is the level that makes the rest work"
> - **레이어 선정 로직은 문서화되어 있다**(내가 "비공개"라고 단정한 것이 오류): 계약+구현+테스트는 한 레이어 / 번호는 **"누군가 이 변경을 설명할 순서"**이며 커밋 순서도 diff 순서도 아니다 / 레이어 간 의존은 번호로 추론하지 않고 별도 기록 / **파일·디렉터리 경계는 증거이지 규칙이 아니다** / 모델 생성물이라 재생성 시 달라질 수 있다
> - **primary view는 4개**: Overview / Layer / Blast Radius / **Architecture Impact**(원안에 없었다)
> - **필터는 severity 하나뿐** — category·type·effort는 **읽는 라벨이고 필터 축이 아니다**. 추가 토글은 resolved·outdated·다른 봇 숨김·CodeRabbit findings 전체 접기. 필터는 **PR이 아니라 계정에 저장**
> - **Needs your attention 4섹션**은 severity 순서가 아니라 **triage 순서**: Blockers / High priority / **Pending**(작업이 아니라 확인 대상) / Advisory
> - **merge readiness ≠ mergeability** — 밴드 4(Ready/Caution/Risky/Blocked) + confidence 3(**주장을 수식하며 변경을 수식하지 않는다**) + drivers(severity 3 + status 4: open/addressed/**superseded**/not relevant). mergeability는 별개 5상태
> - **리뷰 런 결과 5**: success/skipped/error/rate limited/cancelled. **success만 findings를 생산한다** — 나머지 4개에서 조용한 화면은 좋은 소식이 아니다
> - **스택 생성 경로 3**: Generated / Generated and repaired / **Synthetic**(누락 결과 대체 — 불완전으로 취급)
> - 복구 액션 3 중 **summary-only update**(전체 리뷰 없이 요약만 재생성, 스냅샷 유지 → 링크·채팅·pending 코멘트 앵커 보존)를 원안에 없었다. **가장 좁은 요청을 고르라**
> - 다이어그램은 **변경 성격에 맞춰 종류를 고른다** — class(스키마·타입) / sequence(API·요청응답) / flowchart(검증·데이터이동) / state(라이프사이클) / **ER(영속화)**. 그릴 게 없는 레이어는 **빈 탭으로 두고 시시한 것을 만들지 않는다**
> - 스냅샷 셀렉터는 **최대 25개**만 나열·해석. **draft ready 전환만 스냅샷을 무시하고 항상 live**
> - 키보드 단축키·검색(5소스, 60/200 상한)·타임라인(30/요청, 최대 100, 카테고리 5+3)·레일 드래그 범위(우 300~560px, 좌 220~420px)·테마(다크 14·라이트 11 syntax, 폰트 8)·컨텍스트 확장 20라인·200,000자 상한 등 수치가 전부 문서화돼 있다 → [research/04](../research/04-full-doc-read-findings.md) §change-stack 참조
> - **provider 매트릭스**: 머지는 **GitHub만**, suggestion 적용은 GitHub✅/GitLab⚠️(다른 메커니즘)/Bitbucket❌, 라인 앵커 없는 파일 코멘트는 Bitbucket❌, **draft는 GitLab·Bitbucket에서 CodeRabbit이 보관하고 24시간 후 만료**, Azure는 전체 read-only
> - **chat은 시작한 스냅샷에 고정**되고 **스레드당 활성 생성 1개**. stale 생성은 타이머가 아니라 **스레드를 다시 열 때** 정리된다

**수정 대상**: ADR-0012 (대시보드 범위)
**근거**: [패리티 대조표 §10](../research/02-coderabbit-parity-matrix.md)

## Context

CodeRabbit의 Change Stack은 문서 9페이지가 할당된 독립 리뷰 인터페이스다. PR을 "플랫 파일 목록"에서 **계층별 walkthrough**로 재구성한다. ADR-0012의 대시보드는 리뷰 목록 + finding 상세 수준이었고, 이것과는 규모가 다르다.

1인 사용에서도 이 UI가 가치가 있는 이유: 리뷰 결과를 읽는 도구이며, Veriqo가 6차원 팬아웃 + 검증으로 만드는 finding 양이 많아 분류·우선순위 없이는 읽을 수 없다.

## Decision

**대시보드를 Change Stack 패리티로 확장한다. 단 1인 가치 순으로 4단계로 나눈다.**

### 티어 A — findings 판독 (최우선)

| 기능 | 내용 |
|---|---|
| **4축 finding 분류** | **Type**(지적의 종류) / **Severity**(심각도) / **Category**(영역) / **Effort**(수정 비용). ADR-0007의 `Finding`에 `type`, `effort` 추가 |
| **Overview / Needs your attention** | 우선순위 + severity 밴드로 "지금 봐야 할 것" 분리 |
| **Merge readiness** | 점수 + **confidence**(점수 옆 신뢰도) + **drivers**(무엇이 점수를 움직였나). 문서 명시: **"merge readiness ≠ mergeability"** — 별개 개념으로 표시 |
| 필터 | 4축 + 해결 여부 |
| 스냅샷 간 리뷰 추적 | 이전 리뷰에서 이어지는지 |
| 자료 누락·stale 표시 | — |

### 티어 B — diff 읽기

| 기능 | 내용 |
|---|---|
| **시맨틱 / 라인 diff 전환** | 시맨틱 diff가 핵심 차별 |
| split / unified | |
| 컨텍스트 확장 | |
| **공백만 변경 필터** | |
| **blame** | |
| **Code Peek** | 심볼 정의 미리보기 |
| 비코드 rich diff | 산문·렌더 문서·이미지 |
| 저복잡도 요약 접기 | |
| 대형 변경 처리 | GitHub가 잘라내는 경우 |

### 티어 C — 구조 & 네비게이션

| 기능 | 내용 |
|---|---|
| **논리적 코호트/레이어 분해** | PR을 레이어별로 재구성. 레이어 선정 로직 |
| 범위별 요약 + 다이어그램 | |
| **커맨드 팔레트 + 키보드 네비게이션** | 1인 사용에서 가장 체감되는 기능 |
| 좌측 레일 / 우측 패널 / 주요 뷰 | |
| 아티팩트 검색 | |
| 읽은 것 추적 | |
| 활동 타임라인 | |
| 링크 공유 | 🔷 로컬이므로 공개 링크는 대상 없음 |

### 티어 D — 스냅샷 & 액션

| 기능 | 내용 |
|---|---|
| **스냅샷 모델** | 문서 핵심: **"읽는 것은 스냅샷(pinned), 행동하는 것은 live"**. 스냅샷 셀렉터, freshness, 무엇이 pinned이고 무엇이 live인지 |
| 리뷰 진행률·무효화 | 새 스냅샷 도착 시 pending 리뷰 처리 |
| **채팅이 스냅샷에 고정** | 스레드는 시작한 스냅샷에 머문다. 생성 관찰, 중단, **동시 생성 1개 제한** |
| 리뷰 작성 | 라인 선택 → 컴포저, 스레드 답글·resolve, 이미지 첨부, 제출, draft 보관 |
| Veriqo 제안 적용 | ADR-0018 연결 |
| draft ready 전환 | |
| **머지 + 머지 큐** | 머지 불가 이유, 머지 방식, 머지 큐 상태 |
| 코딩 태스크 시작 | ADR-0018 연결 |
| 그래프 뷰 | findings를 그래프로 |

### 구현 노트
- ADR-0012의 단일 Node 프로세스 + Hono + React/Vite + SSE 구조를 유지한다. 토폴로지는 바뀌지 않는다.
- 시맨틱 diff는 자체 구현하지 않는다 — tree-sitter 기반 구조 diff 라이브러리를 쓰고, 실패 시 라인 diff로 폴백한다.
- Code Peek / blame은 `git blame` + ADR-0005의 grep 기반 심볼 조회로 충분하다. LSP를 끌어오지 않는다.
- 스냅샷은 `patchId`(ADR-0003)가 곧 스냅샷 ID다. 이미 있는 개념을 재사용한다.
- Slack/Discord 알림 연동(`change-stack/notifications`)은 🔷 후순위. 1인 가치 낮음.

## Consequences

- (+) 6차원 팬아웃이 만드는 finding 양을 4축 분류 + Needs your attention으로 읽을 수 있게 된다. 이 UI 없이는 ADR-0004의 출력이 압도적이다.
- (+) `patchId` = 스냅샷 ID 매핑으로 스냅샷 시스템이 공짜에 가깝다.
- (+) merge readiness + confidence + drivers는 "머지해도 되나"에 대한 단일 판단 지점을 준다.
- (−) 대시보드가 프로젝트 작업량의 지배적 부분이 된다. 티어 A만으로 실사용 가능하게 만들고 B/C/D를 점진 추가한다.
- (−) 시맨틱 diff는 언어별 품질 차이가 크다. tree-sitter 그래머가 없는 언어는 라인 diff로 떨어지고, 이건 수용한다.
- (−) 스냅샷 모델(pinned vs live)은 상태 관리가 까다롭다. 오래된 스냅샷을 보면서 액션하면 무엇이 일어나는지 명시적으로 처리해야 한다 — 문서가 이 케이스를 별도 절로 다루는 이유.
- (−) `Finding`에 `type`/`effort` 2필드가 추가되므로 ADR-0007 스키마 버전이 올라간다.

## Alternatives considered

| 대안 | 기각 이유 |
|---|---|
| ADR-0012의 단순 대시보드 유지 | finding 양을 읽을 수 없다. 4축 분류와 merge readiness가 없으면 팬아웃의 출력이 쓸모없어진다 |
| GitHub PR UI에만 의존 | Change Stack의 존재 이유가 GitHub 플랫 파일 목록의 한계다. 패리티 불가 |
| 시맨틱 diff 자체 구현 | tree-sitter 기반 기존 라이브러리로 충분. 자체 구현은 범위 초과 |
| LSP 도입 (Code Peek용) | ADR-0005가 이미 기각. git blame + grep으로 충분 |
