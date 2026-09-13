# CodeRabbit 100% 패리티 대조표

조사: docs.coderabbit.ai **전체 261 페이지** 원문 (llms.txt 기준, 2026-09-13 스냅샷)
방법: 전 페이지 다운로드 → 핵심 문서 원문 정독 + 설정 스키마/명령어/툴/기능 제목 전수 추출
목표: Veriqo가 CodeRabbit과 동일하게 동작하도록 설계 갱신

> **⚠️ 이 문서는 1차 조사(핵심 문서 정독 + 제목·설정키 추출) 결과다.** 이후 261페이지 전수 정독으로 **설계 오류 21건**이 발견됐다. 이 표와 충돌하는 내용이 있으면 다음이 우선한다:
> - [research/03](03-coderabbit-config-defaults.md) — 설정 기본값·enum·길이 제약
> - [research/04](04-full-doc-read-findings.md) — 전수 정독 발견 사항 (18,200 단어)
> - [research/05](05-doc-coverage-report.md) — 커버리지 보고 + 오류 21건 목록
> - [reference/coderabbit-schema.v2.json](../../packages/config/schema/coderabbit-schema.v2.json) — **설정의 기계 판독 정본**
>
> 본 표에서 이미 정정된 항목은 ⚠️로 표시했다.

## 범례

| 기호 | 의미 |
|---|---|
| ✅ | **패리티 가능** — 동일 동작 구현 가능 |
| 🔷 | **로컬 등가** — 동작은 동일, 구현 경로가 다름 (클라우드→로컬) |
| ⚠️ | **부분 패리티** — 제약을 명시해야 함 |
| ❌ | **대상 없음** — 멀티테넌트 SaaS 운영 기능. 1인 로컬 사용에 대응 개념이 존재하지 않음 |

---

## 1. 리뷰 산출물

### 1-1. PR Summary (요약을 **PR 설명에 직접 쓴다**)

| 항목 | CodeRabbit 동작 | Veriqo | 판정 |
|---|---|---|---|
| 기본 위치 | **PR 설명(description) 하단에 append** | 현재 설계에 없음 — walkthrough만 있었다 | ✅ 추가 필요 |
| 위치 고정 | 설명에 `@coderabbitai summary` 플레이스홀더 → 그 자리에 치환 | 없음 | ✅ |
| 플레이스홀더 커스텀 | `high_level_summary_placeholder` (기본 `@coderabbitai summary`) | 없음 | ✅ |
| 증분 재생성 | 매 증분 푸시마다 재생성 | 없음 | ✅ |
| 내용 지시문 | `high_level_summary_instructions` 자유 텍스트 | 없음 | ✅ |
| walkthrough로 이동 | `high_level_summary_in_walkthrough: true` | 없음 | ✅ |
| 끄기 | `high_level_summary: false` (단 플레이스홀더가 있으면 여전히 삽입) | 없음 | ✅ |
| PR 제목 자동생성 | `auto_title_placeholder`(기본 `@coderabbitai`), `auto_title_instructions` | 없음 | ✅ |

> **설계 누락**: Veriqo는 PR 설명을 수정하지 않는 설계였다. CodeRabbit은 설명을 쓴다. 패리티에 필수.

### 1-2. PR Walkthrough (11개 독립 섹션)

| 섹션 | 설정 키 | 기본값 | Veriqo | 판정 |
|---|---|---|---|---|
| 변경 파일 요약 (관련 변경 행 통합 — 소스 1 + 로컬라이제이션 27 → 2행) | `changed_files_summary` | true | 부분 | ✅ |
| 시퀀스 다이어그램 (Mermaid) | `sequence_diagrams` | true | 있음 | ✅ |
| **리뷰 난이도 추정 1~5** | `estimate_code_review_effort` | true | 있음 | ✅ |
| 관련 이슈 (명시적 링크 없어도) | `related_issues` | true | 없음 | ✅ |
| **링크된 이슈 평가** (`Closes #123` → 갭 분석) | `assess_linked_issues` | true | intent-gap 차원으로 부분 | ✅ |
| 관련 PR (같은 영역 건드린 과거 PR) | `related_prs` | true | 없음 | ✅ |
| 제안 라벨 | `suggested_labels` | true | 없음 | ✅ |
| 라벨 자동 적용 | `auto_apply_labels` | false | 없음 | ✅ |
| 라벨 지시문 + 상호배타 그룹 | `labeling_instructions[]`, `mutually_exclusive_groups` | — | 없음 | ✅ |
| 제안 리뷰어 (git 히스토리 + 코드 오너십 + 최근 해당 파일 기여자) | `suggested_reviewers` | true | 없음 | ⚠️ 1인이면 무의미하나 구현 가능 |
| 리뷰어 자동 배정 | `auto_assign_reviewers` | false | 없음 | ⚠️ |
| 리뷰어 규칙 (자연어 조건 → user/group 팬아웃) | `suggested_reviewers_instructions[]` | — | 없음 | ⚠️ |
| 리뷰 상태 메시지 (스킵/중단 이유) | `review_status` | true | 없음 | ✅ |
| **Poem** (변경셋으로 생성한 시) | `poem` | **false** ⚠️ | 없음 | ✅ |
| **Fortune** (리뷰 진행 중 플레이스홀더) | `in_progress_fortune` | true | 없음 | ✅ |
| Walkthrough 접기 | `collapse_walkthrough` | true | 부분 | ✅ |
| 리뷰 상세/진행률 | `review_details`, `review_progress` | — | 없음 | ✅ |
| 리뷰 시트 요청 | — | — | ❌ | ❌ |

