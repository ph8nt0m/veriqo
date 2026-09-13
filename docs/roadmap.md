# Veriqo 실행 로드맵 — CodeRabbit 100% 패리티

**존재 이유**: CodeRabbit($24/월)·Greptile($30+/월)이 비싸다. 이미 내고 있는 Claude Code 구독으로 대체한다.
**구성**: 전 리뷰 **Opus**, effort **xhigh**, 차원 **6개 전부**, **모든 finding 검증**. 비용 최적화 없음. (ADR-0014)
**기능 목표**: CodeRabbit 동일 동작. 설정은 **공식 JSON Schema를 정본으로 직접 소비**한다.

결정: [adr/README.md](adr/README.md) · 대조표: [research/02](research/02-coderabbit-parity-matrix.md) · **전수 정독 발견: [research/04](research/04-full-doc-read-findings.md)** · 커버리지: [research/05](research/05-doc-coverage-report.md)

> **2026-09-13 갱신**: docs.coderabbit.ai 261페이지 전수 정독으로 **설계 오류 21건 + 원안에 없던 동작 14개**가 확인됐다. 아래 로드맵은 그것을 반영한 것이다. ⭐는 전수 정독으로 추가·수정된 항목.

---

## M0 — 뼈대 + 설정 정본 + 차분 테스트

| 작업 | ADR |
|---|---|
| 모노레포 부트스트랩 (pnpm + tsup + vitest) — 13 패키지 | 0012 |
| `claude` CLI 어댑터 (stream-json, Opus + xhigh, 취소 시맨틱) | 0001, 0014 |
| ⭐ **공식 스키마 직접 소비** — `schema.v2.json`(329 경로) 로드 + 검증. **손 전사 금지** | **0006** |
| ⭐ **설정 계층 8단계 + 타입별 머지** (Objects deep / Arrays child-first + `path`·`label`·`name`·`id`·`key` dedup / Scalars child 승) + **출처 추적 8라벨** | 0006 |
| ⭐ **설정은 feature 브랜치에서 읽는다** (fork PR만 target 브랜치) | 0006, 0013 |
| `path_filters` 기본 무시 ~100 패턴 + minimatch · `path_instructions`(≤20,000자) | 0006 |
| Code guidelines 11종 자동 감지 + **디렉터리 스코핑** + `applyTo` | 0006 |
| diff 수집 + **정규화 + patchId** + 골든 테스트 | 0003 |
| ⭐ `Finding` 스키마 — **정확한 enum** (type 3 / severity 6 / category 6 / effort 2×2) + `codegenInstructions` + `estimatedReviewMinutes` | **0007** |
| 캐시 프리픽스 조립기 (안정 구간 결정론적 직렬화, 차원 지시문 마지막) | 0014 §5 |
| Stage 1 단일 차원(`correctness`) | 0004 |
| 읽기 전용 권한 락 (`dontAsk`, bare-name deny) | 0010 |
| SQLite + Drizzle, `reviewKey` UNIQUE | 0011 |
| ⭐ **차분 테스트 하네스** — `cr review --show-prompts`로 CodeRabbit 프롬프트 수집 + 같은 PR에 나란히 붙여 출력 대조 | **0009** |
| 텔레메트리 로깅 (관측용) · CLI 렌더러 (텍스트 / `--json`) | 0014, 0007 |

**완료 기준**: 실제 `.coderabbit.yaml`이 수정 없이 파싱되고, `failureScenario`를 갖춘 finding이 나오고, CodeRabbit 프롬프트를 확보해 비교 기준선이 생긴다.

**난제**: diff 정규화(멱등성). 스키마는 이제 난제가 아니다 — 기계 판독 정본이 있다.

---

## M1 — 리뷰 파이프라인 + 산출물 패리티

