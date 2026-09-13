# ADR-0018: Finishing Touches — 7종 에이전틱 액션 + Prompt for AI Agents

**상태**: Revised (전수 정독) · 2026-09-13

> **개정 (전수 정독) — 7종의 실제 동작**
> - **docstrings**: **ast-grep으로 스캔**해 누락·불완전 함수 식별 → **기존 docstring을 분석해 포맷을 자동 감지**(JSDoc·Google·Sphinx·커스텀·**Go doc comment**, 설정 불필요) → 새 브랜치 + 후속 PR, **보통 30~60초**. **ast-grep 기반 18+ 언어**. **기존 docstring은 보존**
> - **unit tests**: 프로젝트 프레임워크·기존 패턴·**과거 리뷰의 팀 가이드라인** 이해. 별도 PR일 때 **CI 워크플로를 분석해 빌드 실패·import 오류·의존성 문제를 자동 수정**(Actions 로그를 읽고 fix를 푸시) → **"보기에만 맞는 테스트가 아니라 동작하는 테스트"**
> - **simplify**: 샌드박스 클론 → base와 diff → 타깃 편집 → **기존 테스트 스위트 실행으로 회귀 확인**. **최대 20분.** **public API·export 심볼명·테스트 assertion은 변경하지 않는다.** **fork PR에 직접 커밋 불가**
> - **fix-ci**: **PR head 커밋의 실패 체크** 수집 + **실행된 잡의 CI 설정**까지 컨텍스트로("체크 이름만으로 추측하지 않는다"). **인프라·설정 파일(CI/빌드 설정·락파일·의존성 매니페스트)은 변경에서 제외하고 별도 표면화**. **`.github/workflows/`는 커밋 불가.** 재시도: CodeRabbit이 만든 스택 PR에서 재시도하면 **끝없는 스택을 만들지 않고 그 PR에 직접 커밋**
> - **resolve merge conflict**: 리뷰 중 **샌드박스에서 머지를 시뮬레이션**(작업 트리 미변경). **"무엇이 변했는지가 아니라 왜 변했는지"** 판정, 룰이 아니라 first principles. **충돌 hunk를 넘어선 재구조화 가능.** 검증 3 — 충돌 마커 없음 + **머지 인덱스 완전 정리** + **리포의 build·lint 실행**. **부모 둘인 정식 머지 커밋.** **거부 조건**: 보안 critical(인증·암호화·시크릿·접근통제) 또는 양립 불가 비즈니스 로직 → **거부 시 전체 중단, 어떤 파일에도 커밋하지 않는다.** 실행 중 새 커밋이 오면 중단
> - **custom recipes**: `name` 1~100자, `instructions` 1~10,000자. 기본 스택 PR
> - `simplify.enabled`만 **기본 false**, 나머지 6종은 true (ADR-0006 기본값 정정)

**근거**: [패리티 대조표 §7, §1-3](../research/02-coderabbit-parity-matrix.md)

## Context

CodeRabbit은 리뷰에서 끝나지 않는다. 리뷰 후 7종의 에이전틱 액션을 제공하고, 이것이 제품 가치의 절반이다. Veriqo 설계에는 `suggestedPatch`(적용 가능한 suggestion 블록) 하나만 있었다.

그리고 조사에서 **Autofix가 동작하는 메커니즘**이 확인됐다: 리뷰 인라인 코멘트에 `enable_prompt_for_ai_agents` 설정으로 **기계 판독용 수정 지시문 블록("Prompt for AI Agents")을 심어두고**, Autofix가 미해결 스레드에서 그 블록을 수집해 수정을 수행한다. 이 블록이 없으면 Autofix가 no-op이 된다 — 즉 **Prompt for AI Agents가 Finishing Touches 전체의 전제**다.

또한 문서에 명시된 사실: 커스텀 레시피는 *"runs your instructions using the **Claude Agent SDK**"*. CodeRabbit 자신이 Claude Agent SDK로 에이전틱 수정을 실행한다. Veriqo와 동일 기술 스택이다.

## Decision

### Part 1 — Prompt for AI Agents (전제)

`reviews.enable_prompt_for_ai_agents` 설정을 구현한다. 모든 인라인 리뷰 코멘트에 접이식 블록을 붙인다:

```markdown
<details>
<summary>🤖 Prompt for AI Agents</summary>

In `src/auth/session.ts` around lines 42-58, the session token is compared with
`===` which is not constant-time. Replace with `crypto.timingSafeEqual` on Buffers
of equal length, and handle the length-mismatch case before comparing.

</details>
<!-- veriqo:fix-prompt:v1 finding=<finding.id> -->
```

- 블록 본문은 `Finding`의 `failureScenario` + `suggestedPatch` 의도를 **에이전트 대상 지시문**으로 재작성한 것이다. 사람용 설명과 별도 필드로 스키마에 추가한다 (ADR-0007의 `Finding`에 `agentPrompt: string` 추가).
- HTML 주석 마커에 `finding.id`를 심어 Autofix가 파싱한다.

### Part 2 — 7종 액션

| 액션 | 명령 | 출력 | 설정 키 (기본) |
|---|---|---|---|
| **Autofix** | `autofix` / `autofix stacked pr` | 현재 브랜치 커밋 또는 스택 PR | `finishing_touches.autofix.enabled` (true) |
| **Fix CI failures** | `fix-ci` / `fix-ci commit` | 스택 PR(기본) 또는 커밋 | `fix_ci.enabled` |
| **Generate docstrings** | `generate docstrings` | **별도 PR** | `docstrings.enabled` + `code_generation.docstrings.{language, path_instructions[]}` |
| **Resolve merge conflicts** | `resolve merge conflict` | 브랜치에 **머지 커밋** | `resolve_merge_conflict.enabled` (true) |
| **Generate unit tests** | `generate unit tests` | PR 또는 커밋. **프로젝트 기존 프레임워크 사용** | `unit_tests.enabled` + `code_generation.unit_tests.path_instructions[]` |
| **Simplify code** | `simplify` | 새 PR 또는 커밋 | `simplify.enabled` |
| **Custom recipes** | `run <name>` | 기본 스택 PR, 레시피가 명시하면 직접 커밋 | `finishing_touches.custom[{enabled, name(≤100자, 대소문자 무시, 유일), instructions(≤10,000자)}]` |

