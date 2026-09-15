# ADR-0017: Pre-Merge Checks + Request Changes Workflow

**상태**: Revised (전수 정독) · 2026-09-13

> **개정 (전수 정독) — `post_merge_actions` 상세가 이 ADR에 속한다**
> Post-Merge Actions는 **Pre-Merge Checks의 머지 시점 대응물**이다(pre는 랜딩 전 게이트, post는 랜딩 후 작업). 원안은 키만 언급했다.
> - **최대 5개.** `name`(대소문자 무시 유일, ≤100자) / `prompt`(**결정론적 자연어**, ≤10,000자) / `enabled`(기본 true)
> - 리뷰 중 walkthrough의 **`🚀 Post-Merge Actions`** 섹션에 체크박스로 나타나고 **CodeRabbit이 이 PR에 해당한다고 판정할 때만 체크된다. 해당성을 판정할 수 없으면 미체크로 남는다**
> - **기본 브랜치로 머지될 때만** 실행(다른 브랜치 머지는 트리거하지 않음). 체크가 남은 액션만 실행
> - **출력 모드 3**: 파일 편집 → **기본 브랜치 대상 후속 PR**(제목 접두어 **`🔧 CodeRabbit Post-Merge Recipe:`**, 액션별 브랜치 접미어, **머지해도 재귀하지 않는다**) / 자유형식 리포트 → 결과 코멘트 인라인 / **MCP 툴 전달**(Linear·Jira·GitHub 이슈·Slack)
> - prompt에 **필터 조건(라벨·경로·브랜치명) 포함 가능**
> - **신규 명령**: `@veriqo skip post-merge actions [--name "A" --name "B"]` (이름 정확 일치, 대소문자 보존) → ADR-0016
> - 결과 코멘트: ✅ 성공(후속 PR 링크/리포트/연동 전달 노트) / ❌ 실패(짧은 이유 + **작성자를 최상단 @멘션**). **실행 후 재트리거 미지원**

**근거**: [패리티 대조표 §5, §6](../research/02-coderabbit-parity-matrix.md)

## Context

CodeRabbit은 리뷰 코멘트와 **별개의 게이팅 시스템**을 갖는다. 리뷰는 "봐야 할 것"을 말하고, pre-merge checks는 "통과/실패"를 판정한다. 그리고 request changes workflow가 이 둘을 GitHub 리뷰 상태에 연결해 Veriqo를 required reviewer로 쓸 수 있게 만든다.

Veriqo 설계에는 상태 체크 3상태만 있었고, 판정 가능한 체크 개념과 승인 워크플로가 전무했다.

## Decision

### Part 1 — Pre-Merge Checks

**내장 체크 4종**

| 체크 | 설정 | 판정 로직 |
|---|---|---|
| `docstrings` | `{mode, threshold}` (기본 80) | **현재 diff가 건드린 함수**의 docstring 커버리지. `pass` / `fail` / **`indeterminate`(비차단)**. indeterminate는 분석 가능 파일이 부족할 때이며, 설명에 스킵 파일 목록(미지원 확장자, 분석 실패)을 나열한다. 측정된 커버리지가 임계 미달이면 indeterminate가 아니라 **fail** |
| `title` | `{mode, requirements}` | 제목이 변경을 정확히 반영 + `requirements` 자연어 준수 |
| `description` | `{mode}` | Git 플랫폼 PR 템플릿 준수 |
| `issue_assessment` | `{mode}` | 링크된 이슈를 다루면서 범위 외 변경이 없는지. ADR-0007의 링크 이슈 평가 결과를 입력으로 받는다 |

**커스텀 체크**
`custom_checks[{name, mode, instructions}]` — `name` ≤50자 유일, `instructions` ≤1000자 자연어.

에이전트에 **주는 것**: 변경 파일·스니펫·관련 git 히스토리 / PR 제목·설명·링크 이슈·리뷰 논의 / **ast-grep + ripgrep** / 샌드박스 셸 / 웹 조회 / MCP 툴
에이전트에 **주지 않는 것** (CodeRabbit 제약을 그대로 복제):
- 테스트 스위트 실행 불가
- `node_modules`/`dist`/빌드 산출물 접근 불가
- 임의 리포 코드 실행 불가
- **특정 라인 인라인 코멘트 불가** — 결과는 요약 테이블에만
- PR 승인 상태·리뷰어 배정 조회 불가
- 리뷰 자체 수정 불가 (그건 `path_instructions`로)

> 로컬 실행이면 테스트 실행과 `node_modules` 접근이 **기술적으로 가능**하다. 그래도 **막는다** — CodeRabbit과 판정 결과가 달라지면 패리티가 아니다. 제약을 완화하려면 별도 옵트인 키(`custom_checks[].allow_build: true`)로 분리하고 기본은 CodeRabbit과 동일하게 둔다.

**시행 모드 3단계**: `off` / `warning`(기본, 비차단) / `error`(request changes workflow와 결합 시 머지 차단)

**결과 표시** (Walkthrough)
2개 테이블 — **실패 체크**(눈에 띄게) / **통과 체크**(접이식). 각 행: `Objective` / `Status` / `Explanation` / `Resolution`.

| Status | 의미 |
|---|---|
| ❌ Error | 실패. request changes 켜져 있으면 머지 차단 |
| ⚠️ Warning | 실패하나 비차단 |
| ✅ Passed | 통과 |
| ❓ Inconclusive | 지시문 불완전 / 정보 부족 / 분석 미완. **차단하지 않음** |

테이블에는 각 필드 프리뷰만 넣고, 전체 `Explanation`/`Resolution`은 per-check **`Full details`** 접이식 섹션에 붙인다.

