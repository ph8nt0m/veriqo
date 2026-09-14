# ADR-0016: 채팅 명령어 표면 — `@veriqo` 23개 명령

**상태**: Revised (전수 정독) · 2026-09-13

> **개정 (전수 정독) — 누락된 명령 2개 + 별칭**
> - **`@veriqo plan`** — 이슈에서 온디맨드 Coding Plan 생성 (ADR-0019)
> - **`@veriqo skip post-merge actions [--name "A" --name "B"]`** — 이름 **정확 일치, 대소문자 보존** (ADR-0017의 post_merge_actions)
> - `rate limit` 별칭에 자연어 질의 포함: `@veriqo reviews remaining?`
> - **총 25개 + 별칭.** `rate limit`은 **리뷰를 소모하지 않는다**는 성질이 중요하다 — Veriqo에서는 Claude 구독 한도 조회로 매핑

**근거**: [CodeRabbit 패리티 대조표 §2](../research/02-coderabbit-parity-matrix.md)

## Context

CodeRabbit 문서 전수 조사에서 가장 큰 설계 누락이 드러났다. CodeRabbit의 PR 상호작용 표면은 **23개 명령 + 별칭**이고, Veriqo 설계에는 이 개념이 전혀 없었다. 리뷰를 게시하는 것만 있고, 게시 후 대화로 제어하는 경로가 없었다.

이 표면이 없으면 "리뷰를 다시 돌려", "이 PR은 리뷰하지 마", "왜 이 코멘트가 나왔어", "이거 고쳐줘"를 전부 CLI로 나가서 해야 한다. CodeRabbit 사용자의 일상 조작이 거의 전부 여기 있다.

## Decision

**PR 코멘트/설명을 명령 채널로 삼고, CodeRabbit의 명령 문법·위치 제약·별칭을 그대로 구현한다.** 핸들은 `@veriqo`.

### 명령 라우터

```ts
type CommandSite = 'pr_comment' | 'pr_description' | 'review_thread_reply' | 'veriqo_comment_reply'
type Command = {
  name: string; aliases: string[]; site: CommandSite[]
  handler: (ctx: CommandContext) => Promise<CommandResult>
}
```

**위치 제약은 강제한다** — CodeRabbit이 위치를 구분하는 데는 이유가 있고, 잘못된 위치에 쓰면 안내 메시지를 반환한다.

| 명령 | 위치 | 비고 |
|---|---|---|
| `review` | PR 코멘트 | **증분** 리뷰 |
| `full review` | PR 코멘트 | 전체 재리뷰 |
| `pause` / `resume` | PR 코멘트 | 자동 리뷰 일시정지/재개 |
| `ignore` | **PR 설명** | 영구 비활성. 설명에서 제거하면 재활성 |
| `summary` | **PR 설명** | 명령이 아니라 플레이스홀더 (ADR-0007) |
| `generate docstrings` | PR 코멘트 | |
| `generate unit tests` | PR 코멘트 | |
| `autofix` | PR 코멘트 / **리뷰 스레드 답글** | 스레드 답글이면 **그 스레드만**, PR 대화면 **전체 미해결 스레드**. 별칭 `auto-fix`, `auto fix` |
| `autofix stacked pr` | 동일 | 스택 PR로 |
| `local commit` | **Veriqo 작성 코멘트 답글** | 준비된 변경을 현재 브랜치에 커밋 |
| `fix-ci` / `fix-ci commit` | PR 코멘트 | 별칭 `fix ci`, `fixci`. `commit` 없으면 스택 PR |
| `generate sequence diagram` | PR 코멘트 | |
| `approve` | **PR 최상위 코멘트만** | 스레드 resolve + 승인. `request_changes_workflow` 필요 |
| `resolve` | **PR 최상위 코멘트만** | 전체 resolve |
| `rate limit` | PR 코멘트 | 별칭 `rate-limit`, `limits`, `quota`. **리뷰를 소모하지 않는다** |
| `configuration` | PR 코멘트 | 해석된 설정 + **출처 주석** |
| `generate configuration` | PR 코멘트 | 설정을 `.coderabbit.yaml`로 내보내는 PR |
| `emit path instructions` | PR 코멘트 | 최근 7일 제안 병합 PR. 경로 기준 dedupe, 기존 항목 미변경. 별칭 `emit path-instructions` |
| `generate project vocabulary` | PR 코멘트 | 최대 50개. 별칭 `generate vocabulary`, `generate project vocab` |
| `help` | PR 코멘트 | 명령 레퍼런스 |
| `configuration override` + YAML 펜스 | **PR 설명** | 허용 키 **2개만**: `reviews.review_details`, `knowledge_base.code_guidelines.filePatterns`. 다른 키 있으면 **전체 거부** + PR에 미지원 키 명시 |
| `run <recipe>` | PR 코멘트 | 커스텀 finishing touch (ADR-0018) |
| `run pre-merge checks` | PR 코멘트 | 체크 재실행 (ADR-0017) |
| `evaluate custom pre-merge check --name X --instructions Y [--mode error\|warning]` | PR 코멘트 | 저장 전 테스트 |
| `ignore pre-merge checks` | PR 코멘트 | 실패 체크 무시 |
| `add a learning using <path>` | PR 코멘트 | 파일 → learnings (ADR-0008) |
| `import file <x>.csv as Learnings data` | PR 코멘트 | CSV 임포트 |

### 자연어 처리
`chat.auto_reply`(기본 true)면 `@veriqo` 멘션 없이도 응답한다. 명령에 매칭되지 않는 자연어는 코드베이스 질의로 처리하고, 학습 생성/수정/삭제 요청을 인식한다(ADR-0008).

