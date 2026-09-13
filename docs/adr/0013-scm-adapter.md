# ADR-0013: SCM 어댑터 — GitHub 우선, 사용자 토큰, 3상태 체크

**상태**: Revised 2회 (전수 정독) · 2026-09-13

> **⚠️ 2차 개정 (전수 정독)**
> - **⭐ merge queue 처리 (원안에 없던 동작)**: PR이 머지 큐에 들어가면 GitHub이 **합성 merge-group 커밋**을 만들고 **원 PR의 체크가 그 커밋으로 이어지지 않는다.** CodeRabbit은 그 커밋에 체크를 게시해 **머지 큐가 막히지 않게 하되 리뷰를 재실행하지 않는다.** Veriqo도 `merge_group` 이벤트를 처리해야 required check을 쓸 때 큐를 막지 않는다
> - GitHub App 권한 패리티 기준 — 읽기: Actions·discussions·members·metadata·**merge queues** / 읽기쓰기: **Checks**·code·commit statuses·issues·pull requests. checks 쓰기가 필요한 이유는 **`CodeRabbit` check run 게시**
> - **설정은 리뷰 중인 feature 브랜치에서 읽는다**(base 아님). **fork PR만 target 브랜치 설정**을 쓰고, fork 설명의 guideline 항목은 거부된다 (ADR-0006)
> - suggestion 적용 조건 정밀화: 펜스된 `suggestion` 블록 + diff의 **new 쪽** 실제 라인 앵커 + 유효 range. **삭제된 라인이나 라인 없는 곳은 적용 불가.** 한 코멘트의 여러 suggestion 블록은 **각각 개별 제공**. **최신 스냅샷이어야 커밋 가능**하고 로드~클릭 사이에 푸시가 오면 **conflict로 거부**
> - 레이트리밋 시 CodeRabbit은 **"Review rate limited"라는 통과하는 체크**를 게시한다 — **설계상 통과시켜 보호된 브랜치에서 머지를 막지 않는다.** Veriqo의 3상태 체크에 이 케이스를 추가한다

**초안에서 삭제**: `ScmAdapter` 인터페이스, GitHub App, 사용자 토큰 프라이버시 경계 논거, 봇 명의 트레이드오프, 4종 SCM 확장 계획

> **개정 요약 (개인용)**: **`gh` CLI를 직접 호출한다.** 어댑터 인터페이스를 만들지 않는다 — 구현체가 영구히 1개인 인터페이스는 비용만 낸다.
>
> 삭제:
> - **GitHub App** — ADR-0002 개정으로 웹훅이 옵션이 됐고, 필요하면 리포 웹훅으로 충분하다.
> - **프라이버시 경계 논거** — "Veriqo 서버가 사용자 코드에 접근하면 안 된다"는 3자가 없으므로 무의미. 내 머신, 내 `gh` 토큰.
> - **봇 명의 vs 사용자 명의 고민** — 내 PR에 내 이름으로 달리는 게 맞다.
> - **GitLab 확장 계획** — 쓰지 않는다.
>
> 유지:
> - **Walkthrough upsert** (`reviewKey` 마커) — 재리뷰 시 코멘트가 쌓이지 않게
> - **인라인 코멘트 `finding.id` 마커** + 해결 시 스레드 resolve — 중복 방지의 핵심
> - **`suggestedPatch` → suggestion 블록, 게시 전 `git apply --check` 게이트** — 적용 안 되는 패치는 신뢰를 깎는다
> - **상태 체크 3상태** (`success`/`neutral`/`failure`) — 내 리포 브랜치 보호에 걸 수 있어 여전히 유용
> - **`--dry-run`** — 프롬프트 튜닝 중 PR을 더럽히지 않으려면 필수
> - 게시 실패 시 재시도 큐 (findings는 이미 SQLite에 있다)

## Context

조사 결과 CodeRabbit만 GitHub/GitLab/Bitbucket/Azure DevOps를 전부 네이티브 지원하며, 이게 "가장 많이 채택된 PR 리뷰어"의 근거로 반복 인용된다. Greptile은 GitHub(Cloud+Enterprise Server)와 GitLab(Cloud+Self-Managed), Bugbot은 4종을 지원한다.

Veriqo에 고유한 제약: ADR-0002의 프라이버시 경계 때문에 **Veriqo 서버가 사용자 코드에 접근하지 않는다**. 따라서 diff fetch와 코멘트 게시는 **데몬이 사용자 자격증명으로 직접** 해야 한다.

## Decision

### 어댑터 인터페이스, GitHub 먼저

```ts
interface ScmAdapter {
  readonly id: 'github' | 'gitlab' | 'bitbucket' | 'azure-devops'
  fetchDiff(pr: PrRef): Promise<NormalizedDiff>
  fetchPrMeta(pr: PrRef): Promise<PrMeta>          // 제목·설명·링크된 이슈
  fetchExistingComments(pr: PrRef): Promise<Comment[]>   // 중복 억제용 (ADR-0009)
  upsertWalkthrough(pr: PrRef, body: string): Promise<void>  // 단일 코멘트 갱신
  postInlineComments(pr: PrRef, findings: Finding[]): Promise<void>
  setStatusCheck(pr: PrRef, state: CheckState): Promise<void>
  resolveThread?(commentId: string): Promise<void>
}
```

