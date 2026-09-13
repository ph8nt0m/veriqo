# AI 네이티브 PR 리뷰 서비스 기능 표면 조사

조사일: 2026-09-13
방법: 각 서비스 **공식 문서** 직접 조회 (CodeRabbit, Greptile, Cursor Bugbot, Qodo Merge, Graphite) + Claude Code / Agent SDK 공식 문서
목적: Veriqo(로컬 실행 + 웹 대시보드)의 기능 스코프 및 차별화 지점 도출

---

## 0. 출처

| 대상 | URL |
|---|---|
| CodeRabbit Docs | https://docs.coderabbit.ai/ |
| CodeRabbit 설정 레퍼런스 | https://docs.coderabbit.ai/reference/configuration |
| CodeRabbit CLI | https://docs.coderabbit.ai/cli |
| CodeRabbit 리뷰 개요 | https://docs.coderabbit.ai/guides/code-review-overview |
| Greptile greptile.json 레퍼런스 | https://www.greptile.com/docs/code-review/greptile-json-reference |
| Greptile 커스텀 표준/룰 | https://www.greptile.com/docs/code-review/custom-standards |
| Cursor Bugbot | https://cursor.com/docs/bugbot |
| Qodo Merge | https://docs.qodo.ai/code-review |
| Graphite AI Review | https://graphite.com/docs/diamond |
| Claude Agent SDK | https://code.claude.com/docs/en/agent-sdk/overview |
| Claude Code headless | https://code.claude.com/docs/en/headless |
| Agent SDK 권한 | https://code.claude.com/docs/en/agent-sdk/permissions |

---

## 1. 리뷰 산출물 (Output Surface) — PR에 무엇을 남기는가

4사가 사실상 동일한 5종 산출물로 수렴했다. Veriqo도 이 5종이 MVP 기준선이다.

| 산출물 | CodeRabbit | Greptile | Bugbot | Qodo |
|---|---|---|---|---|
| **Walkthrough / 상단 요약 코멘트** | PR 최상단 고정 코멘트. 변경 요약 + 시퀀스 다이어그램 + 리뷰 난이도(effort) 추정 | `summarySection` (collapsible/defaultOpen 제어 가능) | — (인라인 중심) | `/describe` — 요약 + 변경 유형 + 파일별 walkthrough |
| **인라인 코멘트** | 콘텐츠 배지(Security / Stability / Data Integrity / Functionality / Performance / Maintainability) + severity | `commentTypes: [logic, syntax, style]` + `strictness` 1~3 | 인라인 + 설명 + 수정 제안 | `/improve` — 파일:라인 + 현재 코드 + 권장 변경 + 이유 |
| **적용 가능한 수정(committable suggestion)** | 원클릭 적용 | `fixWithAI` (AI 수정 프롬프트 동봉) | "Fix in Cursor" / "Fix in Web" 링크, **Autofix**(Cloud Agent 자동 스폰) | `Remediate findings` — 생성 후 적용 |
| **다이어그램** | 시퀀스 다이어그램 | `includeSequenceDiagram` — sequence / ER / class / flow | — | — |
| **상태 체크 (CI gate)** | pre-merge checks (docstring 커버리지, PR 제목/설명 검증, 링크된 이슈 평가, custom checks) | `statusCheck` (코멘트 대신 GitHub status check) | `Cursor Bugbot` status check — `success` / `neutral` / `failure` (미해결 항목 시 실패 설정 가능) | `/checks` (CI feedback) |

**주목할 세부 기능**
- CodeRabbit **Change Stack**: 큰 diff를 논리적 코호트로 쪼개서 범위별 요약 + 상호 연결 다이어그램 제공
- CodeRabbit **Triage**: PR 큐를 가치/리스크로 우선순위화 + 리뷰어 라우팅
- Greptile **`includeConfidenceScore`** — 발견 항목별 신뢰도 % 노출, `autoApprove`로 저위험 5/5 리뷰 자동 승인
- Greptile 섹션 제어 객체: `summarySection`, `issuesTableSection`, `confidenceScoreSection`, `sequenceDiagramSection` 각각 `{included, collapsible, defaultOpen}`
- Qodo: **blast radius 평가**, **cross-repo breaking change 탐지**, **요구사항 갭 탐지(스펙 준수)**, **Figma 디자인 드리프트 탐지**

