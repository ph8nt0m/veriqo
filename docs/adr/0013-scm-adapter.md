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
- ~~사용자 토큰 명의 코멘트가 실사용에서 문제로 드러나는 경우~~ → **발동했다 (2026-09-17)**

---

## 개정 (2026-09-17): 선택적 GitHub App 명의

조직 감시를 켜자 위 Revisit 조건이 발동했다. 워크스루·인라인 코멘트·상태
체크가 전부 사용자 계정(`ph8nt0m`)으로 올라갔고, 동료가 보면 **사람이 직접
쓴 지적으로 읽는다.** 인라인 코멘트에는 Veriqo 표시조차 없었다.

### 무엇을 포기했나

**Veriqo 가 쓰기 권한이 있는 토큰을 만진다.** 이전에는 안 만졌다. 이것이
이 개정의 실제 비용이고, 숨기지 않는다.

### 권한

Pull requests(rw) · Issues(rw) · Commit statuses(w) · **Contents(r)** · Metadata(r).

#### `Contents: read` 를 왜 주나

처음에는 주지 말자고 적었다. "Veriqo 가 코드를 읽을 수 있는 토큰을 갖지
않는다"를 지키려는 것이었는데, **그 논거는 이 ADR 이 이미 기각한 것이다.**
초안 삭제 목록에 이렇게 적혀 있다:

> **프라이버시 경계 논거** — "Veriqo 서버가 사용자 코드에 접근하면 안 된다"는
> 3자가 없으므로 무의미. 내 머신, 내 `gh` 토큰.

3자가 없다. 같은 머신이 이미 리포를 통째로 클론해 두고 있다. 그 상태에서
App 토큰만 코드를 못 읽게 막는 것은 **구분을 위한 구분**이고, 실제로는 기능만
잃는다.

두 기능이 이 권한을 요구한다:

| 기능 | 호출 | 없으면 |
|---|---|---|
| 리뷰어 제안 — 최근 기여자 | `GET /repos/{o}/{r}/commits` | 근거 하나가 빠진다 |
| **머지 큐 처리** | `GET /repos/{o}/{r}/git/matching-refs/…` | **큐가 선다** |

머지 큐 쪽이 특히 나쁘다. required check 을 쓰는데 합성 커밋에 체크를 못 달면
큐가 영원히 막히는데, 권한이 없으면 그 코드가 조용히 아무것도 하지 않는다.

### 자격증명 취급

- 개인키는 **사용자가 지정한 경로에서 읽기만** 한다. 복사·이동하지 않는다
- 설치 토큰은 **메모리에만** 둔다. 디스크에 쓰지 않는다 (1시간짜리를 영속화할
  이유가 없고, 캐시 파일은 새 공격면이다)
- 토큰은 인자가 아니라 **환경변수로** `gh` 에 넘긴다 — 인자는 `ps` 에 보인다
- 오류 본문은 `maskCredentials` 를 통과시킨다. **한 번 샌 토큰은 회수할 수 없다**

### 켜는 방법

셋을 다 주면 켜진다. 하나라도 빠지면 **예전처럼 사용자 명의로 올라간다** —
반만 설정된 상태로 돌지 않는다.

```
VERIQO_APP_ID=<App ID>
VERIQO_APP_INSTALLATION_ID=<설치 ID>
VERIQO_APP_PRIVATE_KEY=<개인키 .pem 경로>
```

켜져 있으면 게시 전에 `GitHub App 명의로 게시한다` 를 로그에 남긴다. 조용히
바뀌면 봇 명의로 올라간다고 믿는 채 사용자 명의로 나가게 된다.

---

## 조직 모드 (2026-09-14)

이 ADR 은 "GitHub 직결, `gh` CLI 재사용"을 정했고 그것은 그대로다. **범위가
리포 하나라는 가정**이 빠져 있었다 — `veriqo watch` 는 로컬 원격에서 owner/repo
를 얻으므로 조직 전체를 볼 수 없었다.

`veriqo watch --org <조직>` 을 추가한다. acme 에서 실측: 리포 10개 ·
열린 PR 26개 · 리뷰 대상 20개 · 봇 게이트 6개 · 실패 0.

### 발견은 한 번에

리포마다 `gh pr list` 를 부르지 않고 **GraphQL search 한 번**으로 조직의 모든
PR 을 가져온다. 리포 10개면 폴링마다 10번이고, 조직이 커지면 레이트리밋에
먼저 닿는다.

게이팅에 필요한 필드(draft·라벨·작성자·base)를 **같은 호출에** 담는다. 나눠
가져오면 폴링 한 회차 안에서 PR 이 바뀌어 판단이 섞인다.