| 작업 | ADR |
|---|---|
| 차원 6개 팬아웃 + 전체 finding 적대적 검증 + 파이프라이닝 | 0004 |
| **PR 설명에 요약 직접 쓰기** + `summary` 플레이스홀더 치환 + 제목 자동생성. ⭐ 헤딩은 **`Summary by CodeRabbit`** 대응 문자열 | 0007 |
| **Walkthrough 11 섹션 + poem(기본 false) + fortune** | 0007 |
| ⭐ **이모지 배지 렌더링** — 🔒🩺🗄️🎯🚀📐 category + 🔴🟠🟡🔵⚪ severity. **코멘트는 category 배지로 시작** | **0007** |
| **Prompt for AI Agents 블록**(`enable_prompt_for_ai_agents` 기본 true) — Autofix의 전제 | 0007, 0018 |
| 인라인 코멘트 (`finding.id` 마커, 중복 억제, 스레드 resolve) | 0007, 0013 |
| `profile` 3단계 정확한 의미 (quiet = 접힌 섹션 **재배치**) · `tone_instructions` · `language`(ko) | 0009 |
| ⭐ **`fileChangeLimit` 300** (path filter 제외 후 계산, 300 초과 미지원) | 0009 |
| ⭐ **리뷰 이벤트 = 푸시** 회계 + **superseded 처리**(head 변경 시 취소·재시작, 5분 내 3회 클러스터 경고) | **0003** |
| ⭐ `commit_status` 3상태 + **레이트리밋 시 "통과하는" 체크**(머지를 막지 않음) | 0013 |
| ⭐ **`merge_group` 웹훅 처리** — 합성 커밋에 체크 게시, 리뷰 재실행 없음 | **0013** |
| `abort_on_close`(기본 true) · `auto_review.*` 전체 게이팅 | 0003, 0009 |
| 데몬 (Hono, SSE) + `veriqo watch` 폴링 + CLI 위임 | 0002, 0012 |
| `gh` CLI 연동 (diff·PR메타·기존 코멘트) | 0013 |
| ⭐ 정적분석 2계층 1차 — 주요 15종 + **"이미 CI에서 돌면 스킵"** 감지 + **툴별 allow-list fail-closed** | **0005, 0010** |
| 대시보드 티어 A (findings 4축 + merge readiness + Needs your attention 4섹션) | 0020 |
| `veriqo trust` · 시크릿 마스킹 · web search 옵트인 · MCP 화이트리스트 | 0010 |

**완료 기준**: 내 PR에 CodeRabbit과 **나란히 붙여** walkthrough·인라인 코멘트가 동형인지 대조(M0의 하네스로). 2주간 매일 켜 두고 코멘트가 거슬리지 않는다.

---

## M2 — 명령어 표면 (25개 + 별칭)

| 작업 | ADR |
|---|---|
| 명령 라우터 (선언적 테이블, 위치 제약, 별칭, `comment_id` 멱등성) | 0016 |
| 리뷰 제어 · 콘텐츠 · 관리 · 설정 · `help` · 자연어(`auto_reply`) | 0016 |
| ⭐ **`plan`** · ⭐ **`skip post-merge actions [--name]`** | 0016 |
| `configuration`(출처 주석) · `generate configuration` · `emit path instructions`(7일 제안 병합) | 0016 |
| `configuration override` (**허용 키 2개 외 전체 거부**) | 0016 |
| `rate limit`(리뷰 미소모 → Claude 구독 한도 조회로 매핑) | 0016, 0014 |
| 명령 감지 짧은 주기(15초) 또는 터널 · CLI 동형 | 0002, 0016 |

---

## M3 — 게이팅

| 작업 | ADR |
|---|---|
| 내장 pre-merge check 4종 (docstrings + threshold 80 + **indeterminate**, title, description, issue_assessment) | 0017 |
| 커스텀 체크 (ast-grep + ripgrep + 샌드박스 셸, **CodeRabbit 제약 복제**) | 0017 |
| 3모드(off/warning/error) + 2테이블 + 4상태 + per-check `Full details` | 0017 |
| Ignore 체크박스 + `[IGNORED]` + `override_requested_reviewers_only` | 0017 |
| **Request Changes Workflow** (승인 요건 5 + HEAD 레이스 재확인 + 보류 조건) | 0017 |
| ⭐ **`post_merge_actions`** (최대 5, `🚀 Post-Merge Actions` 섹션, 출력 모드 3, **`🔧 CodeRabbit Post-Merge Recipe:` 접두어**, 재귀 불가, 기본 브랜치만) | **0017** |
| `slop_detection` (**첫 전체 리뷰만**, 작성자 면제 규칙) | 0009 |

---

## M4 — Finishing Touches

| 작업 | ADR |
|---|---|
| 공통 파이프라인 (스코프 → 충돌 선검사 → 지시문 수집 → 수정 → **빌드 검증** → 전달) | 0018 |
| **Autofix** (스레드/전체, 커밋/스택PR, 검증 실패해도 전달, 루프 방지 3회) | 0018 |
| ⭐ **Fix CI** (head 커밋 실패 체크 + **잡의 CI 설정**까지, **인프라·락파일 제외**, **`.github/workflows/` 커밋 불가**, 스택 PR 재시도는 그 PR에 직접 커밋) | 0018 |
| ⭐ **docstrings** (ast-grep 스캔 + **포맷 자동 감지**, 18+ 언어, 30~60초, 기존 것 보존) | 0018 |
| ⭐ **resolve merge conflict** (샌드박스 시뮬레이션 → **"왜 변했는지"** 판정 → 검증 3 → **부모 둘 머지 커밋**, **보안 critical·양립불가 로직은 전체 중단**) | 0018 |
| ⭐ **unit tests** (프로젝트 프레임워크 + **별도 PR일 때 CI 실패 자동 수정**) | 0018 |
| ⭐ **simplify** (**기본 false**, 최대 20분, 테스트 스위트 실행, **public API·테스트 assertion 불변**, fork 직접커밋 불가) | 0018 |
| **custom recipes** (`name` 1~100, `instructions` 1~10,000) | 0018 |
| Walkthrough ✨ 섹션 + 체크박스 트리거 · 쓰기 세션 분리 · `local commit` | 0018, 0010, 0016 |