---

## 2. 트리거 & 게이팅 (언제 리뷰를 도는가)

이 영역이 실사용 만족도를 가장 크게 좌우한다. Greptile `greptile.json`이 가장 정교하다.

| 축 | Greptile | CodeRabbit | Bugbot |
|---|---|---|---|
| 자동 리뷰 on/off | `skipReview: "AUTOMATIC"` | `auto_review.enabled` | 리포별 admin 활성화 |
| 후속 커밋 재리뷰 | `triggerOnUpdates` (기본 false) | `auto_review.auto_incremental_review` + `auto_pause_after_reviewed_commits` (N커밋 후 일시정지) | **기본 증분 리뷰** (이전 리뷰 이후 변경분만), 해제 시 매 푸시 전체 diff |
| draft PR | `triggerOnDrafts` | `auto_review.drafts` | 명시적 활성화 필요 |
| 라벨 필터 | `labels` / `disabledLabels` | `auto_review.labels` (`['feature','!wip']` 부정 지원) | — |
| 작성자 필터 | `includeAuthors` / `excludeAuthors` | `auto_review.ignore_usernames` | 리뷰어 allowlist/denylist |
| 브랜치 필터 | `includeBranches` / `excludeBranches` | `auto_review.base_branches` | — |
| 키워드 필터 | `includeKeywords` / `ignoreKeywords` | `auto_review.ignore_title_keywords` | — |
| 규모 가드 | `fileChangeLimit` (초과 시 스킵) | `abort_on_close` (PR 닫히면 중단) | — |
| 수동 트리거 | — | `@coderabbitai review` | `cursor review` / `bugbot run` 코멘트 |
| 1회만 실행 | — | — | "only once per PR", "only when mentioned" |

라벨/작성자/브랜치 필터는 글로브(`*`, `**`, `?`, `{a,b}`) 지원, 대소문자 무시 (Greptile).

---

## 3. 컨텍스트 확보 전략 — 가장 큰 아키텍처 분기

| 서비스 | 전략 |
|---|---|
| **Greptile** | "코드베이스 전체 그래프 — 모든 함수·클래스·의존성". 변경을 시스템 전체 맥락에서 해석. 사전 인덱싱 필수. `context.repos`, `patternRepositories`로 관련 리포 참조 |
| **CodeRabbit** | 다중 AI 모델 + 정적분석 병렬 실행. `linked_repositories` / `automatic_linking_mode`로 크로스 리포 의존성 탐지 |
| **Qodo** | "변경된 라인이 아니라 **전체 리포지토리** 분석". correctness / standards / architecture / risk를 평가하는 **전문 에이전트 병렬 실행** |
| **Bugbot** | PR diff 중심 + 기존 PR 코멘트를 컨텍스트로 읽어 중복 제안 방지 (스코프 좁음, 정밀도 특화) |

> **Veriqo 시사점**: 로컬 실행이면 Claude Code의 `Read`/`Grep`/`Glob`/`Bash`가 이미 있으므로, Greptile이 클라우드에서 비싸게 만든 "코드베이스 인덱스"를 **에이전트 탐색으로 대체**할 수 있다. 인덱싱 파이프라인·벡터DB·리포 동기화가 전부 사라진다. 이게 로컬 아키텍처의 최대 구조적 이점.

---

## 4. 커스텀 룰 / 설정 스키마 — 3사가 같은 형태로 수렴

**수렴된 패턴: 레포 내 버전관리되는 디렉터리 + 글로브 스코프 + 대시보드 기본값의 계층 오버라이드**

### Greptile `.greptile/` 폴더 (권장 방식)
```
.greptile/
  config.json   # 구조화 룰: {id, rule, scope[], severity}
  rules.md      # 자유형식 마크다운 — 파일 전체가 리뷰어 컨텍스트로 주입
  files.json    # 리뷰어가 참조할 기존 문서(아키텍처/스키마/API 스펙) 경로
```
```json
{ "rules": [ { "id": "no-raw-sql", "rule": "Use parameterized queries",
               "scope": ["src/db/**"], "severity": "high" } ] }
```
우선순위: `.greptile/` > 루트 `greptile.json` > 대시보드 기본값. 모노레포에서 디렉터리별 오버라이드 캐스케이딩.

