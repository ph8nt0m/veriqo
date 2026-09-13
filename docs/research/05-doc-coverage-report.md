# 문서 조사 커버리지 보고

대상: `docs.coderabbit.ai` **261 페이지 / 265,741 단어** (llms.txt 기준, 2026-09-13 스냅샷)

## 커버리지

| 상태 | 페이지 | 비고 |
|---|---|---|
| **원문 정독** | **~200** | 패리티에 영향을 주는 전 영역 |
| 구조 추출만 (제목 + 설정 키) | ~40 | api-reference 21종(OpenAPI 스펙) · platforms 설치 가이드 · guide 튜토리얼 · configuration/example 샘플 YAML · management 과금·역할·조직 페이지 |
| **미열람** | 0 | |

**기계 판독 정본 확보**: `https://www.coderabbit.ai/integrations/schema.v2.json` (draft 2020-12, **329 경로 / 300 property**) → `packages/config/schema/coderabbit-schema.v2.json`에 스냅샷 저장. `cr config validate`가 이 URL을 쓴다.

구조 추출만 한 40페이지의 근거: OpenAPI 스펙은 기계 판독 가능하고 1인 사용에 **대상 자체가 없는** 엔드포인트(시트·역할·조직·감사로그)이며, 설치 가이드와 튜토리얼은 동작 명세를 담지 않는다. 그 페이지들에서 동작이 발견될 때마다(예: GitHub App 권한 목록, merge_group 웹훅 처리, egress IP, Learnings API 레이트리밋) [04-full-doc-read-findings.md](04-full-doc-read-findings.md)에 기록했다.

## 정독으로 잡힌 설계 오류 — 총 25건

> 21건은 문서 정독으로, **추가 4건은 P1 구현 중 스키마 정독으로** 잡혔다 ([research/03](03-coderabbit-config-defaults.md) 상단). 후자는 손 전사를 하지 않기로 한 ADR-0006 결정 덕에 코드에는 영향이 없었다.

### 사실을 잘못 단정한 것 (6건)
| # | 내가 단정한 것 | 실제 |
|---|---|---|
| 1 | "Change Stack 레이어 선정 로직은 문서에 없다" | **문서화되어 있다** — 계약+구현+테스트 한 레이어, "설명할 순서"로 번호, 파일 경계는 증거이지 규칙 아님 |
| 2 | "렌더링 세부(배지 표기)는 실제 출력 캡처로만 얻는다" | **이모지 배지가 문서화되어 있다** — 🔒🩺🗄️🎯🚀📐 + 🔴🟠🟡🔵⚪ |
| 3 | "severity 판정 기준은 공개되지 않았다" | **Security의 severity 조정 알고리즘이 표로 있다** (reachability·exploitability → 하향·상한) |
| 4 | "CodeRabbit은 SARIF를 제공하지 않는다" | **AI Deep Scan이 CSV·JSON·SARIF·PDF로 내보낸다** |
| 5 | "우선순위 산식은 비공개" | **Triage priority 입력 6개 + reasoning 선택 4단계 + Focus lane capacity 산식이 문서화** |
| 6 | "수락률 정의는 없다" | **수락 4가지·비수락 6가지가 명시**되어 있다 |

### 설정 기본값·제약 (7건)
`poem`=false(문서 자체 모순) · `review_details`=false · `abort_on_close`=true · `simplify.enabled`만 false · **`path_instructions` ≤20,000자**(30K/100K 아님) · `automatic_linking_mode`=disabled · **`inheritance` 키 자체 누락**

### 구조를 잘못 이해한 것 (8건)
| # | 내 설계 | 실제 |
|---|---|---|
| 7 | 설정 계층 3단계 | **8단계** + 셀프호스트는 `YAML_CONFIG` 포함 4단계 |
| 8 | 머지 규칙 미정의 | **Objects deep merge / Arrays child-first + `path`·`label`·`name`·`id`·`key`로 dedup / Scalars child 승** |
| 9 | `Finding.severity` critical/high/medium/low | **critical/major/minor/trivial/info/none** |
| 10 | `Finding.category`에 리뷰 차원 이름 | **6개 고정 vocabulary**(functional correctness, security and privacy, …) |
| 11 | `Finding.effort` trivial/small/medium/large | **effort×reward 2×2 매트릭스** |
| 12 | Blast Radius만 | **Architecture Impact가 별개 아티팩트** |
| 13 | PR Findings ≈ Security findings | **PR Findings와 Agent Findings는 별개 집합** |
| 14 | 4축 전부 필터 가능 | **severity 하나만 필터, 나머지 3축은 읽는 라벨** |

