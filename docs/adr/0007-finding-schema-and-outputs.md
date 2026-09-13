# ADR-0007: Finding 스키마 & 산출물 — 구조화 출력 + SARIF

**상태**: Revised 2회 (전수 정독) · 2026-09-13

> **⚠️ 2차 개정 (문서 전수 정독) — `Finding` enum 전면 교체**
>
> 앞선 개정에서 추가한 필드는 유지되나 **enum 값이 전부 틀렸다.** CodeRabbit의 closed vocabulary는 다음이며(Change Stack findings + code-review-overview + CLI `--agent` 출력이 전부 일치) 그대로 채택한다:
>
> ```ts
> type: 'Nitpick' | 'Potential issue' | 'Refactor suggestion'        // 3개뿐
> severity: 'critical' | 'major' | 'minor' | 'trivial' | 'info' | 'none'
> category: 'functional correctness' | 'security and privacy'
>         | 'data integrity and integration' | 'performance and scalability'
>         | 'stability and availability' | 'maintainability and code quality'   // 6개
> effort: { effort: 'low' | 'high', reward: 'low' | 'high' }          // 2×2 매트릭스
> reachability?: 'external' | 'internal' | 'unreachable' | 'unknown'
> exploitability?: 'trivial' | 'moderate' | 'difficult' | 'theoretical' | 'unknown'
> ```
> - **4축은 독립이며 하나의 severity 사다리가 아니다** — nitpick이 security finding일 수 있고, critical이 이 PR에서 고치기엔 나쁜 트레이드오프일 수 있다
> - 내가 쓴 `critical/high/medium/low`(severity), 리뷰 차원 이름을 category로 쓴 것, `trivial/small/medium/large`(effort)는 전부 폐기
> - **`agentPrompt`의 CLI 표면 이름은 `codegenInstructions`** — 규칙: 에이전트 수정 로직에는 `codegenInstructions`를 쓰고 **없을 때만 `comment`로 폴백**
>
> **렌더링 포맷도 문서화되어 있다** (내가 "문서로 도달 불가"로 분류한 것이 오류):
> 각 인라인 코멘트는 **content category 배지로 시작**한다 — 🔒 Security & Privacy / 🩺 Stability & Availability / 🗄️ Data Integrity & Integration / 🎯 Functional Correctness / 🚀 Performance & Scalability / 📐 Maintainability & Code Quality
> severity 표기 — 🔴 Critical / 🟠 Major / 🟡 Minor / 🔵 Trivial / ⚪ Info
>
> **`estimate_code_review_effort`는 1~5 점수와 `estimated_review_minutes`(분)를 동시에 갖는다.** 그리고 이 값의 합이 대시보드의 "Reviewer Time Saved"가 된다
>
> **SARIF 재도입**: CodeRabbit은 AI Deep Scan 결과를 **CSV·JSON·SARIF·PDF**로 내보낸다. "CodeRabbit도 SARIF가 없다"는 내 근거가 틀렸으므로 ADR-0021 3단계에 SARIF 내보내기를 포함한다
>
> 전체 근거: [04-full-doc-read-findings.md](../research/04-full-doc-read-findings.md)


> **개정 (CodeRabbit 패리티)** — 3가지 중대 누락이 확인됐다.
>
> **① PR 설명에 요약을 직접 쓴다.** 원안은 PR 설명을 수정하지 않았다. CodeRabbit은 요약을 **PR description 하단에 append**하고, 설명에 `@coderabbitai summary` 플레이스홀더가 있으면 **그 자리에 치환**한다. 매 증분 푸시마다 재생성. 관련 키 전부 구현: `high_level_summary`(true), `high_level_summary_instructions`, `high_level_summary_placeholder`(기본 `@veriqo summary`), `high_level_summary_in_walkthrough`(false). `high_level_summary: false`여도 **플레이스홀더가 있으면 여전히 삽입**한다. PR 제목 자동생성도 추가: `auto_title_placeholder`, `auto_title_instructions`.
>
> **② Walkthrough 11개 섹션 + fortune + poem.** 원안은 3개였다. 전부 독립 토글:
> `changed_files_summary`(관련 변경을 행으로 통합 — 소스 1개 + 로컬라이제이션 27개 → 2행) / `sequence_diagrams`(Mermaid) / `estimate_code_review_effort`(**1~5 점수**) / `related_issues`(명시적 링크 없어도) / `assess_linked_issues`(`Closes #123` → 갭 분석, pre-merge check 입력으로도 사용) / `related_prs`(같은 영역 건드린 과거 PR) / `suggested_labels` + `auto_apply_labels` + `labeling_instructions[{label, instructions}]` + `mutually_exclusive_groups` / `suggested_reviewers` + `auto_assign_reviewers` + `suggested_reviewers_instructions[{reviewers[{handle, type: user|group}], instructions}]` / `review_status`(스킵·중단 이유) / `review_details`, `review_progress` / **`poem`**(변경셋으로 생성한 시) / **`in_progress_fortune`**(리뷰 진행 중 플레이스홀더 — 완료 시 실제 내용으로 교체) / `collapse_walkthrough`(기본 true, `<details>`)
>
> **③ Prompt for AI Agents 블록.** `reviews.enable_prompt_for_ai_agents` — 인라인 코멘트에 **기계 판독용 수정 지시문**을 접이식 블록으로 심는다. Autofix가 미해결 스레드에서 이 블록을 수집해 수정한다. **이 블록이 없으면 Autofix가 no-op이 된다** — Finishing Touches 전체의 전제다 (ADR-0018).
>
> **`Finding` 스키마 추가 필드**
> ```ts
> agentPrompt: string        // ③ Prompt for AI Agents 본문 (사람용 설명과 별도)
> type: string               // ADR-0020 4축 분류
> effort: 'trivial'|'small'|'medium'|'large'   // 수정 비용
> reachability?: string      // ADR-0021 1단계
> exploitability?: string    // ADR-0021 1단계
> ```
> `schemaVersion`을 올리고, `reviewKey`의 `engineVersion`에 반영해 자동 재리뷰를 유발한다.
>
> **SARIF는 여전히 제외**(개인용 개정에서 삭제, 소비처 없음). CodeRabbit도 SARIF를 제공하지 않으므로 패리티에 무관하다.
**초안에서 삭제**: SARIF 2.1.0 내보내기