### Cursor Bugbot 3계층 룰
1. **Team rules** — 조직 전역, admin 관리
2. **Project rules** — `.cursor/BUGBOT.md`, 변경 파일 위치에 따라 자동 포함
3. **Learned rules** — 팀 활동에서 자동 생성 또는 `@cursor remember` 코멘트로 수동 생성

각 룰: 이름 + 리뷰 지시문 + 선택적 경로 패턴. 여러 룰 매칭 시 우선순위대로 병합.
**하드 리밋: 개별 룰 30,000자 truncate, 병합 리뷰 룰 합계 100,000자 상한.**

### CodeRabbit
- `path_instructions`: 글로브 패턴 + 경로별 리뷰 지시문 배열
- `path_filters`: `!dist/**`, `src/**` 포함/제외
- `tone_instructions` (최대 250자), `profile: quiet | chill | assertive`
- **기존 룰 파일 재활용**: `knowledge_base.code_guidelines.filePatterns`가 `.cursorrules`, `.github/copilot-instructions.md`, **`CLAUDE.md`** 등을 스캔

> **Veriqo 시사점**: `.veriqo/` 폴더 계층을 채택하고, **기존 `CLAUDE.md` / `.cursor/rules` / `AGENTS.md`를 1급 입력으로 읽는다**. 로컬 실행이므로 이 파일들이 이미 디스크에 있다 — 별도 동기화 불필요.

---

## 5. 학습 / 메모리 (룰 마이닝)

모든 상위 서비스의 핵심 리텐션 기능. 구현 방식이 서비스별로 다르다.

| 서비스 | 메커니즘 |
|---|---|
| **Greptile** | PR 코멘트/리액션에서 자동 학습. **약 10 PR 후** 반복 패턴 감지 → 룰 제안 → 팀이 승인/수정/기각. 우선순위 낮은 항목은 **2~3주 후 코멘트 중단**. Memory → Custom rules에서 org/team 레벨 관리. 문서에 "중복 제안이 나올 수 있음(무시 안전)" 명기 |
| **CodeRabbit** | `knowledge_base.learnings.scope: local(리포) / global(조직) / auto` + `approval_delay` 0~30일(자동 적용 전 대기). 지식 베이스 소스: Learnings, Code Guidelines, 이슈 트래커, 연결된 MCP 서버, 크로스 리포 분석 |
| **Bugbot** | Learned rules — 팀 활동 자동 생성 + `@cursor remember` 수동 생성 |
| **Qodo** | **Rule Miner** — 팀의 PR 히스토리에서 반복 패턴을 지속적으로 새 강제 룰로 전환. 과거 팀 결정 학습 → 팀이 이전에 고친 것과 유사한 이슈 우선순위 상향 |

**공통 설계 원칙**: 자동 학습한 룰은 **즉시 적용하지 않고 승인 큐를 거친다** (CodeRabbit `approval_delay`, Greptile 승인/수정/기각, Bugbot 검증 권고).

---

## 6. 노이즈 제어 — 실제 승부처

| 레버 | 구현 |
|---|---|
| Severity 임계값 | Greptile `strictness` 1~3, Qodo severity threshold |
| 카테고리 on/off | Greptile `commentTypes: [logic, syntax, style]` |
| 톤/공격성 프로파일 | CodeRabbit `profile: quiet / chill / assertive` |
| 신뢰도 노출 | Greptile `includeConfidenceScore` |
| 리뷰 노력 조절 | Bugbot effort: `low / default / high / **smart**`(사용자 서술 선호를 동적 적용), Qodo "customizable review effort modes" |
| 증분 리뷰 | Bugbot 기본 증분, CodeRabbit `auto_incremental_review` |
| 중복 억제 | Bugbot이 기존 PR 코멘트를 읽어 중복 제안 방지 |
| 시간 경과 감쇠 | Greptile — 우선순위 낮은 이슈는 2~3주 후 코멘트 중단 |
| 요약만 모드 | Greptile `updateSummaryOnly` (인라인 코멘트 생략) |