### 1-3. 인라인 코멘트

| 항목 | CodeRabbit | Veriqo | 판정 |
|---|---|---|---|
| 카테고리 배지 + severity | 있음 | 있음 | ✅ |
| 적용 가능한 suggestion | 있음 | 있음 (`git apply --check` 게이트) | ✅ |
| **Prompt for AI Agents 블록** | `enable_prompt_for_ai_agents` — 코멘트에 **기계 판독용 수정 지시문**을 심는다. Autofix가 이걸 읽어서 수정한다 | 없음 | ✅ **핵심 누락** |
| 스레드 resolve | 있음 | 있음 | ✅ |

### 1-4. 상태 체크

| 항목 | 설정 키 | Veriqo | 판정 |
|---|---|---|---|
| 커밋 상태 게시 | `commit_status` | 3상태 있음 | ✅ |
| 실패 상태로 표시 | `fail_commit_status` | 부분 | ✅ |

---

## 2. 채팅 명령어 (23개) — 현재 설계에 **전무**

| 명령 | 위치 | 동작 |
|---|---|---|
| `@veriqo review` | PR 코멘트 | 증분 리뷰 |
| `@veriqo full review` | PR 코멘트 | 전체 재리뷰 |
| `@veriqo pause` / `resume` | PR 코멘트 | 자동 리뷰 일시정지/재개 |
| `@veriqo ignore` | **PR 설명** | 이 PR 자동 리뷰 영구 비활성 |
| `@veriqo summary` | **PR 설명** | 요약 플레이스홀더 |
| `@veriqo generate docstrings` | PR 코멘트 | docstring 생성 |
| `@veriqo generate unit tests` | PR 코멘트 | 단위 테스트 생성 |
| `@veriqo autofix` / `autofix stacked pr` | PR/스레드 | 미해결 finding 수정 (스레드 내 답글이면 그 스레드만) |
| `@veriqo local commit` | Veriqo 작성 코멘트 | 준비된 변경을 현재 브랜치에 커밋 |
| `@veriqo fix-ci` / `fix-ci commit` | PR 코멘트 | CI 실패 수정 |
| `@veriqo generate sequence diagram` | PR 코멘트 | 시퀀스 다이어그램 |
| `@veriqo approve` | PR 코멘트(최상위) | 스레드 전부 resolve + 승인 |
| `@veriqo resolve` | PR 코멘트(최상위) | 모든 코멘트 resolve |
| `@veriqo rate limit` | PR 코멘트 | 남은 리뷰 한도 (리뷰 소모 없음). 별칭 `rate-limit`/`limits`/`quota` |
| `@veriqo configuration` | PR 코멘트 | 해석된 설정 + **출처 주석**(어느 계층에서 왔는지) |
| `@veriqo generate configuration` | PR 코멘트 | 설정을 파일로 내보내는 PR 생성 |
| `@veriqo emit path instructions` | PR 코멘트 | 최근 7일 path instruction 제안을 병합한 PR 생성 (경로 기준 dedupe, 기존 것 덮어쓰지 않음) |
| `@veriqo generate project vocabulary` | PR 코멘트 | 프로젝트 고유 용어 최대 50개 추출 |
| `@veriqo help` | PR 코멘트 | 명령 레퍼런스 |
| `@veriqo configuration override` + YAML 펜스 | **PR 설명** | 이 PR만 설정 오버라이드. **허용 키는 `reviews.review_details`, `knowledge_base.code_guidelines.filePatterns` 둘뿐**. 다른 키가 있으면 전체 거부 |
| `@veriqo run <recipe>` | PR 코멘트 | 커스텀 finishing touch 레시피 |
| `@veriqo run pre-merge checks` | PR 코멘트 | 프리머지 체크 재실행 |
| `@veriqo evaluate custom pre-merge check --name X --instructions Y [--mode error\|warning]` | PR 코멘트 | 저장 전 커스텀 체크 테스트 |
| `@veriqo ignore pre-merge checks` | PR 코멘트 | 실패 체크 무시하고 언블록 |
| `@veriqo add a learning using <file>` | PR 코멘트 | 파일 내용을 learnings로 임포트 |
| `@veriqo import file X.csv as Learnings data` | PR 코멘트 | CSV learnings 임포트 |
| 자연어 | PR 코멘트 | `auto_reply`, 학습 생성/삭제 요청 |

부가: `chat.art`(ASCII 아트), `chat.allow_non_org_members`, `chat.auto_reply`, `chat.integrations.jira/linear`

**판정: ✅ 전부 패리티 가능.** 로컬 데몬이 PR 코멘트를 폴링/웹훅으로 받아 처리하면 된다. 신규 ADR 필요.

---

## 3. 설정 스키마 — `.coderabbit.yaml` 250+ 키