---

## M5 — Learnings & Knowledge Base

| 작업 | ADR |
|---|---|
| 채팅 학습 생성 + **"Learnings Added" 접이식 섹션** | 0008 |
| ⭐ **수락 판정 알고리즘** — 수락 4가지·비수락 6가지. **`resolve`를 수락으로 세지 않는다** | **0008** |
| 자격증명 **타입 마커 마스킹** (URI는 비밀번호만) | 0008 |
| 벡터 유사도 검색 + 임베딩 스토어 (⭐ **ADR-0019 유사 이슈와 공유**) | 0008, 0019 |
| 사용 카운터 · KPI 카드 4 · 필터 · `scope` · `approval_delay`(기본 0) | 0008, 0020 |
| **소스 PR 스코핑**(머지까지 그 PR만, 최근 20) · 파일명 패턴 정규화 · **path instructions 우선** | 0008 |
| `add a learning using <file>` / CSV · `knowledge_base.opt_out` | 0008, 0016 |
| 과거 PR·GitHub 이슈 컨텍스트 · `linked_repositories`(로컬 경로, `instructions` ≤2000자) | 0006 |
| ⭐ **자동 same-branch 매칭** (링크 리포에 내 head 브랜치명과 같은 브랜치가 있으면 그 대상으로 리뷰) | 0005 |
| 미탐지 학습 · 시간 감쇠 (CodeRabbit에 없는 축) | 0008 |

---

## M6 — Change Stack UI + 정적분석 완성

