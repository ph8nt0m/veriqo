# ADR-0005: 코드베이스 컨텍스트 — 에이전트 탐색, 사전 인덱싱 없음

**상태**: Revised 2회 (전수 정독) · 2026-09-13

> **⚠️ 2차 개정 (전수 정독) — 툴 계층에 3가지 규칙 추가**
>
> ① **"이미 CI에서 돌고 있으면 스킵"** — 거의 모든 툴 페이지가 *"already running in GitHub Actions, GitLab CI, CircleCI, or Azure Pipelines"*를 스킵 조건으로 명시한다. **중복 findings를 만들지 않기 위한 것으로, 내 설계에 없던 핵심 동작.** CI 설정 파일을 파싱해 감지한다
>
> ② **설정 해석: 프로젝트 설정이 있으면 그대로(as-is), 없으면 profile 기반 설정을 생성.** 툴은 **자기가 이해하는 확장자의 변경 파일이 있을 때만 호출**된다. → 내 2계층 설계와 방향은 같으나 CodeRabbit은 "생성"까지 한다. 프로비저닝 계층이 **툴별 profile 룰 매핑**(전수는 research/04 §tools)을 구현해야 패리티
>
> ③ **보안 정책: 리포가 통제하는 실행 가능 코드를 절대 로드하지 않고, 그런 설정이 있으면 툴 전체를 스킵(fail-closed).** ADR-0010의 공급망 우려에 대한 CodeRabbit의 답이며 Veriqo도 복제해야 한다:
> - **ESLint**: 설치 *전에* 설정을 스캔해 플러그인을 추출하고 **allow-list 밖이 하나라도 있으면 스킵**. allow-list 전체가 문서에 공개돼 있다
> - **RuboCop**: `inherit_from`·`inherit_gem`·unsafe `require`/`plugins` → 스킵. 15개 gem만 허용
> - **Pylint**: `init-hook`·`load-plugins`·`load_plugins` → 스킵
> - **golangci-lint**: 플러그인·allowlist 밖 `linters-settings`·preset 번들 → 스킵. **설정 버전이 "unsafe"면 0을 반환하고 fail-closed**
> - **Oxlint**: 비어있지 않은 `jsPlugins` → 스킵 / **React Doctor**: 실행 가능 설정 파일 미지원 / **Biome**: JS 플러그인·Node 훅·`node_modules` 해석 `extends` 미로드
> - **Vale**: `vale sync` 실행 안 함 / **OpenGrep**: 원격 설정 URL 미지원 + 파일명이 CLI 옵션으로 해석되는 것 방지 / **Trivy**: 리포 통제 `--config`/`--policy`/`--template` 미전달
> → **로컬 실행이라 "프로젝트 툴체인을 그대로 쓴다"는 원안이 이 지점에서 위험하다.** 신뢰하지 않는 리포에서는 CodeRabbit과 동일한 allow-list·fail-closed 정책을 적용해야 한다
>
> ④ **CI/CD Pipeline Analysis**: GitHub Actions는 **GitHub Checks 경유**, GitLab은 파이프라인 API(**GitLab Advanced Security SAST/DAST 포함**), CircleCI·Jenkins는 연결 필요(**Jenkins는 PR head 커밋과 정확히 일치하는 빌드만**, JSON API). 초대형 로그는 **1 MiB 초과 시 마지막 완전 라인 세그먼트만** 분석하고 표시 텍스트는 65,535자 상한. **출력 전 시크릿 redaction 실행**


**개정**: 정적분석 정책이 CodeRabbit 패리티와 충돌했다. CodeRabbit은 **60+ 도구를 번들하고 전부 기본 활성**이며, `tools.*`에 도구별 설정 키(약 130개)를 노출한다. "프로젝트에 설치된 것만 호출, Veriqo는 린터를 설치하지 않는다"는 원안으로는 CodeRabbit이 잡는 것을 못 잡는다.