**언블록**
Walkthrough의 **Ignore failed checks 체크박스** → 해당 행에 `[IGNORED]` 태그. **해당 PR만** 적용. `override_requested_reviewers_only: true`(기본 false)면 요청된 리뷰어만(작성자 제외) 가능하고 누가 오버라이드했는지 기록.

**명령** (ADR-0016): `run pre-merge checks`, `evaluate custom pre-merge check --name X --instructions Y [--mode ...]`, `ignore pre-merge checks`

### Part 2 — Request Changes Workflow

`reviews.request_changes_workflow` (기본 **false**)

```
리뷰가 실행 가능한 인라인 코멘트를 남김
   → request-changes 리뷰 제출
작성자 수정 → 다음 리뷰
   → 해결된 스레드 자동 resolve
승인 요건 평가:
   ① 최신 커밋이 리뷰 완료
   ② 모든 필수 리뷰 스레드 resolve
   ③ 실패한 pre-merge check 없음
   → 전부 충족 시 approve 제출
   → 단, 제출 직전 PR HEAD 불변 재확인
```

**승인 보류 조건** (전부 구현):
- 최신 리뷰가 없음 / 진행 중 / 실패 / 레이트리밋
- 현재 HEAD가 리뷰한 커밋 목록에 없음
- 필수 스레드 미해결
- pre-merge check 실패
- 승인 요건 검증 중 HEAD 변경

**특수 케이스**
- 경로 필터로 **모든** 변경 파일이 제외되면 → 리뷰 내용은 스킵하되 나머지 승인 요건은 평가하고 승인 가능
- 레이트리밋 런에서도 해결된 스레드는 resolve할 수 있으나, 최신 커밋이 리뷰를 완료하지 않았으므로 승인은 보류
- `resolve` / `approve` 명령은 **명시적 오버라이드** — 최신 커밋 리뷰 완료·체크 통과 요건을 우회한다. HEAD 불변은 여전히 확인

## Consequences

- (+) Veriqo를 브랜치 보호의 required reviewer로 쓸 수 있다. 리뷰 툴이 실제 게이트가 된다.
- (+) 체크가 리뷰와 분리돼 있어 "봐야 할 것"과 "통과/실패"가 섞이지 않는다.
- (+) `indeterminate`/`Inconclusive`를 비차단으로 두는 설계가 오탐으로 머지를 막는 최악을 방지한다.
- (−) 커스텀 체크 에이전트에 의도적으로 제약을 거는 것은 로컬 능력을 버리는 일이다. 패리티를 위한 선택이며 `allow_build` 옵트인으로 탈출구를 남긴다.
- (−) 승인 요건 5개 + HEAD 레이스 재확인은 상태 기계가 까다롭다. 요건 평가를 순수 함수로 분리해 단위 테스트로 전수 커버한다.
- (−) 1인 리포에서 자기 PR에 자기가 approve하는 것은 GitHub가 제약할 수 있다. 동작 확인 후 제약이 있으면 상태 체크로 대체하고 문서에 기록한다.

## Alternatives considered

| 대안 | 기각 이유 |
|---|---|
| 상태 체크만 (pre-merge checks 없음) | 판정 가능한 체크가 없으면 docstring 커버리지·제목 규칙 같은 게이트를 걸 수 없다 |
| 커스텀 체크에 빌드/테스트 허용 (기본) | CodeRabbit과 판정이 달라진다. 100% 패리티 요구 위반 |
| request changes 기본 활성 | CodeRabbit 기본값이 false다. 기본값까지 일치시킨다 |

---

## `allow_build` 구현 (2026-09-15)

이 ADR 은 "로컬 실행이면 테스트 실행이 기술적으로 가능하지만 막는다. 완화하려면
`custom_checks[].allow_build: true` 로 분리한다"고 정했다. 그 옵트인을 구현하면서
**두 가지를 더 요구한다.**

### 셸은 열되 쓰기는 열지 않는다

`BUILD_CHECK_TOOL_POLICY` 는 리뷰 정책에 **`Bash` 하나만** 더한다.
`Write`·`Edit`·`NotebookEdit` 는 그대로 막혀 있다 — 빌드·테스트를 돌리는 것과
리포를 고치는 것은 다른 권한이고, 체크는 판정만 한다.

`safeMode`·`restricted`·`strictMcpConfig`·`permissionMode: dontAsk` 는 그대로
유지된다. `bypassPermissions` 는 어떤 경로에서도 쓰지 않는다 (ADR-0010).
네트워크(`WebFetch`·`WebSearch`)와 간접 실행(`Task`·`Workflow`·`Skill`)도
빌드 정책에서 여전히 막힌다 — 테스트를 돌리라고 연 문이 유출 경로가 되면 안 된다.

### 신뢰 목록을 요구한다

`allow_build` 는 **신뢰한 리포에서만** 열린다 (ADR-0010). 신뢰하지 않는 리포에서
셸을 열면 리뷰가 임의 코드 실행 경로가 된다 — 조직 모드에서는 우리가 클론까지
하므로 이 경계가 특히 중요하다.

**조용히 무시하지 않는다.** 사용자가 켰는데 안 돌면 왜 안 되는지 알아야 하므로,
읽기 전용으로 강등하고 그 사실과 해결 방법(`veriqo trust`)을 설정 문제로 보고한다.

### 남은 것

`ast-grep` 은 아직 없다. 린터 프로비저닝 결정(어디에 어떤 버전을 둘 것인가)과
묶여 있고, 그전에는 `Grep`·`Glob` 으로 대신한다. `ripgrep` 은 `Grep` 툴이
이미 제공한다.