CodeRabbit 설정은 5개 섹션이다. **Veriqo는 이 스키마를 그대로 채택해야 한다** (현재 `.veriqo/config.json`은 Greptile식이라 비호환).

| 섹션 | 키 수 | 주요 내용 |
|---|---|---|
| **General** | 4 | `language`(ISO 코드 — **`ko`/`ko-KR` 지원**), `tone_instructions`(250자), `early_access`, `enable_free_tier` |
| **Reviews** | ~170 | `profile`, 산출물 토글 전부, `path_filters`, `path_instructions`, `auto_review.*`, `finishing_touches.*`, `pre_merge_checks.*`, `post_merge_actions[]`, `tools.*`(60+ 린터), `slop_detection.*`, `abort_on_close`, `disable_cache` |
| **Chat** | 8 | `art`, `allow_non_org_members`, `auto_reply`, `integrations.jira/linear` |
| **Knowledge base** | ~25 | `opt_out`, `web_search`, `code_guidelines.*`, `learnings.*`, `issues.scope`, `jira/linear`, `pull_requests.scope`, `mcp.*`, `automatic_linking_mode`, `linked_repositories[]` |
| **Code generation** | 8 | `docstrings.language`, `docstrings.path_instructions[]`, `unit_tests.path_instructions[]` |
| **Issue enrichment** | 10 | `auto_enrich`, `planning.*`, `auto_planning.labels`, `labeling.*` |

### 설정 계층 (Configuration Inheritance)
CodeRabbit: 리포 YAML > 중앙 YAML > UI 설정 > 기본값. `inheritance` 켜면 **계층 간 머지**(최고 우선순위만 쓰는 게 아니라). 타입별 머지 규칙 있음. `@coderabbitai configuration`이 각 값의 출처를 주석으로 표시.

Veriqo: 🔷 로컬 등가 — 리포 `.coderabbit.yaml` > `~/.config/veriqo/config.yaml` > 기본값. 출처 추적은 동일 구현.