> **개정 요약 (개인용)**: `Finding` 스키마, `failureScenario` 필수, 안정적 `id` 해시, `provenance` 필수는 **전부 유지한다** — 개인용에서도 중복 코멘트 방지와 "왜 이 코멘트가 나왔나" 추적은 똑같이 필요하다.
>
> SARIF는 삭제한다. 초안의 근거 세 가지(기존 보안 워크플로 편입, 게시 권한 없이 결과 전달, 엔터프라이즈 조달)가 전부 소멸했다. 소비처가 없는 포맷을 유지할 이유가 없다.
>
> 산출물 렌더러는 4종으로 축소: PR walkthrough, 인라인 코멘트, CLI, 대시보드. (+ Claude Code 세션 연계)

## Context

ADR-0003의 4개 트리거 경로와 ADR-0004의 2단계 파이프라인이 모두 같은 자료구조를 생산·소비해야 한다. 또 산출물이 5곳으로 나간다: PR 코멘트, CLI 터미널, 웹 대시보드, CI 상태 체크, Claude Code 세션. 모델이 자유 텍스트를 내보내면 이 5곳을 전부 파싱으로 연결해야 하고 조용히 깨진다.

Claude Code가 제공하는 수단: `--output-format json` + **`--json-schema`** → 응답의 `structured_output` 필드에 스키마 준수 결과. 유효하지 않은 스키마는 `Error: --json-schema is not a valid JSON Schema`로 즉시 실패한다(조용한 폴백 없음).

## Decision

**`Finding`을 단일 정본 자료구조로 두고, 모델 출력을 `--json-schema`로 강제한다. 모든 산출물은 `Finding[]`의 렌더러다.**

```ts
type Finding = {
  id: string                    // 안정적 해시: sha256(patchId + file + normalizedSnippet + category)
  file: string                  // 리포 상대 경로
  lineStart: number             // 1-indexed
  lineEnd: number
  category: 'correctness' | 'security' | 'data-integrity' | 'blast-radius'
          | 'project-rules' | 'intent-gap' | 'performance' | 'maintainability'
  severity: 'critical' | 'high' | 'medium' | 'low'
  confidence: number            // 0..1
  verdict: 'CONFIRMED' | 'PLAUSIBLE'   // REJECTED는 게시되지 않음 (로그에만)
  shortSummary: string          // ≤60자, 대시보드 컴팩트 뷰
  summary: string               // 결함을 한 문장으로
  failureScenario: string       // 필수. 구체적 입력/상태 → 잘못된 출력/크래시
  suggestedPatch?: string        // 통합 diff 형식. 적용 가능해야 함
  provenance: {
    dimension: string           // 어느 리뷰어가 찾았나
    ruleSource?: string          // 예: ".veriqo/rules.md:12" 또는 "CLAUDE.md:44" 또는 룰 id
    linterSource?: string        // 예: "eslint:no-floating-promises"
    verifiedBy?: string
  }
}
```