---

## 7. 수정(Fix) 경로 — 리뷰에서 끝나지 않는다

| 서비스 | 기능 |
|---|---|
| **CodeRabbit "Finishing Touches"** | `docstrings`, `unit_tests`, `simplify`, `autofix`, **`fix_ci`**(실패 CI 수정, Team 플랜), **`resolve_merge_conflict`**, `custom` 레시피(`@coderabbitai run <name>`, ≤10,000자) |
| CodeRabbit post-merge | `post_merge_actions` — 머지 후 실행되는 커스텀 액션 배열 |
| **Bugbot Autofix** | Cloud Agent 자동 스폰 → 새 브랜치 푸시(권장) 또는 기존 브랜치 커밋(**루프 방지 최대 3회**) |
| **Greptile** | "Fix with your Agent" 버튼 → **Claude Code / Cursor / Devin으로 이슈 전달**, "Fix All" 일괄 전송 |
| Qodo | `/implement` — 사람의 코드 리뷰 논의를 커밋 가능한 코드 변경으로 전환 |

> **Veriqo 시사점**: Greptile은 "Claude Code로 수정 전달"을 외부 연동으로 제공한다. Veriqo는 **Claude Code 안에서 돌기 때문에 리뷰와 수정이 같은 세션**이다. 왕복이 없다.

---

## 8. 정적분석 / 보안 통합

CodeRabbit의 가장 큰 물량 자산: **60+ 린터/분석기 통합, 전부 기본 활성화**.

- Python: `ruff`, `flake8`, `pylint` / Ruby: `rubocop`, `brakeman` / Rust: `clippy` / Go: `golangci-lint`
- PHP: `phpstan`, `phpmd`, `phpcs` / JS·TS: `eslint`, `biome`, `oxc` / Swift: `swiftlint` / Kotlin: `detekt`
- 시크릿·보안: `gitleaks`, `trufflehog`, `semgrep`/`opengrep`, `checkov`, `trivy`, `presidio`(PII)
- IaC·설정: `tflint`, `hadolint`, `yamllint`, `actionlint`, `zizmor`(GH Actions 보안), `circleci`
- 품질·문체: `markdownlint`, `languagetool`(30+ 언어), `vale`, `shellcheck`, `ast-grep`, `htmlhint`, `stylelint`, `sqlfluff`, `squawk`(Postgres 마이그레이션 안전성)
- 심층: `fbinfer`, `pmd`, `cppcheck`, `clang`

CodeRabbit 별도 Security Scanning: 코드 취약점 + 유출된 시크릿 + 취약 의존성, 리포 레벨 지속 모니터링.

> **Veriqo 시사점**: 클라우드 서비스는 60개 린터를 자기 인프라에 설치·버전관리해야 한다. 로컬 실행이면 **사용자 레포에 이미 설치된 툴체인을 그대로 호출**한다(프로젝트의 정확한 eslint 설정/버전/플러그인 포함). 설치 부담 0, 설정 불일치 0.

---

## 9. 로컬 / CLI / 에이전트 통합 — Veriqo의 직접 경쟁 영역

### CodeRabbit CLI (`cr`) — 가장 유사한 선행 사례
- 스코프 플래그: 기본은 추적 중인 git 변경(커밋된 것 + staged + 추적 파일의 unstaged), `--committed`, `--uncommitted`, `--include-untracked`
- 인증: `cr auth login`(브라우저) / `cr auth login --api-key`(headless, GH Actions용), `cr doctor`(환경 점검)
- 출력 모드: 기본 plain-text / `--agent`(에이전트 연동용 **구조화 JSON**) / `--light`(빠른 로컬 리뷰 정책)
- **Claude Code 네이티브 플러그인** — `/coderabbit:review` 커맨드, 백그라운드 실행 + 태스크 기반 수정. 문서상 **직접 CLI 호출보다 권장되는 방식**
- `coderabbit skills`로 에이전트 네이티브 스킬 설치. Cursor / Codex / Gemini 지원