**v1은 GitHub만 구현한다.** 인터페이스를 먼저 세워 두되 나머지는 수요 확인 후. 4종 동시 지원은 v1에서 잘못된 투자다 — CodeRabbit이 4종을 지원하는 것은 이미 규모가 있기 때문이고, Veriqo는 아직 GitHub에서도 증명하지 못했다.

### 자격증명: 사용자 토큰만

| 경로 | 자격증명 |
|---|---|
| 로컬 CLI / 데몬 | 사용자의 `gh` CLI 토큰(우선) 또는 PAT. **Veriqo 서버로 전송되지 않는다** |
| CI 러너 | 워크플로의 `GITHUB_TOKEN` |
| 릴레이 | 토큰을 보지 않는다. 메타데이터만 중계 |

GitHub App은 **웹훅 수신 목적으로만** 등록한다(ADR-0002의 고정 URL). App 설치 토큰으로 코드를 읽지 않는다. 이 분리가 프라이버시 경계를 유지한다. 사용자에게 이 구조를 명시적으로 문서화한다 — "왜 GitHub App 권한이 이렇게 좁은가"가 신뢰 신호가 된다.

### 산출물 매핑 (ADR-0007의 렌더러)

- **Walkthrough**: PR 상단 **단일 코멘트를 upsert**한다(새로 달지 않음). 마커 주석에 `reviewKey`를 심어 멱등성과 재리뷰 추적에 쓴다(ADR-0003의 CI 경로가 이걸 읽는다).
- **인라인 코멘트**: `finding.id`를 마커로 심어 재리뷰 시 중복을 피하고, 해결된 것은 스레드를 resolve 한다. `suggestedPatch`는 GitHub suggestion 블록으로 렌더 — **게시 전 `git apply --check` 통과 필수**(ADR-0007).
- **상태 체크 3상태** (Bugbot 시맨틱 그대로):
  | 상태 | 조건 |
  |---|---|
  | `success` | 이슈 없음 + 미해결 이전 코멘트 없음 |
  | `neutral` | 이슈 발견, 또는 분석 취소 |
  | `failure` | 미해결 항목에서 실패하도록 설정된 경우 |
  브랜치 보호 규칙에 required check으로 걸 수 있다.
- **dry-run**: `--dry-run`은 분석만 하고 SCM에 어떤 쓰기도 하지 않는다. CI 도입 평가와 API 사용에 필수(Bugbot 차용).

### 레이트리밋 & 실패
- 코멘트 게시는 배치 + 지수 백오프. GitHub 레이트리밋 헤더를 읽어 남은 쿼터를 대시보드에 노출.
- 게시 실패 시 findings는 이미 SQLite에 있다 → 재시도 큐에 넣고 대시보드에 "게시 대기 N건" 표시. 리뷰 결과를 잃지 않는다.

## Consequences

- (+) 프라이버시 경계가 자격증명 수준에서 강제된다. Veriqo가 사용자 코드를 읽을 수 있는 토큰을 애초에 갖지 않는다.
- (+) 좁은 GitHub App 권한이 보안 심사에서 유리하다.
- (+) `finding.id` 마커로 재리뷰 중복 코멘트가 구조적으로 해결된다.
- (+) 어댑터 인터페이스가 있어 GitLab 추가가 수직 작업이 된다.
- (−) 사용자가 자기 토큰을 제공해야 한다 — GitHub App 설치만으로 끝나는 경쟁사보다 온보딩이 한 단계 길다. `gh` CLI 토큰 자동 감지로 마찰을 줄인다.
- (−) 코멘트가 **사용자 계정 명의**로 달린다(봇 명의가 아님). PR 타임라인에서 사람 코멘트와 섞여 보일 수 있다 → 코멘트 본문에 명확한 Veriqo 헤더/푸터를 넣고, 봇 명의를 원하는 팀은 CI 경로(`GITHUB_TOKEN` → github-actions[bot])를 쓰도록 안내한다.
- (−) GitHub 단독 지원은 GitLab 사용 조직을 초기에 포기하는 것이다. 의식적 선택이며 수요 신호로 순서를 정한다.

## Alternatives considered

| 대안 | 기각 이유 |
|---|---|
| GitHub App 설치 토큰으로 코드 읽기 | 편하지만 Veriqo가 사용자 코드 접근 권한을 갖게 된다. 제품의 핵심 주장을 파괴 |
| 4종 SCM 동시 지원 | GitHub에서 증명 전에 4배 표면. CodeRabbit의 강점을 자원 없이 흉내내는 것 |
| 봇 계정으로 게시 | 사용자 토큰 없이 게시하려면 Veriqo가 App 토큰으로 쓰기 권한을 가져야 한다. 프라이버시 경계와 트레이드오프 → CI 경로로 대체 |
| 코멘트 게시 안 함 (SARIF만) | PR 리뷰 제품의 기본 기대치를 못 맞춘다 |

## Revisit if
- GitLab 수요가 유입 문의의 20%를 넘는 경우 → GitLab 어댑터 착수
- 사용자 토큰 명의 코멘트가 실사용에서 문제로 드러나는 경우 → 선택적 봇 명의 경로 설계(권한 트레이드오프 명시)