**설계 규칙**
- `failureScenario`는 **필수**다. 모델이 채울 수 없으면 finding이 생성되지 않는다. ADR-0004의 정밀도 장치가 스키마 레벨에서 강제된다.
- `id`가 patchId와 코드 스니펫 기반의 **안정적 해시**다 → 재리뷰 시 같은 결함이 같은 `id`를 가져 (a) 중복 코멘트 방지 (b) 사용자의 "무시" 결정 유지 (c) 해결 여부 추적이 가능하다. 라인 번호는 해시에 넣지 않는다(주변 편집으로 흔들림).
- `provenance`는 필수다. "왜 이 코멘트가 나왔나"에 항상 답할 수 있어야 한다(ADR-0006의 8종 룰 파일 흡수 때문에 특히 중요).
- `REJECTED`는 `Finding`이 되지 않는다. 별도 `RejectedCandidate` 테이블에 남겨 정밀도 계측(ADR-0009)에만 쓴다.

### 산출물 렌더러

| 출력 | 내용 |
|---|---|
| **PR walkthrough** | 상단 단일 코멘트: 변경 요약 · 리뷰 난이도 추정 · 이슈 테이블 · 시퀀스 다이어그램(Mermaid) · 신뢰도. 섹션별 `{included, collapsible, defaultOpen}` 제어 (Greptile 차용) |
| **인라인 코멘트** | 카테고리 배지 + severity + `failureScenario` + `suggestedPatch`(적용 가능한 suggestion 블록) + provenance 각주 |
| **상태 체크 3상태** | `success`(이슈 없음, 미해결 이전 코멘트 없음) / `neutral`(이슈 있음) / `failure`(미해결 시 실패로 설정된 경우) — Bugbot 시맨틱 그대로 |
| **CLI** | 기본 사람이 읽는 텍스트 / `--json`(Finding[] 그대로) / `--sarif` |
| **대시보드** | `shortSummary` 목록 → 상세 · 트랜스크립트(ADR-0004) · 비용 · 차원별 분해 |
| **Claude Code 세션** | Finding[]을 태스크로 변환 → 같은 세션에서 수정 진행 |

### SARIF 2.1.0 내보내기
`veriqo review --sarif out.sarif`로 GitHub Code Scanning에 업로드 가능. 이유: (a) 기존 보안 워크플로에 무료로 편입, (b) 코멘트 게시 권한 없이도 결과 전달, (c) 엔터프라이즈 조달에서 자주 요구되는 포맷. `category` → SARIF `rule`, `severity` → `level`, `provenance.ruleSource` → `rule.helpUri`.

### 스키마 버저닝
`Finding`에 `schemaVersion`을 붙이고 SQLite에 저장된 과거 findings를 마이그레이션한다. 스키마 변경은 `reviewKey`의 `engineVersion`에 반영돼 자동 재리뷰를 유발한다(ADR-0003).

## Consequences

- (+) 5개 산출물이 렌더러가 되므로 새 출력 추가(예: Slack 알림)가 렌더러 하나다.
- (+) 안정적 `id`로 "무시" 결정과 해결 추적이 공짜로 된다 — 이게 없으면 재리뷰마다 같은 코멘트가 다시 달린다(사용자 이탈의 주 원인).
- (+) `--json-schema`가 유효하지 않으면 즉시 실패하므로 스키마 드리프트가 조용히 지나가지 않는다.
- (+) `failureScenario` 필수화가 프롬프트 훈계 없이 구조로 정밀도를 강제한다.
- (−) 스키마가 엄격하면 모델이 "확실치 않지만 봐야 할 것" 같은 약한 신호를 표현할 수단이 없다. `verdict: PLAUSIBLE` + 낮은 `confidence`로 표현하고, 게시 여부는 게이트가 결정한다(ADR-0009).
- (−) `suggestedPatch`가 적용 불가한 diff이면 신뢰를 크게 깎는다 → 게시 전 `git apply --check`로 검증하고 실패 시 패치를 빼고 설명만 남긴다.
- (−) 스니펫 기반 해시는 코드가 리팩터링되면 바뀐다. 완벽한 추적은 불가하며, 실용적 근사로 수용한다.

## Alternatives considered

| 대안 | 기각 이유 |
|---|---|
| 자유 텍스트 리뷰 → 후처리 파싱 | 5개 산출물이 전부 파싱에 의존하고 조용히 깨진다. 구조화 출력이 API로 제공되는데 쓰지 않을 이유가 없다 |
| SARIF를 정본 자료구조로 | SARIF는 정적분석 결과 교환용이라 `failureScenario`·`verdict`·`confidence`·`provenance` 같은 AI 리뷰 고유 필드를 자연스럽게 담지 못한다. 내보내기 포맷으로만 사용 |
| 라인 번호를 `id` 해시에 포함 | 주변 편집만으로 id가 바뀌어 "무시" 결정과 중복 억제가 전부 무효화된다 |
| `failureScenario` 선택 필드 | 모델이 대부분 비운다. 추측성 코멘트가 그대로 게시된다 |

## Revisit if
- SARIF 소비처가 실제로 없다고 확인되면 우선순위 하향
- `suggestedPatch` 적용 실패율이 높으면 패치 생성을 별도 단계로 분리(수정 전용 에이전트)