`type: ISSUE` 검색은 이슈도 돌려주므로 PR 필드가 없는 노드를 버린다. 봇은
`__typename: 'Bot'` 으로 알아본다 — 로그인 이름 추측보다 정확하고, 게이팅이
`[bot]` 접미어를 보므로 없으면 붙여 준다.

아카이브된 리포를 뺀다. 읽기 전용이라 게시가 실패하고, 목록에 남으면 매번
클론 대상으로 잡힌다.

### 클론은 우리가 관리한다

리뷰어가 `Read`·`Grep`·`Glob` 으로 파일을 읽으므로 코드가 로컬에 있어야 한다.
diff 만 주면 "판단에 파일을 더 봐야 하면 읽어라"는 지시가 무의미해진다.

**사용자에게 10개를 직접 클론하게 하지 않는다.** 새 리포는 계속 생기고,
그때마다 손이 가면 조직 모드가 성립하지 않는다.

`gh repo clone --filter=blob:none` 을 쓴다 — **토큰을 우리가 구성하지 않는다.**
비공개 리포의 자격증명은 `gh` 가 자기 인증으로 처리한다. 이 ADR 의 "토큰을
읽거나 저장하지 않는다"가 조직 모드에서도 유지된다.

세 가지를 지킨다:
- **detached HEAD 로 둔다.** 브랜치를 만들면 다음 PR 에서 이름이 충돌하고,
  사용자가 이 클론을 열었을 때 우리 브랜치가 남는다
- head 와 base 를 **한 fetch 로** 받는다. 두 번 부르면 그 사이 base 가 움직여
  merge-base 가 어긋난다
- 스코프는 `origin/<base>` 를 쓴다. 관리 클론의 로컬 브랜치는 낡아서
  merge-base 가 뒤로 가고, 그러면 diff 에 남의 커밋이 섞인다

기존 클론이 그 경로에 있으면 **리셋하지 않는다.** 사용자가 같은 경로를 쓰고
있을 수 있다.

### 회차 한도

조직이 크면 첫 회차에 26개가 한꺼번에 돌아 쿼터를 다 태운다. 기본 5개씩 돌고
나머지는 다음 회차로 넘어간다.

게이팅은 **싼 것부터**다. draft·봇·작성자는 클론 없이 판단해 불필요한 클론을
막고, 라벨·브랜치 게이팅은 리포의 자기 `.coderabbit.yaml` 로 클론 뒤에 다시
본다 — **조직 하나의 설정을 전부에 적용하지 않는다.** 그러면 리포별
`path_instructions` 가 무의미해진다.

명령 감지는 **클론하지 않는다.** GitHub API 만 쓰므로 코드가 필요 없고, 명령
하나 때문에 리포를 클론하면 첫 회차가 몇 분 걸린다.

### 남은 제약

한 리포에서 **PR 을 하나씩** 처리한다. head 를 체크아웃하므로 같은 클론에서
두 PR 을 동시에 리뷰할 수 없다. 리포가 다르면 클론이 다르므로 병렬이 가능하다.
필요해지면 `git worktree` 로 풀 수 있고, 그전에는 복잡도를 더하지 않는다.

### 인라인 앵커 검증 (2026-09-14)

배치 리뷰의 대가를 실측으로 치렀다. `acme-infra#10` 에서 인라인 게시가
**HTTP 422 로 통째로 실패**했고, 정상 지적 3개까지 함께 사라졌다.

원인은 `docs/ci-runners.md:169-187` 하나였다:
- hunk 는 **170-179** 와 **183-190** 인데 시작 줄 **169 가 diff 밖**이다
- 범위가 **두 hunk 를 가로지른다** (180-182 가 비어 있다)

GitHub 은 둘 다 거부한다. "리뷰 하나로 묶어 보낸다"는 결정(레이트리밋·부분
실패 방지)은 그대로 옳지만, **묶는 쪽은 보내기 전에 검증해야 한다** — 서버가
거부하게 두면 전부 잃고 무엇이 문제였는지도 모른다.

→ `buildAnchorIndex` 가 diff 에서 **hunk 단위로** 앵커 가능 구간을 뽑고,
`resolveAnchor` 가 각 finding 을 그 안으로 맞춘다.

**고칠 수 있으면 고친다.** 범위가 hunk 를 넘치면 좁히고, 아예 밖이면 거부한다 —
지적 자체는 유효하고 위치만 어긋난 경우가 대부분이다. 실제로 `169-187` 은
`183-187` 로 좁혀져 게시됐다.

거부한 것은 **`anchorSkipped` 로 보고한다.** 워크스루에는 남아 있다는 것도
함께 알린다 — 조용히 버리면 지적이 사라진 것처럼 보인다.

파일 전체를 하나의 구간으로 접지 않는다. 그러면 hunk 사이 간격을 가로지르는
범위를 걸러낼 수 없다.