> **2계층 구조로 변경**
> 1. **프로젝트 툴체인 우선** — 설치돼 있으면 프로젝트의 정확한 버전·설정·suppression으로 실행. **CodeRabbit이 구조적으로 못 하는 정확도 우위를 유지한다** (클라우드는 자기 기본 설정으로 돌려 프로젝트가 이미 끈 룰을 다시 켠다)
> 2. **툴 프로비저닝 계층** — 없으면 버전 고정 매니페스트로 온디맨드 설치. 대부분 단일 바이너리이거나 `npx`/`uvx`/`go run`으로 실행 가능. 캐시는 `~/.local/share/veriqo/tools/`. `tools.<name>.enabled`로 개별 제어
>
> 패리티 대상 도구 (카테고리별):
> - 다목적: ast-grep, OpenGrep, Semgrep
> - 보안: Betterleaks, SkillSpector, TruffleHog, Presidio(PII), OSV-Scanner, Brakeman
> - 언어 39종: ESLint, Biome, Oxlint, React Doctor, Ruff, Pylint, Flake8, golangci-lint, Clippy, RuboCop, SwiftLint, PHPStan, PHPMD, PHPCS, PMD, detekt, Clang-Tidy, Cppcheck, Verilator, Infer, Luacheck, ShellCheck, Blinter, Fortitude, Regal, PSScriptAnalyzer, smarty-lint, SQLFluff, Squawk, Prisma Lint, Stylelint, HTMLHint, ember-template-lint, YAMLlint, Dotenv Linter, Buf, oasdiff, checkmake, Shopify Theme Check
> - IaC: Checkov, Trivy, TFLint, Hadolint
> - CI/CD: actionlint, zizmor, CircleCI, GitHub Checks, **CI/CD Pipeline Analysis**
> - 문서·산문: markdownlint, LanguageTool(30+ 언어), Vale
>
> 세부 설정도 패리티: `languagetool.{enabled_rules, disabled_rules, enabled_categories, disabled_categories, enabled_only, level}`, `phpstan.level`, `fbinfer.enable_java`, `config_file`을 받는 것들(swiftlint/golangci-lint/detekt/eslint/pmd/semgrep/sqlfluff), **`ast-grep.{rule_dirs, util_dirs, essential_rules, packages}`** (커스텀 AST 룰 — atomic/relational/composite, 로컬·글로벌 유틸 룰).
>
> **CI/CD Pipeline Analysis**: CI 실패 로그를 읽어 관련 라인에 인라인 수정 제안. `gh run view --log`로 로컬 구현 가능.
>
> **유지되는 것**: 코드베이스 인덱싱은 여전히 하지 않는다(에이전트 탐색). 단 ADR-0021 4단계(Attack Surface / Blast Radius 그래프)에 진입하면 이 ADR을 supersede하는 새 ADR이 필요하다 — 상시 최신 컴포넌트 그래프는 영속 인덱스를 요구한다.

## Context

조사 결과 컨텍스트 전략이 가장 큰 아키텍처 분기였다. Greptile은 "코드베이스 전체 그래프 — 모든 함수·클래스·의존성"을 사전 구축하고, 이게 시드 버그 탐지율 82%의 근거이자 클라우드 인프라 비용의 대부분이다. CodeRabbit은 다중 모델 + 정적분석 병렬, Qodo는 "변경 라인이 아니라 전체 리포지토리" 분석을 주장한다. Bugbot은 diff 중심으로 스코프를 좁혀 정밀도를 택했다.

클라우드 서비스에게 사전 인덱싱은 불가피하다 — 리뷰 시점에 코드베이스가 자기 디스크에 없으니 미리 빨아들여 인덱스로 들고 있어야 한다. **Veriqo는 사용자 디스크에서 돈다.** 코드베이스가 이미 로컬 파일시스템에 있고, Claude Code의 `Read`/`Grep`/`Glob`/`Bash`가 이미 붙어 있다.

## Decision

**사전 인덱싱을 하지 않는다. 에이전트가 리뷰 시점에 필요한 것만 탐색한다.**

### 컨텍스트 팩 (Stage 0에서 구성, 리뷰어에게 주입)

| 항목 | 획득 방법 |
|---|---|
| 정규화된 diff | `git diff` — 항상 포함 |
| 변경 파일 전문 | 파일이 예산 내면 전문, 아니면 변경 hunk ± 컨텍스트 |
| 호출자/피호출자 | 에이전트가 `Grep`으로 심볼 역참조. 사전 그래프 없음 |
| 프로젝트 룰 | `.veriqo/` + 흡수한 기존 룰 파일 (ADR-0006) |
| 참조 문서 | `.veriqo/files.json`이 지정한 아키텍처·스키마·API 스펙 경로 |
| 린터 결과 | 프로젝트에 설치된 툴체인 실행 결과 (아래) |
| PR 메타 | 제목·설명·링크된 이슈·**기존 PR 코멘트**(중복 억제용) |

리뷰어 서브에이전트는 `Read`/`Grep`/`Glob`을 **읽기 전용으로** 받아(ADR-0010) 부족한 컨텍스트를 스스로 당겨온다. "이 함수의 호출자를 모르겠으면 grep해서 확인하라"가 인덱스를 대체한다.