### Part 3 — Autofix 실행 파이프라인 (CodeRabbit 동작 복제)

```
1. 스코프 판정
     리뷰 스레드 답글  → 그 스레드의 미해결 finding 하나만
     PR 대화 코멘트    → 모든 미해결 Veriqo 스레드
2. 머지 충돌 선검사
     충돌 있으면 → 변경 없이 중단 + `resolve merge conflict` 안내
3. Prompt for AI Agents 블록 수집
     유효 지시문이 없으면 → 스킵 + "수정 없음" 보고 (no-op)
4. 수정 적용 (Claude Code 세션)
5. 리포 셋업 + 빌드 검증
     **검증 실패해도 변경은 전달한다** — 계속 반복할 수 있게
6. 전달
     직접 커밋: 현재 브랜치 (최대 3회, 루프 방지)
     스택 PR:   작업 브랜치에서 새 브랜치 → 별도 PR
```

### Part 4 — Walkthrough의 ✨ Finishing Touches 섹션

Walkthrough에 현재 리뷰에서 사용 가능한 액션 목록을 렌더한다. GitHub 체크박스 트리거를 구현한다:
- Autofix: `Push a commit to this branch` / `Create a new PR with the fixes` (상호배타)
- Fix CI: `Commit on current branch` / `Create stacked PR` (실패 체크 감지 시에만 노출)
- 커스텀 레시피: 레시피별 체크박스
- 체크박스 이벤트는 `pull_request_review_comment`/`issue_comment` edited 웹훅 또는 폴링으로 감지

Autofix가 비활성이면: 체크박스 숨김 + `help` 출력에서 명령 제거 + 요청 시 설정을 가리키며 거부. (CodeRabbit 동작 그대로)

### Part 5 — 실행 환경 — 로컬의 구조적 우위

CodeRabbit은 클라우드 샌드박스에 리포를 클론하고 툴체인을 설치해야 한다(`code/environments`: 툴체인 설치, 셋업 방식, 환경변수, 리포 배정, 환경 상태, 아카이브, 한도). Veriqo는 **이미 그 환경에서 돈다.**

- 빌드 검증이 실제 프로젝트 툴체인으로 실행된다 — 샌드박스 근사가 아니다
- 환경 프로비저닝·환경변수 관리·리포 배정·아카이브·한도 개념이 전부 불필요
- `agent minutes` / `free turns` / `월 지출 상한` 과금 개념도 불필요

단, ADR-0010과 충돌한다: Finishing Touches는 **쓰기 작업**이다. 해결:
- 리뷰 세션은 읽기 전용 하드 락 유지 (`Write`/`Edit` deny)
- Finishing Touches는 **별도 세션**으로 실행하며 `Write`/`Edit`/`Bash`를 허용한다
- 단 **명시적 사용자 트리거만** 세션을 만든다. 자동 리뷰가 수정을 유발하지 않는다
- 신뢰하지 않는 리포에서는 Finishing Touches를 거부한다 (`veriqo trust` 필요)
- 쓰기 세션도 `PreToolUse` 훅으로 전 툴 호출을 게이팅한다

## Consequences

- (+) `agentPrompt` 필드 추가로 Autofix가 신뢰성 있게 동작한다. CodeRabbit이 이 블록을 만든 이유가 여기 있다 — 사람용 설명을 에이전트가 재해석하면 실패율이 높다.
- (+) 로컬 빌드 검증이 CodeRabbit보다 정확하다. 샌드박스 의존성 불일치가 없다.
- (+) 리뷰→수정이 같은 머신에서 이어지므로 스택 PR 생성이 로컬 git 조작이다.
- (−) 읽기 전용 원칙(ADR-0010)에 예외가 생긴다. 세션 분리 + 명시적 트리거 + 신뢰 목록 + 훅 게이팅 4중으로 막되, 원칙이 약해진 것은 사실이다.
- (−) 7종 × 2가지 출력 경로(커밋/스택PR) × 체크박스 트리거면 표면이 넓다. 공통 파이프라인(스코프 판정 → 충돌 검사 → 지시문 수집 → 수정 → 검증 → 전달)을 하나로 두고 액션별로 3~4단계만 다르게 한다.
- (−) `resolve merge conflict`는 "양쪽 변경의 의도를 분석해 머지 커밋"이라 잘못하면 코드를 망친다. 기본 활성이지만 항상 커밋 전 diff를 보여주고 되돌리는 법을 안내한다.

## Alternatives considered

| 대안 | 기각 이유 |
|---|---|
| `suggestedPatch`만 (현재 설계) | CodeRabbit 가치의 절반이 Finishing Touches다. 패리티 불가 |
| Prompt for AI Agents 없이 Autofix | 사람용 코멘트를 에이전트가 재해석해야 해 실패율이 높다. CodeRabbit이 별도 블록을 심는 이유 |
| 리뷰 세션에서 바로 수정 | 읽기 전용 락이 무의미해진다. 자동 리뷰가 코드를 고치는 최악의 실패 모드 |
| 빌드 검증 실패 시 변경 폐기 | CodeRabbit은 전달한다. 반복 작업 중에는 검증 실패 상태의 변경도 유용하다 |
