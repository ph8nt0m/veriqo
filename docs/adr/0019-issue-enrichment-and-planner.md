# ADR-0019: Issue Enrichment & Planner

**상태**: Revised (전수 정독) · 2026-09-13

> **개정 (전수 정독) — 정확한 출력 포맷과 Plan 구조**
> - **enrichment 출력 마크다운**(포맷 자체는 커스터마이즈 불가):
>   `## 🔗 Similar Issues` + `**Possible Duplicates**` / `**Related Issues**` · `## 🔗 Related PRs` (`#123 - 제목 [merged|open|closed]`) · `## 👤 Suggested Assignees` (`- [@user](url)`)
>
> **⚠️ 구현 차이 (2026-09-16)**: 유사 이슈·PR 탐색은 **BM25 어휘 유사도**다 (ADR-0008의 같은 제약). 중복 후보 판정은 **절대 임계가 아니라 1등 대비 비율**(0.75)을 쓴다 — 코퍼스마다 점수 범위가 달라 고정값은 어떤 리포에서는 전부 중복, 다른 리포에서는 전부 무관이 된다.
> - **GitHub만.** 공개·비공개 리포 모두 동작. **이슈를 편집하면 재분석 → 코멘트 갱신 → 라벨이 바뀌면 auto-planning 트리거**
> - 관련 이슈·PR 탐색은 **지식베이스의 의미 유사도 검색** — 이슈·PR을 **벡터화 표현으로 인덱싱**("원본으로 역변환 불가"). **ADR-0008의 learnings 벡터 스토어와 공유**
> - **⭐ Plan 구조 6섹션**: `Summary`(2~3문장) / `Research`(관련 파일·패턴·의존성·아키텍처 결정) / `Design Choices`(**결정 + 각각의 근거**) / `Phases` / `Tasks` / **`Agent Prompt`(phase별 + 통합, 기계 판독)**
> - **플랜 생성 5~10분.** **모든 플랜 버전 보존**(무엇을·언제·왜 결정했는지 감사 추적)
> - **신규 명령 `@veriqo plan`** → ADR-0016
> - 입력: 이슈 / **PRD** / **디자인 스펙** / 자유형식. 진입: 이슈 코멘트 / 웹앱 / IDE
> - GitHub·GitLab은 **이슈에 전체 플랜을 코멘트로 게시**하고 답글로 리파인. 나머지는 웹앱 chat 패널
> - 문서의 자기 주장: **"정확하고 컨텍스트가 풍부한 플랜은 실행 단계에 더 빠르고 저렴한 모델을 쓸 수 있게 한다"** — Veriqo는 Opus 고정(ADR-0014)이므로 이 이점은 지연 단축으로 나타난다

**근거**: [패리티 대조표 §9](../research/02-coderabbit-parity-matrix.md)

## Context

CodeRabbit의 설정 스키마에는 `issue_enrichment` 섹션이 독립적으로 존재하고, 문서에 `issues/*`(8페이지) + `plan/*`(4페이지)가 할당돼 있다. PR 리뷰와 별개의 제품 축이다. Veriqo 설계에는 전무했다.

## Decision

### Part 1 — Issue Enrichment (`issue_enrichment.auto_enrich.enabled`)

이슈가 열리면 Veriqo가 코멘트를 붙인다. 5개 기능:

| 기능 | 동작 |
|---|---|
| **중복 탐지** | 기존 이슈와 중복 여부 판정 |
| **🔗 유사 이슈** | 의미적으로 관련된 이슈 링크 |
| **🔗 관련 PR** | 이 이슈와 관련된 PR |
| **👤 제안 담당자** | 해당 코드 영역 기여 히스토리 기반 |
| **스마트 자동 라벨링** | `labeling.labeling_instructions[{label, instructions}]` + `labeling.auto_apply_labels` |

이슈를 편집하면 enrichment를 갱신한다. 비활성: `auto_enrich.enabled: false`.

### Part 2 — Issue Planner (`issue_enrichment.planning.*`)

| 항목 | 동작 |
|---|---|
| 수동 플래닝 | 이슈에 명령 |
| **자동 플래닝** | `auto_planning.enabled` + `auto_planning.labels[]` — 지정 라벨이 붙으면 트리거 |
| 플랜 구조 | 코드베이스 인식 구현 계획 |
| 플랜 리파인먼트 | 플랜에 대해 채팅으로 수정 |
| 리플래닝 | 재생성 |
| **버전 히스토리** | 플랜 버전 추적 |
| **Agent Handoff** | 승인된 플랜을 코딩 에이전트로 넘김 |
| 리포 해석 | 어느 리포에 대한 플랜인지 판정 |

**Agent Handoff는 Veriqo가 구조적으로 유리하다.** CodeRabbit은 플랜을 생성해 외부 에이전트(Claude Code, Cursor, Devin)로 *넘겨야* 한다. Veriqo는 Claude Code 안에서 도니 플랜 승인이 곧 실행 시작이다 — 왕복이 없다. ADR-0018의 Finishing Touches 파이프라인을 그대로 재사용한다.

### Part 3 — 이슈 생성
채팅으로 이슈 생성. `chat.integrations.jira.issue_template`로 Jira 설명 커스터마이즈.

### 트래커 지원
- **GitHub 이슈**: ✅ v1 (`gh issue`)
- GitLab / Azure DevOps: 후순위 (SCM 어댑터와 동일 판단 — ADR-0013)
- **Jira / Linear**: 🔷 MCP 서버 경유. `knowledge_base.jira.{usage, project_keys, excluded_project_keys}`, `knowledge_base.linear.{usage, team_keys}` 키는 수용하고 MCP로 구현

### 스토리지
플랜과 버전 히스토리는 SQLite에 (ADR-0011). 플랜 본문은 대용량이므로 blob 파일 + DB 경로 참조.

## Consequences

- (+) Agent Handoff에서 Veriqo가 CodeRabbit보다 우위다. 플랜 → 구현이 같은 세션이다.
- (+) 자동 라벨링·중복 탐지는 이슈가 쌓이는 리포에서 실질 가치가 있다.
- (−) PR 리뷰와 독립된 제품 축이라 작업량이 크다. 로드맵 후반으로 배치한다 — PR 리뷰 패리티가 먼저다.
- (−) 유사 이슈·중복 탐지는 의미 검색이 필요하다. ADR-0008의 learnings 벡터 검색 인프라를 공유한다(같은 임베딩 스토어 재사용).
- (−) 1인 리포에서 "제안 담당자"는 무의미하다. 구현하되 결과가 자기 자신이면 섹션을 생략한다.

## Alternatives considered

| 대안 | 기각 이유 |
|---|---|
| 이슈 기능 전체 생략 | 설정 스키마에 독립 섹션이 있고 12페이지가 할당된 실제 기능이다. 100% 패리티 요구에 반함 |
| Planner만, Enrichment 없음 | Enrichment가 더 싸고 일상 가치가 크다. 순서를 뒤집지 않는다 |
| Jira/Linear 네이티브 구현 | MCP로 충분하고, `usage`/`project_keys` 키 의미는 동일하게 유지 가능 |