### Cursor Bugbot in-agent
- `/review-bugbot` 또는 `/review` 스킬 — 푸시 전 로컬 리뷰
- 기본/지정 base 브랜치와 비교, **patch ID 매칭으로 원격 SCM 리뷰와 동기화** → 동일 diff가 GitHub에 올라오면 원격 Bugbot이 인식하고 중복 분석 스킵
- 엔터프라이즈 API: `POST /bugbot/review` (**dry-run 모드** — SCM에 게시하지 않고 분석, 30req/min, dry-run 10), `GET /analytics/team/bugbot-reviews` (발견 수, 해결 데이터, 커밋 SHA, 과금 정보; 리포/PR번호/기간/dry-run 필터)

> **Veriqo 시사점**: 이미 두 선두 서비스가 "로컬 CLI + Claude Code 플러그인" 형태로 진입해 있다. 단, 둘 다 **로컬 CLI는 클라우드 백엔드의 프론트엔드**다(`cr auth login`으로 계정 인증, 리뷰는 원격). Veriqo의 차별점은 **추론까지 로컬 사용자 자격증명으로 도는 완전 BYOC**이며, 이는 "우리 코드가 서드파티 SaaS 서버에 올라가면 안 된다"는 조직에 유일한 답이 된다. `patch ID 매칭으로 로컬/원격 리뷰 중복 제거`는 반드시 베껴야 할 좋은 설계.

---

## 10. 플랫폼 / 배포 / 엔터프라이즈

| 항목 | 내용 |
|---|---|
| SCM 지원 | CodeRabbit: GitHub / GitLab / Azure DevOps / Bitbucket **전부 네이티브**(유일). Greptile: GitHub Cloud+Enterprise Server, GitLab Cloud+Self-Managed. Bugbot: GitHub / GitLab / Bitbucket / Azure DevOps |
| 셀프호스팅 | Greptile: **Docker Compose, Kubernetes/Helm, 에어갭 환경, 커스텀 LLM**. SOC2 Type II |
| 엔터프라이즈 | SSO/SAML, 감사 로그 (Greptile) |
| IDE | CodeRabbit: VS Code / Cursor / Windsurf 실시간 피드백 |
| 이슈 트래커 | CodeRabbit: Jira / Linear 커넥터 — 지식 베이스 소스 + 채팅에서 이슈 생성 (`chat.integrations`, `knowledge_base.jira.project_keys`, `linear.team_keys`) |
| 채팅 | CodeRabbit: Slack/Discord 에이전트 — 코드베이스 조사, 구현 계획, **대화에서 PR 생성** |
| MCP | CodeRabbit `knowledge_base.mcp.usage` / `disabled_servers`. Bugbot: MCP 서버 연동은 Team·Enterprise 플랜만 |
| 이슈 기능 | CodeRabbit: `auto_enrich`(이슈 컨텍스트/해법 분석), `planning`(구현 계획 생성, 라벨 기반 자동 트리거), `labeling`(라벨 지시문 + 자동 적용) |

---

## 11. 가격 모델 (2026년 중반)

| 서비스 | 모델 |
|---|---|
| CodeRabbit | 시트당 ~$24/dev/월(연간). 무료 티어는 기본 정적분석, 유료에서 "learnings 기반 리뷰" 해금. 레이트리밋 후 지출 상한 있는 usage-based 애드온 |
| Greptile | ~$30/시트 + 리뷰 50건 포함, 추가 리뷰 $1/건 |
| Qodo | Teams ~$30/user, 크레딧 기반 |
| Bugbot | **2026년 5월부터 usage-based 전면 전환**. 개인 구독자는 포함 사용량, 팀 플랜은 전량 on-demand |

> 방향성: 시트 과금 → **사용량 과금**으로 이동 중. Veriqo는 BYOC(사용자 자기 토큰/구독 사용)이므로 추론 비용이 0 → **저가 시트 과금 또는 OSS + 팀 기능 유료**가 자연스럽다. 이게 가격 경쟁력의 원천.

---

## 12. Claude Code / Agent SDK 제약사항 (설계 전 필수 확인)

### 12-1. ⚠️ 구독(claude.ai) 로그인 재판매 금지 — 공식 문서 2곳에 명시