| 작업 | ADR |
|---|---|
| ⭐ 구조 3계층 **레이어 > 파일 > range** (요약·finding·앵커가 range에 붙는다) | 0020 |
| ⭐ **레이어 선정 로직** (계약+구현+테스트 한 레이어, "설명할 순서", 파일 경계는 증거) | 0020 |
| ⭐ **primary view 4** (Overview / Layer / Blast Radius / **Architecture Impact**) | 0020 |
| ⭐ **다이어그램 종류 선택** (class/sequence/flowchart/state/**ER**, 없으면 빈 탭) | 0020 |
| 티어 B: 시맨틱/라인 diff · split/unified · 확장 20라인 · 공백 필터 · blame · Code Peek · rich diff | 0020 |
| 티어 C: 커맨드 팔레트 + **키보드 단축키 전수** · 검색(5소스, 60/200 상한) · 읽은 것 추적 · 타임라인 | 0020 |
| 티어 D: **스냅샷 모델**(`patchId` = 스냅샷 ID, 셀렉터 25개 상한) · **생성 경로 3**(Generated/repaired/**Synthetic**) · **런 결과 5**(success만 findings) · ⭐ **복구 3종 중 summary-only** | 0020 |
| ⭐ **설정 에디터에 라이브 Preview 패널** (모의 PR 코멘트 + `Preview` 태그 + 자동 스크롤) + `Cmd+K` 설정 검색 | **0012** |
| ⭐ 정적분석 60+ 전체 + **툴별 profile 룰 매핑** + 도구별 세부 설정 | 0005 |
| **ast-grep 커스텀 룰** (`rule_dirs`/`util_dirs`/`essential_rules`/`packages`, `constraints`/`transform`/`fix`, **`rules`·`utils`는 예약 디렉터리명**) | 0005 |
| ⭐ **CI/CD Pipeline Analysis** (GitHub Checks 경유, **1 MiB 초과 로그는 마지막 완전 라인 세그먼트만**, 표시 65,535자 상한, 출력 전 시크릿 redaction) | 0005 |
| Claude Code 플러그인 (`/veriqo:review`) · `veriqo prune` | 0003, 0011 |

---

## M7 — Issues & Security

| 작업 | ADR |
|---|---|
| ⭐ **Issue Enrichment 정확한 마크다운** (`## 🔗 Similar Issues` / `## 🔗 Related PRs` / `## 👤 Suggested Assignees`) + 편집 시 재분석 → **라벨 변경 시 auto-planning 트리거** | 0019 |
| ⭐ **Plan 6섹션** (Summary / Research / **Design Choices + 근거** / Phases / Tasks / **Agent Prompt**) + 5~10분 + **버전 전체 보존** | 0019 |
| Agent Handoff (Veriqo 우위 — 같은 세션) · 이슈 생성 | 0019 |
| ⭐ **Security 1단계**: reachability 3티어 + exploitability 4티어 + **severity 조정 알고리즘**(Internal 1단계 하향, Unreachable/Theoretical low 상한) | **0021** |
| ⭐ **Security 2단계**: Security Learnings (**스코프 3: Auto/Current file/Entire repository**, **동작+스코프 모두 일치할 때만 적용**, learning 생성이 현재 finding을 dismiss하지 않음) + Fix with AI | 0021 |
| ⭐ **Security 3단계**: AI Deep Scan **3단계 파이프라인**(Map → Investigate → **Verify: 중복·완화·추측·테스트전용·데드코드·도달불가 기각**) + 반복 스케줄 + **SARIF·CSV·JSON·PDF 내보내기** | 0021 |
| ⭐ **`For agents` 공유** (finding 상세+권고를 담은 자기완결적 Markdown) | 0021 |
| 보안 도구 프로비저닝 (TruffleHog·Betterleaks·Semgrep·Checkov·Trivy·OSV-Scanner·Presidio·Brakeman·SkillSpector) | 0005, 0021 |

---

## 미완 / 후순위

| 항목 | 판정 |
|---|---|
| **Security 4단계 — Attack Surface 맵(5 lane) / Blast Radius 그래프** | ⚠️ **별도 프로젝트급. ADR-0005(인덱싱 없음)를 뒤집어야 한다.** 이것 없이 "100% 패리티"를 주장할 수 없다 |
| ⭐ **CodeRabbit Reports** (코드 접근 없는 요약 제품, 자연어 프롬프트, 이메일·Slack·Discord·Teams) | 🔷 "주간 내 PR 요약"은 1인에게도 가치 있음 |
| Slack / Discord Agent (16p) · Triage 크로스리포 큐(7p) | 🔷 기술적 가능, 1인 가치 낮음 |
| GitLab / Bitbucket / Azure DevOps · VS Code 확장 | ⚠️ 후순위 (Claude Code 플러그인으로 대체) |
| cloudflared named tunnel | 🔷 60초 지연이 답답할 때 |

## ❌ 대상 없음 (멀티테넌트 SaaS 운영 — 1인에 대응 개념 부재)
시트 · 과금/플랜/구독 · 역할/권한/커스텀롤 · 조직/멀티org · 감사로그 · 워크스페이스 API 토큰 · org 리포트·메트릭 · 레이트리밋 관리 · 클라우드 샌드박스 캐싱 · agent minutes/free turns/지출 상한

---

## 리스크

| # | 리스크 | 대응 | 판정 |
|---|---|---|---|
| **R14** | **작업량.** M0~M7이 장기 프로젝트 | M0~M2만으로 실용적. 이후는 필요한 것부터 | 상시 |
| **R15** | CodeRabbit이 계속 움직인다 (2026-09-13 스냅샷) | `llms.txt` diff + **`schema.v2.json` diff**를 주기 확인 | 분기 |
| ~~R16~~ | ~~설정 기본값 불일치~~ | **해소** — 공식 JSON Schema를 정본으로 직접 소비 | 완료 |
| **R17** | **`codegenInstructions` 품질.** 부실하면 Autofix가 전부 실패 | 사람용 설명과 별도 필드로 강제. **없으면 `comment` 폴백** 규칙 준수. 성공률 계측 | M4 |
| **R18** ⭐ | **툴 allow-list 유지보수.** ESLint 플러그인 allow-list 등은 CodeRabbit이 계속 갱신한다 | 리포에 버전 고정 매니페스트로 두고 분기 갱신. allow-list 밖은 **fail-closed 스킵** | M1 |
| **R19** ⭐ | **랭킹 숫자 점수는 문서가 명시적으로 비공개** | 레벨(P0~P3, 밴드)만 인터페이스로 쓰고 내부 점수는 자체 정의 | 상시 |
| R12 | 지연 | **해소 방향** — CodeRabbit 자신이 리뷰 5분+, CLI 7~30분+, simplify 20분. Opus xhigh × 6차원이 열위 아님 | M1 |
| R3 | 쿼터 소모 → 코딩 방해 | `rate_limit` 장애 처리. 선제 예산 설계 없음 | 실사용 |
| R2 | `--bare`가 `-p` 기본값 전환 | 어댑터 1개 격리 | 업스트림 |
| R4 | 인덱스 없는 blast-radius 한계 | M6 회귀 스위트로 측정. Security 4단계 진입 시 재판단 | M6 |

---

## 다음 액션

1. `git init` + 모노레포 스캐폴딩 (13 패키지)
2. **`schema.v2.json`을 설정 파서에 연결** — 손 전사 대신 스키마 소비. M0의 절반
3. **차분 테스트 하네스** — `cr review --show-prompts`로 CodeRabbit 프롬프트 수집
4. diff 정규화 골든 케이스 (rebase / amend / force-push / 공백만 / 파일이동 / 이름변경 / 모드변경)