## 원안에 아예 없던 동작 — 반드시 추가할 것

1. **툴은 이미 CI에서 돌고 있으면 스킵한다** — 거의 모든 툴 페이지의 공통 스킵 조건. 중복 findings의 최대 원천
2. **툴별 플러그인 allow-list + fail-closed 스킵** — ESLint는 설치 전에 설정을 스캔해 allow-list 밖 플러그인이 있으면 스킵, RuboCop은 `inherit_from`/`inherit_gem`이면 스킵, Pylint는 `init-hook`/`load-plugins`면 스킵, golangci-lint는 설정 버전이 unsafe면 0을 반환하고 fail-closed
3. **툴별 profile 룰 매핑** — chill/assertive가 툴마다 구체적 룰셋을 바꾼다(PHPCS는 chill에서 완전 스킵, PHPStan level 3↔8, Trivy severity 필터 등)
4. **설정은 리뷰 중인 feature 브랜치에서 읽는다** (fork PR만 target 브랜치)
5. **리뷰 이벤트 = 푸시**(커밋이 아니다). force-push·rebase·reopen·draft→ready·웹UI 편집·`Update branch` 버튼이 각각 1회
6. **superseded review** — 리뷰 실행 중 새 푸시가 오면 결과가 PR에 도달하지 않는다. 5분 이하 간격 3회 이상이면 클러스터로 플래그
7. **Files/review 한도 150(Essentials)·300(Team+)**, path filter 제외 후 계산. 300 초과는 지원하지 않음
8. **`codegenInstructions`** — CLI `--agent` 출력의 필드명. 에이전트 수정에는 이것을 쓰고 없을 때만 `comment`로 폴백
9. **`estimated_review_minutes`** — 1~5 점수와 별도로 분 추정치가 존재하고, 그 합이 "Reviewer Time Saved"
10. **CodeRabbit Reports** — 코드 접근 없이 요약만 다루는 별개 제품. 자연어 프롬프트로 리포트 정의, 이메일·Slack·Discord·Teams 전달
11. **명령 2개 누락**: `@veriqo plan`, `@veriqo skip post-merge actions [--name]`
12. **다이어그램 종류 선택** — class/sequence/flowchart/state/ER을 변경 성격에 맞춰 고르고, 그릴 게 없으면 만들지 않는다
13. **summary-only update** — 전체 재리뷰 없이 요약만 재생성(스냅샷 유지 → 링크·앵커 보존)
14. **merge_group 웹훅 처리** — PR이 머지 큐에 들어가면 합성 커밋에 체크를 게시해 큐가 막히지 않게 한다(리뷰 재실행 없이)

## 여전히 문서로 도달 불가한 것 — 그리고 그 해결책

정독 후에도 남는 것은 **리뷰 프롬프트의 실제 문구**와 **랭킹 모델의 숫자 점수**다. 후자는 문서가 명시적으로 비공개라고 말한다("레벨이 인터페이스이고 그 뒤의 숫자는 아니며, 모델이 개선되면서 바뀌기 때문에 의도적으로 문서화하지 않는다").

전자는 **경험적으로 얻을 수 있다**:
- **`cr review --show-prompts`** — "최근 로컬 리뷰에서 저장된 AI 프롬프트를 새 리뷰 없이 출력. `--config` 지시문 튜닝과 **모델이 특정 finding을 왜 플래그했는지 이해**에 유용" (`--agent`와 조합 불가)
- **`coderabbitai/skills` 오픈소스 리포** — 스킬의 `SKILL.md`가 공개돼 있다
- 라이브 PR에 붙여 실제 walkthrough·인라인 코멘트 마크다운 캡처

→ 즉 차분 테스트의 비용이 예상보다 크게 낮다. M0에 `--show-prompts` 수집을 넣는다.

## 참조 문서

- [01-competitive-feature-surface.md](01-competitive-feature-surface.md) — 경쟁사 5사 기능 표면
- [02-coderabbit-parity-matrix.md](02-coderabbit-parity-matrix.md) — 16영역 패리티 대조표
- [03-coderabbit-config-defaults.md](03-coderabbit-config-defaults.md) — 설정 기본값·enum·길이 제약
- [04-full-doc-read-findings.md](04-full-doc-read-findings.md) — **전수 정독 발견 사항 18,200 단어** (본 보고의 근거)
- [../../packages/config/schema/coderabbit-schema.v2.json](../../packages/config/schema/coderabbit-schema.v2.json) — 공식 JSON Schema 스냅샷