> "Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK. Use the API key authentication methods described in the Quickstart instead."
> — Agent SDK Overview / Quickstart

해석 및 대응:
- **금지되는 것**: Veriqo가 *자기 제품 기능으로* claude.ai 로그인을 제공하거나 구독 레이트리밋을 사용자에게 공급하는 것 (사전 승인 없이)
- **금지되지 않는 것(설계 근거)**: 사용자가 자기 머신에서 자기가 이미 설치·인증해 둔 `claude` CLI를 Veriqo가 호출하는 것. Veriqo는 OAuth 플로우를 구현하지 않고, 토큰을 저장/전송/대리하지 않는다. CodeRabbit이 Claude Code 플러그인으로 배포하는 것과 동일한 구조
- **필수 방침**: API 키 / Bedrock / Vertex / Foundry 인증을 **동급 1급 경로**로 제공. 구독 경로는 "로컬 BYOC 옵션"으로만. 상용 배포에서 구독 로그인을 제품 기능으로 내세우려면 Anthropic 사전 승인 필요

### 12-2. `--bare` 모드는 OAuth를 읽지 않는다

> "In bare mode, Claude Code never reads OAuth credentials or the system keychain. For the Anthropic API, set `ANTHROPIC_API_KEY`..."

그런데 동시에:
> "`--bare` is the recommended mode for scripted and SDK calls, and will become the default for `-p` in a future release."

**충돌 지점**: 스크립트/SDK 호출에 권장되는 모드가 바로 구독 자격증명을 못 쓰는 모드다. 즉 "구독으로 헤드리스 리뷰"는 비권장 경로(`--bare` 미사용)에 의존하며, 향후 `-p` 기본값 변경 시 깨질 수 있다. → **프로바이더 어댑터로 격리해야 하는 결정적 이유.**

또한 `--bare` 미사용 시 `-p`는 프로젝트 `.claude/settings.json`의 훅과 `.mcp.json`의 MCP 서버를 **신뢰하지 않은 폴더에서도 실행**하며, 워크스페이스 신뢰 다이얼로그도 서버 승인 프롬프트도 뜨지 않는다. 남의 레포를 리뷰하는 툴로서 **심각한 공급망 리스크** → 리뷰 실행은 `--bare` + 명시적 컨텍스트 주입이 안전 기본값.

### 12-3. 활용 가능한 Agent SDK 자산

| 자산 | Veriqo에서의 용도 |
|---|---|
| `--output-format json` + **`--json-schema`** | 구조화된 finding 스키마 강제. `structured_output` 필드로 수신 |
| `--output-format stream-json` + `--include-partial-messages` | 대시보드 실시간 진행률 |
| `system/init` 이벤트 | 세션 메타(모델, 툴, MCP 서버, 플러그인, `capabilities` 배열 — 버전 문자열 비교 대신 기능 감지) |
| `system/api_retry` 이벤트 | 재시도 진행 표시. `error` 카테고리: `authentication_failed`, `oauth_org_not_allowed`, `rate_limit`, `overloaded`, `billing_error` 등 |
| `total_cost_usd` + 모델별 breakdown (`--output-format json`) | 리뷰당 비용 추적 (클라이언트 측 추정치) |
| `parent_tool_use_id` + `--forward-subagent-text` | 서브에이전트별 트랜스크립트 재구성 → 다차원 팬아웃 리뷰의 관측성 |
| **Subagents** | 차원별(correctness/security/perf) 병렬 리뷰어 — Qodo의 "전문 에이전트 병렬 실행"과 동일 구조를 SDK 기본기로 구현 |
| **Hooks** (`PreToolUse` 등) | 모든 툴 호출 게이팅. allow 룰보다 먼저 실행되며 `bypassPermissions`에서도 deny 유효 |
| `permissionMode: "dontAsk"` + `allowedTools` | 리뷰 전용 읽기 모드. 프롬프트 대신 하드 deny |
| Sessions (`--resume`, 세션 ID) | 증분 리뷰 / PR 대화 후속 턴 |
| `--append-system-prompt`, `--settings`, `--mcp-config`, `--agents`, `--plugin-dir` | `--bare`에서 컨텍스트를 명시적으로 주입하는 경로 |
| 10MB stdin 상한 | 큰 diff는 파이프 대신 파일 경로 참조 |
| SIGTERM → exit 143, SIGINT는 턴 종료 | 대시보드 취소 버튼 시맨틱 (`interrupt()` 먼저, 그 다음 종료) |