### `path_filters` 기본 무시 목록
CodeRabbit은 **약 100개 패턴**을 기본 제외: 빌드 디렉터리(dist, node_modules, .svelte-kit, .webpack, .yarn, .docusaurus, .temp, .cache, .next, .nuxt), 락파일(package-lock.json, yarn.lock, pnpm-lock.yaml, bun.lockb, *.lock), 생성 코드(generated/@generated/__generated__/__generated/_generated/gen/@gen/__gen__/__gen/_gen/**, *.generated.*), 바이너리(app/bin/class/dll/dylib/exe/o/so/wasm), 압축(bz2/gz/xz/zip/7z/rar/zst/tar/jar/war/nar), 미디어(mp3/wav/wma/mp4/avi/mkv/wmv/m4a/m4v/3gp/3g2/rm/mov/flv/swf/flac/ogg), 이미지·폰트(ico/svg/jpeg/jpg/png/gif/bmp/tiff/webm/ttf/otf/woff/woff2/eot), 문서·데이터(pdf/doc/docx/xls/xlsx/ppt/pptx/csv/tsv/dat/db/parquet), tags 파일.

**판정: ✅ 그대로 복제.** `!` 접두어 = 제외, 없으면 명시적 포함(기본 제외 무력화). minimatch 문법.

### `path_instructions`
`[{path: glob, instructions: text}]`. minimatch. Veriqo에 이미 유사 개념 있으나 **키 이름·구조를 CodeRabbit과 동일하게** 해야 한다.

### AST 기반 path instructions (`tools.ast-grep`)
`rule_dirs[]`, `util_dirs[]`, `essential_rules`(bool), `packages[]`. atomic/relational/composite 룰, 로컬/글로벌 유틸 룰, CodeRabbit 패키지 + 커스텀 패키지.
**판정: ✅** — ast-grep은 단일 바이너리로 로컬 실행 가능.

---

## 4. Knowledge Base

### 4-1. Code Guidelines — 자동 감지 파일 **11종** (대소문자 구분)

| 패턴 | 도구 |
|---|---|
| `**/AGENTS.md` | AI 에이전트 |
| `**/AGENT.md` | AI 에이전트 |
| `**/CLAUDE.md` | Claude Code |
| `**/GEMINI.md` | Gemini CLI |
| `**/.cursorrules` | Cursor |
| `**/.cursor/rules/*` | Cursor (룰 디렉터리) |
| `.github/copilot-instructions.md` | GitHub Copilot |
| `.github/instructions/*.instructions.md` | Copilot (스코프 지시문) |
| `**/.windsurfrules` | Windsurf |
| `**/.clinerules/*` | Cline |
| `**/.rules/*` | 일반 팀 룰 |

**스코핑 규칙**: 가이드라인 파일은 **자신이 있는 디렉터리와 그 하위에만** 적용된다. 루트 `CLAUDE.md`는 전체, `src/frontend/CLAUDE.md`는 `src/frontend/**`만. 명시 매핑은 `filePatterns` 객체형 `{files, applyTo}`.

**주의사항(문서 명시)**: 가이드라인 파일명을 `path_instructions`에 넣는 것은 흔한 실수 — 그건 그 파일을 *리뷰 대상 코드로* 취급하라는 뜻이다.

기타: `code_guidelines.enabled`, 커스텀 패턴은 기본값에 **추가**(교체 아님), UI에서 적용된 가이드라인 조회/휴지통 처리, 크로스 리포 소스(`repo:path` / `owner/repo:path`).

**판정: ✅ 11종 전부 + 디렉터리 스코핑 + `applyTo` 객체형.** 현재 Veriqo는 8종에 스코핑 규칙이 부정확했다.

### 4-2. Learnings — 현재 설계보다 훨씬 풍부

| 기능 | CodeRabbit | Veriqo | 판정 |
|---|---|---|---|
| 채팅에서 학습 생성 | PR/이슈 코멘트 자연어 → 학습 레코드. 응답에 **"Learnings Added" 접이식 섹션** 명시 | 피드백 신호 수집만 | ✅ |
| 메타데이터 | PR 번호, 파일명, 사용자 | 부분 | ✅ |
| 스코프 | `auto`(공개=로컬, 비공개=전역) / `global` / `local` | 없음 | 🔷 1인이면 로컬만 유효, 키는 수용 |
| 승인 지연 | `approval_delay` 0~30일. 0=즉시(기본), 1~30=대기 후 자동승인 | 무기한 수동 승인 | ✅ 키/의미 일치시킬 것 |
| **자격증명 마스킹** | 저장·임포트·승인·편집 시 타입 마커로 치환 (`***REDACTED_GITHUB_TOKEN***`, `***REDACTED_STRIPE_KEY***`, `***REDACTED_URI_PASSWORD***`). URI는 비밀번호만 제거. 쓰기 시점만, 백필 없음 | 없음 | ✅ |
| **벡터 유사도 검색** | 대시보드 검색이 벡터 기반 — `error reporting` 검색이 exception/try-catch/error code를 찾음 | 없음 | ✅ |
| KPI 카드 | Total / Active(30일 내 사용) / Never Used(사용 0회) / Created This Week | 없음 | ✅ |
| 테이블 컬럼 | Learning, Usage(적용 횟수), Last Used, Created At, Updated At | 없음 | ✅ |
| 상세 필드 | Description, Usage, Created by, Repository, Created/Updated/Last used | 없음 | ✅ |
| 필터 | 리포 / 파일 경로 / 사용자 | 없음 | ✅ |
| 편집·삭제 | 웹 UI / 코멘트 자연어 / API | 부분 | ✅ |
| 파일에서 임포트 | `add a learning using docs/x.md` | 없음 | ✅ |
| CSV 내보내기/가져오기 | CSV + 메타데이터. 임포트는 CSV를 브랜치에 올려 PR 코멘트로 요청 | 없음 | ✅ |
| 소스 PR 스코핑 | 열린 PR에서 만든 학습은 **머지되기 전까지 그 PR에만** 적용. 최근 20개 조회 | 없음 | ✅ |
| 파일명 패턴 정규화 | `./`, `/` 접두어, Windows 구분자, 닷파일 모두 일치 | 없음 | ✅ |
| 우선순위 | **path instructions가 learnings보다 우선** | 없음 | ✅ |
| `opt_out` | 전체 KB 비활성 + 저장 데이터 즉시·불가역 삭제 | 없음 | ✅ |

### 4-3. 기타 KB 소스

| 소스 | 기본 | Veriqo | 판정 |
|---|---|---|---|
| Web search | 켜짐 | 없음 (ADR-0010에서 WebFetch/WebSearch를 deny) | ⚠️ 리뷰어에 웹 접근 허용은 공급망 리스크와 상충 — 옵트인으로 |
| 과거 PR 컨텍스트 | `pull_requests.scope: auto` | 기존 코멘트만 | ✅ |
| GitHub/GitLab 이슈 | `issues.scope: auto` (비공개만) | 없음 | ✅ |
| Jira / Linear | `usage: auto` + `project_keys`/`team_keys`/`excluded_project_keys` | 없음 | 🔷 MCP로 |
| MCP 서버 | `mcp.usage`, `disabled_servers` | ADR-0010에서 `mcp__*` deny | ⚠️ 화이트리스트 방식으로 재설계 |
| Multi-repo 분석 | `automatic_linking_mode`(auto/enabled/**disabled=기본**), ~~`automatic_repository_linking`~~(**deprecated, 무효과**), `linked_repositories[{repository, instructions≤2000자}]` | `relatedRepoPaths` | 🔷 로컬 경로로 |

---

## 5. Pre-Merge Checks — 현재 설계에 **전무**

### 내장 체크 4종
| 체크 | 설정 | 동작 |
|---|---|---|
| Docstring Coverage | `docstrings.{mode, threshold}` (기본 80%) | 변경 diff가 건드린 함수의 docstring 커버리지 측정. **pass / fail / indeterminate(비차단)** 3결과. indeterminate는 분석 가능 파일이 부족할 때. 스킵된 파일 목록을 설명에 표시 |
| PR Title | `title.{mode, requirements}` | 제목이 변경을 정확히 반영 + 지정 요구사항 준수 |
| PR Description | `description.mode` | Git 플랫폼 템플릿 준수 |
| Issue Assessment | `issue_assessment.mode` | 링크 이슈를 다루면서 범위 외 변경이 없는지 |

### 커스텀 체크
`custom_checks[{name(≤50자, org 내 유일), instructions(≤1000자 자연어), mode}]`

에이전트가 접근 가능: 변경 파일·코드 스니펫·관련 git 히스토리 / PR 제목·설명·링크 이슈·리뷰 논의 / **ast-grep + ripgrep** / 샌드박스 셸 / 웹 조회 / MCP 툴
에이전트가 **불가능**: 테스트 스위트 실행(의존성 미설치), `node_modules`·`dist`·빌드 산출물 접근, 임의 리포 코드 실행, 특정 라인에 인라인 코멘트(요약 테이블만), PR 승인 상태·리뷰어 배정 조회, 리뷰 자체 수정

### 시행 모드 3단계
`off` / `warning`(기본, 비차단) / `error`(Request Changes Workflow와 결합 시 머지 차단)

### 결과 표시
Walkthrough에 2개 테이블(실패 체크 / 통과 체크 접이식). 각 체크: Objective / Status(❌ Error, ⚠️ Warning, ✅ Passed, ❓ Inconclusive) / Explanation / Resolution. 전체 내용은 per-check `Full details` 접이식.

### 언블록
Walkthrough의 **Ignore failed checks 체크박스** → 해당 행에 `[IGNORED]` 태그. 해당 PR만 적용. `override_requested_reviewers_only: true`면 요청된 리뷰어만(작성자 제외) 가능하고 누가 오버라이드했는지 기록.

**판정: ✅ 전부 패리티 가능.** 신규 ADR 필요.

---

## 6. Request Changes Workflow — 현재 설계에 **전무**

`reviews.request_changes_workflow` (기본 false)

1. 리뷰가 실행 가능한 인라인 코멘트를 남기면 → **request-changes 리뷰 제출**
2. 작성자가 수정 → 다음 리뷰에서 해결된 스레드 자동 resolve
3. 승인 요건: 최신 커밋이 리뷰 완료 + 모든 필수 스레드 resolve + 프리머지 체크 실패 없음
4. 승인 직전 **PR HEAD가 변하지 않았는지 재확인**

승인 보류 조건: 최신 리뷰 없음/진행중/실패/레이트리밋 / HEAD가 리뷰한 커밋에 없음 / 스레드 미해결 / 체크 실패 / 검증 중 HEAD 변경

경로 필터로 모든 파일이 제외돼도 리뷰 내용은 스킵하되 나머지 승인 요건은 평가하고 승인 가능.
`@veriqo resolve` / `approve`는 명시적 오버라이드 — 최신 커밋 리뷰 완료·체크 통과 요건을 우회하나 HEAD 불변은 여전히 확인.

**판정: ✅ 패리티 가능.**

---

## 7. Finishing Touches (7종) — 현재 설계에 **전무**

| 액션 | 명령 | 출력 | 설정 키 |
|---|---|---|---|
| **Autofix** | `autofix` / `autofix stacked pr` | 현재 브랜치 커밋 또는 스택 PR | `finishing_touches.autofix.enabled` (기본 true) |
| **Fix CI failures** | `fix-ci` / `fix-ci commit` | 스택 PR(기본) 또는 직접 커밋 | `fix_ci.enabled` |
| **Generate docstrings** | `generate docstrings` | 별도 PR. 18+ 언어 | `docstrings.enabled` + `code_generation.docstrings.{language, path_instructions}` |
| **Resolve merge conflicts** | `resolve merge conflict` | 브랜치에 머지 커밋 | `resolve_merge_conflict.enabled` |
| **Generate unit tests** | `generate unit tests` | PR 또는 브랜치 커밋. 프로젝트 기존 프레임워크 사용 | `unit_tests.enabled` + `code_generation.unit_tests.path_instructions` |
| **Simplify code** | `simplify` | 새 PR 또는 커밋 | `simplify.enabled` |
| **Custom recipes** | `run <name>` | 기본 스택 PR | `finishing_touches.custom[{enabled, name(≤100자), instructions(≤10,000자)}]` |

**Autofix 동작 상세**
- 스코프: 인라인 답글 → 그 스레드만 / PR 대화 코멘트 → 모든 미해결 Veriqo 스레드
- **미해결 스레드의 "Prompt for AI Agents" 블록에서 수정 지시문을 수집** ← 이게 메커니즘
- 수정 적용 후 **리포 셋업 + 빌드 검증 단계** 실행. 검증 실패해도 변경은 전달
- 머지 충돌 있으면 변경 없이 중단 → `resolve merge conflict` 안내
- 스택 PR: 작업 브랜치에서 새 브랜치를 따서 별도 PR
- 직접 커밋 시 루프 방지

> **문서에서 확인된 사실**: 커스텀 레시피는 "runs your instructions using the **Claude Agent SDK**". CodeRabbit 자신이 Claude Agent SDK로 에이전틱 수정을 돌린다. Veriqo의 접근이 동일 기술 스택이라는 직접 확증.

**판정: ✅ 전부 패리티 가능.** 오히려 로컬이 유리 — 샌드박스 프로비저닝 없이 실제 프로젝트 툴체인으로 빌드 검증 가능. 신규 ADR 필요.

---

## 8. 정적분석 툴 (60+) — ADR-0005와 정면 충돌

CodeRabbit은 **60+ 도구를 자기 인프라에 번들**하고 전부 기본 활성이다. 카테고리:

- **다목적**: ast-grep, OpenGrep, Semgrep
- **보안**: Betterleaks, SkillSpector, TruffleHog, Presidio(PII), OSV-Scanner, Brakeman
- **언어(39종)**: ESLint, Biome, Oxlint, React Doctor, Ruff, Pylint, Flake8, golangci-lint, Clippy, RuboCop, SwiftLint, PHPStan, PHPMD, PHPCS, PMD, detekt, Clang-Tidy, Cppcheck, Verilator, Infer, Luacheck, ShellCheck, Blinter, Fortitude, Regal, PSScriptAnalyzer, smarty-lint, SQLFluff, Squawk, Prisma Lint, Stylelint, HTMLHint, ember-template-lint, YAMLlint, Dotenv Linter, Buf, oasdiff, checkmake, Shopify Theme Check
- **IaC**: Checkov, Trivy, TFLint, Hadolint
- **CI/CD**: actionlint, zizmor, CircleCI, GitHub Checks, CI/CD Pipeline Analysis
- **문서·산문**: markdownlint, LanguageTool(30+ 언어), Vale

세부 설정을 가진 것들: `languagetool`(enabled_rules/disabled_rules/enabled_categories/disabled_categories/enabled_only/level), `phpstan.level`, `fbinfer.enable_java`, `config_file`을 받는 것들(swiftlint, golangci-lint, detekt, eslint, pmd, semgrep, sqlfluff), `ast-grep`(rule_dirs/util_dirs/essential_rules/packages)

**충돌**: ADR-0005는 "프로젝트에 이미 설치된 툴체인만 호출, Veriqo는 린터를 설치하지 않는다"였다. 이러면 CodeRabbit이 잡는 것을 못 잡는다.

**⚠️ 부분 패리티 + 해결책**: 2계층 구조로 바꾼다.
1. **프로젝트 툴체인 우선** — 설치돼 있으면 프로젝트의 정확한 버전·설정·suppression으로 실행 (CodeRabbit이 구조적으로 못 하는 이점)
2. **툴 프로비저닝 계층** — 없으면 버전 고정 매니페스트로 온디맨드 설치(대부분 단일 바이너리 또는 `npx`/`uvx`/`go run`로 실행 가능). 캐시는 `~/.local/share/veriqo/tools/`

이렇게 하면 커버리지는 패리티, 정확도는 오히려 우위.

### CI/CD Pipeline Analysis
CI 실패 로그를 읽어 관련 라인에 인라인 수정 제안. GitHub Actions / GitLab / Azure DevOps 파이프라인.
**판정: ✅** — `gh run view --log`로 로컬에서 가능.

---

## 9. Issue Enrichment & Planner — 현재 설계에 **전무**

### Issue Enrichment (`issue_enrichment.auto_enrich.enabled`)
- 중복 탐지
- 🔗 유사 이슈
- 🔗 관련 PR
- 👤 제안 담당자
- 스마트 자동 라벨링 (`labeling.labeling_instructions[{label, instructions}]`, `auto_apply_labels`)
- 이슈 편집 시 갱신

### Issue Planner (`issue_enrichment.planning.*`)
- 수동/자동 플래닝 (`auto_planning.enabled`, `auto_planning.labels` 라벨 트리거)
- 플랜 구조 + 리파인먼트 + 플랜에 대해 채팅 + 리플래닝 + **버전 히스토리**
- **Agent Handoff** — 승인된 플랜을 코딩 에이전트/IDE로 넘김
- 트래커: GitHub, GitLab, Azure DevOps, Jira, Linear
- 리포 해석(어느 리포에 대한 플랜인지)

**판정: ✅ GitHub 이슈 기준으로 패리티 가능.** Jira/Linear는 🔷 MCP. Agent Handoff는 Veriqo가 Claude Code 안에서 도니 오히려 자연스럽다. 신규 ADR 필요.

### 이슈 생성 (`issues/creation`)
에이전틱 채팅으로 이슈 생성. Jira 설명 커스터마이즈. `chat.integrations.jira.issue_template`.

---

## 10. Change Stack (리뷰 UI) — 대시보드 범위가 현재 설계의 수 배

CodeRabbit의 코드 검사 인터페이스. PR을 플랫 파일 목록에서 **계층별 walkthrough**로 재구성.

| 기능군 | 내용 |
|---|---|
| **구조** | 논리적 코호트/레이어로 분해, 레이어 선정 로직, 범위별 요약 + 필요 시 다이어그램 |
| **스냅샷** | 읽는 것은 스냅샷(pinned), 행동하는 것은 live. 스냅샷 셀렉터, freshness, 리뷰 진행률·무효화, 공유 링크, 오래된 스냅샷 상태에서의 행동 처리 |
| **Findings 분류** | **Type**(어떤 종류의 지적) / **Severity**(심각도) / **Category**(영역) / **Effort**(수정 비용) 4축 |
| **Overview / Needs your attention** | 우선순위·severity 밴드 |
| **Merge readiness** | 점수 + **confidence**(점수 옆에 신뢰도) + **drivers**(무엇이 점수를 움직였나). "merge readiness ≠ mergeability" 구분 |
| **diff 읽기** | 시맨틱/라인 diff 전환, split/unified, 컨텍스트 확장, 공백만 변경 필터, **blame**, **Code Peek**, 비코드 파일 rich diff(산문·렌더 문서·이미지), 저복잡도 요약 접기, 대형 GitHub 변경 처리 |
| **네비게이션** | 주요 뷰, 좌측 레일, 우측 패널, **커맨드 팔레트 + 키보드**, 아티팩트 검색, 읽은 것 추적, 링크 공유(공개 링크), 활동 타임라인 |
| **리뷰 작성** | 라인 선택 → 컴포저, 스레드 답글·resolve, **이미지 첨부**, 리뷰 제출, provider별 draft 보관, 새 스냅샷 도착 시 pending 리뷰 처리 |
| **머지** | Veriqo 제안 적용, draft ready 전환, 머지 + **머지 큐**, 머지 불가 이유, 머지 방식, 머지 큐 상태 |
| **채팅** | 스냅샷에 고정된 스레드, 답변 생성 관찰, 음성 질문, 메시지 상태·생성 중단, 동시 생성 1개 제한 |
| **Findings 그래프 뷰** | — |
| **알림** | Slack/Discord 스레드 연동, 이벤트 구독, 스레드에서 액션, autofix 착지 방식 선택, 클로즈 체크리스트, 링크 만료 |

**판정: ⚠️ 패리티 가능하나 대시보드 작업량이 지배적.** 1인 사용 기준 우선순위: findings 4축 분류 + merge readiness + 시맨틱 diff + 커맨드 팔레트 > 스냅샷 시스템 > 그래프 뷰 > 음성/이미지 첨부. Slack/Discord는 🔷 후순위.

---

## 11. CodeRabbit Security — 현재 설계에 **전무**

| 기능 | 내용 |
|---|---|
| **PR Findings** | 필터, **Reachability 등급**, **Exploitability 등급** |
| **AI Deep Scan** | 리포 전체 심층 스캔. 상태 추적, 무엇을 찾는지, 커버리지·증거, reachability/exploitability |
| 설정 | 브랜치·제외 경로, 리포 컨텍스트, **반복 스케줄** |
| **Security Architecture Review** | 언제 나타나나, 평가 해석, 증거 추적, 한계 |
| **Attack Surface 맵 + 지속 포스처 관리** | 맵 구성, 생성 방식, 검증 커버리지 읽기, 커버리지 개선·갱신 |
| **Security Blast Radius** | 영향 그래프, 그룹 컴포넌트 확장, 컴포넌트/관계 검사, diff로 복귀, 그래프 최신화 |
| 트리아지 | 필터·공유·내보내기, **Dismiss finding → Security Repository Learnings**(수용 위험 가이던스로 저장, 동등 findings 억제), Resolve finding, **Fix with AI** |

**판정: ⚠️ 패리티 가능하나 가장 무거운 영역.** Security Repository Learnings(일반 learnings와 별도 저장소)는 ✅ 쉽다. Attack Surface / Blast Radius 그래프는 별도 프로젝트급.

---

## 12. Coding Agent (`code/*`) — 현재 설계에 **전무**

| 기능 | 내용 | Veriqo |
|---|---|---|
| 코딩 태스크 | 라이프사이클, 시작 지점(앱/리뷰 finding/finishing touch/머지 충돌/보안 finding/채팅/Change Stack/승인된 플랜) | 🔷 Claude Code 세션이 곧 이것 |
| Code 모드 / Plan 모드 | — | ✅ |
| 실행 추적 | 작업 따라가기, 워크스페이스 검사, 태스크 조종, 질문 답변, 플랜 리뷰, 제안 패치 리뷰, Veriqo 리뷰 코멘트 대응, 중단 | ✅ |
| **코딩 환경** | 툴체인 설치, 셋업 방식 선택, 환경변수, 리포 배정, 환경 상태, 아카이브, 한도 | 🔷 **로컬이 이미 그 환경** — 클라우드 샌드박스 프로비저닝 전체가 불필요 |
| 변경 전달 | 착지 방식 선택, 누가 푸시하고 누가 저자인가, 전달 차단, 충돌 해결 | ✅ |
| 협업·가시성 | 누가 태스크를 보는가 | ❌ |
| 접근·과금 | free turns, agent minutes, 월 지출 상한, 소모 분 | ❌ (구독 = 무제한) |

**판정: 🔷 로컬이 구조적으로 유리.** CodeRabbit이 클라우드 샌드박스 + 툴체인 설치 + 에이전트 분 과금으로 해결하는 것을 Veriqo는 사용자 머신에서 공짜로 얻는다.

---

## 13. 캐싱

CodeRabbit: 리포 + 설치된 의존성의 준비된 사본을 샌드박스 캐시로 저장. 리뷰·Change Stack 채팅·Finishing Touch 실행 중 생성. 암호화(OSS 제외), 학습에 미사용, 최대 7일 만료. `reviews.disable_cache`(기본 false).

**판정: 🔷 불필요.** 로컬은 리포가 이미 디스크에 있고 의존성이 이미 설치돼 있다. CodeRabbit 캐시가 존재하는 이유 자체가 로컬에서 소멸한다. `disable_cache` 키는 무동작으로 수용.

---

## 14. 플랫폼 / 배포

| 항목 | CodeRabbit | Veriqo | 판정 |
|---|---|---|---|
| GitHub.com / GHES | ✅ | GitHub만 | ⚠️ |
| GitLab.com / self-managed | ✅ | 없음 | ⚠️ 후순위 |
| Bitbucket Cloud / Data Center | ✅ | 없음 | ⚠️ 후순위 |
| Azure DevOps | ✅ | 없음 | ⚠️ 후순위 |
| Self-hosted (reverse tunnel) | ✅ | 로컬 자체가 self-hosted | 🔷 |
| IDE (VS Code 확장) | 설치/설정/사용/플랜/셀프호스트/제거 | 없음 | ⚠️ Claude Code 플러그인으로 대체 |
| CLI | `cr` — 스코프 플래그, auth, agent/light 모드, **Claude Code 네이티브 플러그인** | 설계에 있음 | ✅ |
| Jamf 관리 macOS / Windows / 네트워크 요구사항 | ✅ | 🔷 | 🔷 |

---

## 15. ❌ 대상 없음 — 멀티테넌트 SaaS 운영 기능

1인 로컬 사용에 **대응 개념이 존재하지 않는** 것들. 제외 사유가 "어렵다"가 아니라 "대상이 없다".

| 영역 | 페이지 | 사유 |
|---|---|---|
| 시트 관리 | `management/seat-assignment`, `api-reference/users-manage-seats`, `users-seat-assignment-mode` | 사용자 1명 |
| 과금·플랜·구독 | `management/billing`, `plans`, `subscription-management`, `usage-based-addon`, `code/access-and-billing` | 구독 = 내 Claude 구독 |
| 역할·권한 | `management/roles`, `custom-roles`, `upgrading-permissions`, `api-reference/roles-*`, `users-change-roles` | 1인 |
| 조직 관리 | `management/adding-organizations`, `multi-org`, `api-reference/organizations-list`, `organization-repositories-list` | 1인 |
| 감사 로그 | `management/audit-logs`, `api-reference/audit-logs` | 1인 |
| 레이트리밋 관리 | `management/rate-limits` | 🔷 Claude 구독 한도로 대체 |
| API 토큰 | `api/workspace-api-tokens`, `api/index` | 외부 소비자 없음 |
| 리포트·메트릭 (org 단위) | `guides/custom-reports`, `scheduled-reports`, `ondemand-reports`, `dashboard-metrics`, `ide-cli-dashboard-metrics`, `data-export`, `review-usage-dashboard`, `api-reference/metrics-data-api`, `report-generate`, `review-comment-metrics`, `mcp-metrics` | 🔷 개인 대시보드에 일부 유용 |
| Slack / Discord Agent | `slack-agent/*`(11p), `discord-agent/*`(5p) | 🔷 기술적으로 가능. 1인 가치 낮음 → 후순위 |
| Triage (크로스 리포 org 큐) | `triage/*`(7p) | 🔷 내 리포 범위로는 가능. PR 수가 적으면 가치 낮음 |

---

## 16. 요약 — 패리티 격차

| 영역 | 현재 Veriqo | 패리티 격차 |
|---|---|---|
| 설정 스키마 | `.veriqo/config.json` (Greptile식) | **`.coderabbit.yaml` 250+ 키로 전면 교체** |
| 채팅 명령어 | 없음 | **23개 + 별칭 전부** |
| PR Summary | 없음 (walkthrough만) | **PR 설명에 직접 쓰기 + 플레이스홀더 치환 + 제목 자동생성** |
| Walkthrough | 3개 섹션 | **11개 섹션 + fortune + poem** |
| Prompt for AI Agents | 없음 | **코멘트에 기계 판독 수정 지시문 심기 (Autofix의 전제)** |
| Pre-merge checks | 없음 | **내장 4종 + 커스텀 + 3모드 + 오버라이드** |
| Request changes workflow | 없음 | **전체** |
| Finishing Touches | suggestedPatch만 | **7종 + 스택 PR + 빌드 검증** |
| Learnings | 승인 큐 + 파일 | **벡터 검색 + 자격증명 마스킹 + 사용 카운터 + CSV + 소스PR 스코핑** |
| Code guidelines | 8종, 스코핑 부정확 | **11종 + 디렉터리 스코핑 + `applyTo`** |
| path_filters | 부분 | **기본 무시 ~100 패턴 복제** |
| 정적분석 | 프로젝트 툴체인만 | **+ 온디맨드 프로비저닝 계층 (60+ 커버리지)** |
| ast-grep 룰 | 없음 | **rule_dirs/util_dirs/packages** |
| Issue enrichment/planner | 없음 | **전체** |
| Change Stack | 단순 대시보드 | **4축 findings + merge readiness + 시맨틱 diff + 스냅샷 + 커맨드 팔레트** |
| Security | security 차원만 | **Deep Scan + reachability/exploitability + security learnings** (Attack Surface/Blast Radius는 별도 프로젝트급) |
| Coding Agent | Claude Code 세션 | 🔷 이미 우위 |
| 캐싱 | 없음 | 🔷 불필요 |