`chat.art`(ASCII/이모지 아트), `chat.allow_non_org_members`도 키로 수용한다(1인이므로 후자는 무동작).

### 트리거 경로
- **폴링 모드**(ADR-0002 기본): 60초 주기에 PR 코멘트 조회를 포함. 새 명령을 발견하면 처리
- **터널 모드**: `issue_comment` / `pull_request_review_comment` 웹훅으로 즉시 처리
- 멱등성: 처리한 `comment_id`를 SQLite에 기록. 재처리 금지

### CLI 동형
모든 명령은 CLI에도 있다 — `veriqo pr <n> review`, `veriqo pr <n> autofix --stacked` 등. 명령 핸들러는 진입 경로에 독립적인 순수 함수다(ADR-0003 원칙).

## Consequences

- (+) CodeRabbit 사용자가 근육 기억 그대로 쓸 수 있다. 핸들만 다르다.
- (+) 명령 핸들러가 곧 기능 목록이 되어 패리티 진척도를 세기 쉽다.
- (+) `rate limit`이 Claude 구독 한도 조회로 자연스럽게 매핑된다.
- (−) 23개 × 위치 제약 × 별칭이면 파서 테스트 매트릭스가 크다. 명령 정의를 선언적 테이블로 두고 테이블 기반 테스트로 커버한다.
- (−) 폴링 모드에서 명령 반응이 최대 60초 지연된다. 명령은 사람이 기다리는 상호작용이라 리뷰보다 체감이 나쁘다 → 명령 감지는 별도 짧은 주기(15초) 또는 터널 모드 권장.
- (−) `configuration override`의 "허용 키 2개 외에는 전체 거부" 같은 비직관적 규칙까지 복제해야 패리티다. 문서에 명시된 대로 구현한다.

## Alternatives considered

| 대안 | 기각 이유 |
|---|---|
| CLI 전용 (PR 명령 없음) | CodeRabbit 일상 조작의 대부분이 PR 코멘트에 있다. 패리티 불가 |
| 명령 일부만 구현 | `emit path instructions`, `generate project vocabulary` 같은 것도 실제 기능이다. 100% 패리티 요구에 반함 |
| 위치 제약 무시 (아무 데서나 허용) | `ignore`가 코멘트에서 동작하면 의미가 달라진다(영구 vs 일회). CodeRabbit이 설명으로 제한한 이유가 있다 |

---

## 구현 기록 (2026-09-14, P12)

### 자리는 하나가 아닐 수 있다

이 ADR 은 `CommandSite` 를 4개 열거형으로 정의했고 그것은 맞다. 하지만 **한
코멘트가 두 자리를 겸할 수 있다**는 것이 빠져 있었다.

우리 리뷰 코멘트에 달린 답글은 `veriqo_comment_reply` 이면서 동시에
`review_thread_reply` 다. 하나만 고르면 `local commit`(우리 코멘트 답글 전용)과
`autofix`(스레드 답글 허용)가 **같은 자리에서 둘 다 되지는 못한다.**

→ 가장 구체적인 자리를 고르고, 겸하는 자리를 `alsoAllow` 로 함께 넘긴다.

### 멱등성 키는 숫자만으로 부족하다

"처리한 `comment_id` 를 SQLite 에 기록한다"고 썼는데, GitHub 의 **issue comment
와 review comment 는 id 공간이 다르다.** 숫자만 키로 쓰면 issue 500 을 처리했다는
이유로 review 500 을 건너뛴다 — 명령이 삼켜지는, 가장 나쁜 실패 양식이다.

→ 키는 `(kind, comment_id)` 다.

### 기록과 응답의 순서

**응답을 보낸 뒤에 기록한다.** 먼저 기록하고 응답에서 죽으면 사용자는 명령이
삼켜진 것으로 본다. 반대 순서면 최악이라도 응답이 두 번 갈 뿐이다 — 둘 중
어느 쪽으로 실패할지 고르는 문제이고, 후자가 낫다.

**응답이 실패해도 기록은 남긴다.** 아니면 같은 명령이 다음 회차에 다시 돈다.

**우리에게 온 것이 아니면 기록하지 않는다.** 나중에 편집되어 명령이 될 수 있고,
미리 기록하면 그때 처리하지 못한다.

### 봇 로그인은 물어봐서 안다

우리 코멘트를 걸러내려면 우리 로그인을 알아야 한다. 설정 키로 받지 않고
`gh api user` 로 물어본다 — 사용자가 직접 적게 하면 틀리게 적고, **틀리면 우리
코멘트에 우리가 반응해 무한 루프가 된다.** 알아내지 못하면 명령 감지를 끄고
그 사실을 알린다 (fail-closed).

### 없는 기능은 없다고 말한다

25개 중 17개는 P13~P16 이 와야 동작한다. 받아 놓고 아무 일도 하지 않으면
사용자는 도구가 고장 났다고 생각한다. 테이블의 `needs` 필드가 "아직 없고 언제
온다"를 `help` 출력과 응답에 함께 싣는다.

파싱·위치 검사·별칭은 **지금 전부 동작한다.** 기능이 붙을 때 파서를 다시 손대지
않고 `needs` 를 지우고 핸들러를 주입하면 된다.

### `rate limit` 이 돌려줄 것이 없다

이 ADR 은 "`rate limit` 이 Claude 구독 한도 조회로 자연스럽게 매핑된다"고
썼지만, 구독제는 **남은 리뷰 수를 수치로 노출하지 않는다.**

→ 모른다고 쓴다. `0` 도 `무제한` 도 거짓이다. 대신 한도에 걸리면 리뷰가
`rate_limited` 로 끝나고 그 사실이 런 목록에 남는다는 것을 알린다.