### 12-4. 브랜딩 제약
"Claude Code" / "Claude Code Agent" 명칭 사용 불가. 허용: "Claude Agent", "Veriqo Powered by Claude". Claude Code 풍 ASCII 아트·시각 요소 모방 불가.

---

## 13. Veriqo 기능 갭 분석 (로컬 + Claude Code 전제)

### 구조적으로 유리한 것
| 항목 | 근거 |
|---|---|
| **추론 비용 0 (BYOC)** | 경쟁사 $24~30/시트의 원가 대부분이 추론. Veriqo는 사용자 자격증명 사용 → 가격 파괴 가능 |
| **코드베이스 인덱스 불필요** | Read/Grep/Glob 에이전트 탐색이 Greptile 인덱스를 대체. 벡터DB·동기화·재인덱싱 전부 제거 |
| **린터 60개 설치 불필요** | 레포에 이미 있는 정확한 버전/설정의 툴체인 호출 |
| **리뷰→수정 왕복 없음** | Greptile은 "Claude Code로 전달"이 외부 연동. Veriqo는 같은 세션 |
| **기존 룰 파일 즉시 활용** | `CLAUDE.md`, `.cursor/rules`, `AGENTS.md`가 이미 디스크에 있음 |
| **데이터 경계** | 코드가 서드파티 SaaS를 경유하지 않음(추론은 사용자가 선택한 모델 제공자로 감). 에어갭/금융권 망분리 대응 |
| **미커밋 변경 리뷰** | 로컬만 가능한 기능. 푸시 전 게이트 |

### 구조적으로 불리한 것 (대응 필요)
| 항목 | 대응 |
|---|---|
| **인바운드 웹훅 수신 불가** | 로컬은 공개 엔드포인트가 없음 → PR 트리거를 폴링/CI 러너/수동으로 설계해야 함 (ADR 대상) |
| **팀 공유 학습(learnings) 어려움** | 로컬 SQLite는 팀 간 공유 안 됨 → `.veriqo/` 커밋으로 git을 동기화 채널로 사용 |
| **"항상 켜져 있음" 보장 불가** | 개발자 머신이 꺼져 있으면 리뷰 안 됨 → CI 모드 병행 필수 |
| **PR 상태 체크(머지 게이트)** | 로컬 실행 결과를 GitHub status check로 올리려면 사용자 토큰 필요 |
| **구독 자격증명의 ToS·기술 제약** | 12-1, 12-2 — 프로바이더 어댑터로 격리 |
| **정밀도 벤치마크 부재** | 상위권이 98% precision 주장. 시드 버그 벤치마크를 초기부터 구축해야 경쟁 서술 가능 |

### 반드시 베낄 설계 (검증된 것)
1. `.veriqo/` 폴더 계층(config.json + rules.md + files.json) + 글로브 스코프 + 캐스케이딩 — 3사 수렴형
2. 룰 길이 하드 리밋 (Bugbot: 개별 30K / 합계 100K자)
3. 자동 학습 룰의 **승인 큐** (즉시 적용 금지)
4. **patch ID 매칭**으로 로컬/원격 리뷰 중복 제거 (Bugbot)
5. **dry-run 모드** (분석하되 게시하지 않음) — API/CI에 필수 (Bugbot)
6. 증분 리뷰 기본 + N커밋 후 자동 일시정지 (CodeRabbit)
7. 기존 PR 코멘트를 컨텍스트로 읽어 중복 제안 방지 (Bugbot)
8. 신뢰도 점수 노출 + 저위험 자동 승인 (Greptile)
9. 상태 체크 3상태: `success` / `neutral`(이슈 있음) / `failure`(미해결 시 실패) (Bugbot)
10. 우선순위 낮은 이슈의 시간 경과 감쇠 (Greptile 2~3주)