### 정적분석: 프로젝트의 툴체인을 그대로 호출

CodeRabbit은 60+ 린터를 자기 인프라에 설치·버전관리한다(ruff, eslint, rubocop, clippy, golangci-lint, semgrep, gitleaks, trivy, actionlint, sqlfluff, squawk...). Veriqo는 **레포에 이미 있는 것을 감지해 실행**한다.

```
탐지: package.json scripts / .eslintrc / ruff.toml / .golangci.yml / Makefile 등
실행: 프로젝트 자신의 명령어 (npm run lint, ruff check, golangci-lint run ...)
주입: 변경 라인에 해당하는 진단만 필터링해 리뷰어 컨텍스트로
```

이점: 프로젝트의 **정확한 버전·설정·플러그인·룰 억제(suppression)** 가 그대로 반영된다. 클라우드 서비스가 구조적으로 못 하는 것이다(그쪽은 자기 기본 설정으로 돌려서 프로젝트가 이미 끈 룰을 다시 켠다 — 노이즈의 큰 원천).

설치되지 않은 도구는 실행하지 않는다. Veriqo가 린터를 설치하지 않는다. `semgrep`/`gitleaks`처럼 있으면 유용한 것은 **감지 시 사용, 없으면 안내만**.

### 하지 않는 것
- 벡터 임베딩 / 시맨틱 검색 인덱스
- 심볼 그래프 사전 구축
- 리포지토리 동기화 / 재인덱싱 파이프라인
- LSP 상시 구동 (필요 시 온디맨드 검토, v1 제외)

## Consequences

- (+) 인프라가 통째로 사라진다: 벡터DB 없음, 인덱스 스토리지 없음, 동기화 잡 없음, 재인덱싱 비용 없음, 첫 리뷰 전 대기 시간 없음.
- (+) 항상 최신이다. 인덱스 stale 문제가 정의상 존재하지 않는다.
- (+) 모노레포·대형 리포에서 인덱싱 비용이 폭발하는 문제를 겪지 않는다.
- (+) 린터 결과가 프로젝트 설정과 100% 일치 → 노이즈 원천 하나 제거.
- (−) 탐색이 컨텍스트 토큰을 소모한다. 인덱스 조회가 O(1)인 것을 grep 왕복으로 한다. → 컨텍스트 팩에서 확실히 필요한 것은 미리 넣어 왕복을 줄인다.
- (−) 에이전트가 탐색을 게을리하면 탐지율이 떨어진다. 차원별 프롬프트에 "호출자를 확인하지 않고 blast-radius를 판정하지 말 것" 같은 탐색 의무를 명시한다.
- (−) 크로스 리포 컨텍스트(Greptile `context.repos`, CodeRabbit `linked_repositories`)는 로컬에 해당 리포가 체크아웃돼 있어야 한다. `.veriqo/config.json`의 `relatedRepoPaths`로 로컬 경로를 받는다.
- (−) 아주 큰 diff에서 "전체 리포 맥락"이 필요한 판단은 인덱스 보유 경쟁사보다 약할 수 있다. 측정 후 대응(아래).

## Alternatives considered

| 대안 | 기각 이유 |
|---|---|
| Greptile식 전체 심볼 그래프 사전 구축 | 로컬에서 인덱싱 비용을 사용자 머신에 전가한다. 첫 리뷰 전 대기, 재인덱싱, stale 문제를 전부 자체 유발. 로컬의 최대 이점을 스스로 버리는 선택 |
| 임베딩 기반 시맨틱 검색 | grep/glob이 코드 심볼 검색에는 더 정확하다. 임베딩은 자연어 질의에 강하고 식별자 추적에 약하다 |
| 린터 60개 번들 설치 | 설치 용량·버전 충돌·프로젝트 설정 불일치. 클라우드 서비스가 어쩔 수 없이 하는 것을 이유 없이 따라하는 것 |
| LSP 상시 구동 | 언어별 서버 관리 복잡도가 v1 범위를 넘는다. 정확한 참조 추적이 병목으로 측정되면 재검토 |

## Revisit if
- 벤치마크에서 blast-radius / 크로스 모듈 탐지율이 인덱스 보유 경쟁사에 유의미하게 밀리는 경우 → **경량 온디맨드 인덱스**(변경 파일의 1홉 심볼 이웃만, 리뷰 시점 구축, 영속화 없음) 검토
- 탐색 왕복이 지연·토큰의 주 원인으로 측정되는 경우 → 캐시 가능한 심볼 인덱스를 `.veriqo/cache/`에 도입(git SHA로 무효화)
