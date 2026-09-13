# ADR-0003: 4경로 트리거 매트릭스 + patch ID 중복 제거

**상태**: Revised 2회 (전수 정독) · 2026-09-13

> **⚠️ 2차 개정 (전수 정독) — 리뷰 이벤트 회계**
> - **CodeRabbit은 커밋이 아니라 푸시를 리뷰한다.** 함께 푸시된 3커밋 = 1 이벤트, 하나씩 푸시하면 3 이벤트. 1회를 소모하는 액션: PR 열림 / draft→ready / working 브랜치 푸시 / **force-push** / **rebase** / **reopen** / **GitHub 웹 UI 파일 편집** / **`Update branch`·`Resolve conflicts` 버튼**(둘 다 새 커밋을 쓴다) / `review`·`full review` 명령. 소모하지 않는 것: 푸시 안 한 커밋 / **열린 PR이 없는 브랜치 푸시** / 필터로 제외된 PR / 챗
> - **→ Veriqo의 `patchId` 멱등성이 여기서 CodeRabbit보다 낫다.** rebase·force-push가 같은 diff면 재리뷰하지 않는다. 이 우위를 문서화하고 유지한다
> - **⭐ superseded review**: "CodeRabbit은 브랜치의 head를 리뷰한다. 리뷰 실행 중 새 푸시가 랜딩하면 그 리뷰는 superseded되고 결과가 PR에 도달하지 않는다." **대부분 프로젝트에서 리뷰는 5분 이상** 걸린다. → Veriqo도 같은 상황을 처리해야 한다: 실행 중 리뷰의 head가 바뀌면 **취소하고 새 patchId로 재시작**하되, 진행 중 리뷰를 조용히 버리지 않고 대시보드에 표시한다. **5분 이하 간격 3회 이상 푸시 클러스터**를 감지해 사용자에게 알린다(CodeRabbit의 `Since previous` 컬럼과 동일)
> - **파일 한도**: CodeRabbit은 **Essentials 150 / Team+ 300**이고 **path filter 제외 후** 계산하며 **300 초과는 지원하지 않는다** → `fileChangeLimit` 기본 300
> - **공개 리포 중 별 10개 미만은 수동 트리거만** 허용(참고)

**초안에서 삭제**: CI 러너 모드(머지 게이트 강제·ToS 회피 목적 소멸), 릴레이 pull 경로

> **개정 요약 (개인용)**: 트리거는 **3경로**다.
> 1. **로컬 CLI / git hook** (푸시 전) — 최우선, 유지
> 2. **폴링 / 터널** (PR 자동) — 초안의 "릴레이 pull"이 ADR-0002 개정으로 폴링이 됨
> 3. **Claude Code 플러그인** (`/veriqo:review`) — 유지
>
> CI 러너 모드는 v1에서 제거한다. 초안의 근거 세 가지(머신 오프라인 대응, 구독 ToS 회피, 팀 전체 강제) 중 뒤 두 개가 소멸했고, 첫 번째는 ADR-0002의 폴링 캐치업이 해결한다.
>
> `reviewKey` 멱등성과 diff 정규화 골든 테스트는 **그대로 유지한다** — 경로 3개를 동시에 켜면 여전히 중복이 나고, 이게 M0의 유일한 진짜 난제다. CI 경로가 없어졌으므로 "커밋 상태 마커로 reviewKey 조회" 요구사항은 삭제한다.

## Context

ADR-0002가 웹훅 경로를 열었지만, 리뷰가 필요한 순간은 PR 생성만이 아니다. 조사 결과 로컬 실행만 가능한 트리거(미커밋 변경, 푸시 전 게이트)가 경쟁사에 없는 영역이고, 반대로 "개발자 머신이 꺼져 있으면 리뷰 안 됨"은 로컬의 구조적 약점이다. 여러 경로를 동시에 켜면 같은 diff를 2~3번 리뷰해 비용과 노이즈가 배가된다.

Cursor Bugbot이 이 문제를 풀어둔 방식이 참고가 된다 — in-agent `/review-bugbot`은 **patch ID 매칭으로 원격 SCM 리뷰와 동기화**하여, 동일 diff가 GitHub에 올라오면 원격 Bugbot이 인식하고 중복 분석을 스킵한다.

## Decision

**4개 트리거 경로를 모두 제공하고, 단일 멱등성 키로 중복을 제거한다.**

| # | 경로 | 시점 | 프로바이더 | 릴레이 의존 |
|---|---|---|---|---|
| 1 | **로컬 CLI / git hook** | 커밋·푸시 전 | `local-claude-code` | 없음 |
| 2 | **릴레이 pull (자동 PR 리뷰)** | PR 생성·업데이트 | `local-claude-code` | ADR-0002 |
| 3 | **CI 러너 모드** | PR CI 잡 | `anthropic-api` | 없음 |
| 4 | **Claude Code 플러그인** | 사용자 세션 내 | 세션 자체 | 없음 |

### 1. 로컬 CLI / git hook — MVP 1순위
```
veriqo review                    # 추적 중 변경 (커밋된 것 + staged + 추적 파일 unstaged)
veriqo review --staged           # staged만
veriqo review --include-untracked
veriqo review --base main        # base 대비 브랜치 전체
veriqo review --pr 123           # 특정 PR
veriqo review --dry-run          # 분석하되 게시하지 않음 (Bugbot 차용)
```
`veriqo install-hook`으로 `pre-push` 훅 설치. 훅은 기본 **비차단**(리뷰 결과를 보여주고 푸시는 진행), `--blocking`으로 severity 임계 초과 시 차단. 경쟁사가 접근 못 하는 유일한 영역이므로 여기 UX에 가장 투자한다.

### 2. 릴레이 pull — 자동 PR 리뷰
ADR-0002 경로. 데몬이 이벤트를 받아 리뷰 → 사용자 토큰으로 게시.

### 3. CI 러너 모드
`veriqo ci` — 동일 엔진을 GitHub Actions에서 API 키로 실행. 데몬·릴레이 불필요. 세 가지를 동시에 해결한다: 머신 오프라인 문제, 구독 ToS 회색지대 회피, 팀 전체 강제 적용(머지 게이트).

### 4. Claude Code 플러그인
`/veriqo:review` 슬래시 커맨드로 배포. CodeRabbit이 "직접 CLI 호출보다 권장되는 방식"으로 채택한 형태이며 배포 마찰이 가장 낮다. 리뷰 결과의 수정이 같은 세션에서 이어진다(ADR-0004).

### 멱등성 키 (핵심)

```ts
// diff 내용의 정규화 해시. 커밋 SHA가 아니다 — rebase·amend·force-push에도 동일 diff면 같은 키.
patchId = sha256(normalizedUnifiedDiff(baseTree, headTree, pathFilters))
reviewKey = `${repoId}:${patchId}:${configHash}:${rulesHash}:${engineVersion}`
```

- `reviewKey`가 이미 완료 상태로 SQLite에 있으면 **리뷰를 실행하지 않고 기존 findings를 재사용**한다.
- 경로 1(푸시 전 로컬)에서 리뷰한 diff가 경로 2(PR 생성)로 올라오면 같은 `reviewKey` → 재분석 스킵, 로컬 findings를 PR에 게시.
- `configHash`/`rulesHash`/`engineVersion`을 키에 포함해 룰이 바뀌면 재리뷰된다.
- 경로 3(CI)은 로컬 SQLite에 접근할 수 없다 → 커밋 상태(commit status) 또는 PR 코멘트에 심어둔 `reviewKey` 마커를 조회해 판정한다.

### 게이팅 (조사에서 확인된 필수 필터, ADR-0006의 설정으로 노출)
`triggerOnUpdates`, `triggerOnDrafts`, 라벨 include/exclude(`!` 부정), 작성자 include/exclude, 브랜치 include/exclude, 제목 키워드, `fileChangeLimit`, `autoPauseAfterReviewedCommits`(N커밋 후 일시정지), PR 닫힘 시 진행 중 리뷰 중단. 전부 글로브(`*`, `**`, `?`, `{a,b}`) 지원, 대소문자 무시.

**증분 리뷰가 기본값**이다 — 이전 리뷰 이후 변경분만. 전체 재리뷰는 명시적 옵션.

## Consequences

- (+) 로컬의 약점(오프라인)이 경로 3으로 메워지고, 강점(푸시 전 리뷰)이 경로 1로 살아난다.
- (+) 멱등성 키가 있으면 4경로를 동시에 켜도 diff당 리뷰는 1회다. 비용·노이즈·중복 코멘트가 모두 해결된다.
- (+) `reviewKey`에 룰 해시가 들어가므로 "룰을 고쳤는데 왜 재리뷰 안 되냐"는 버그 유형이 원천 차단된다.
- (−) 경로가 4개면 테스트 매트릭스가 4배다. 엔진을 경로에 독립적인 순수 함수(`ReviewTask → Finding[]`)로 유지하고, 경로는 어댑터로만 둔다.
- (−) diff 정규화 함수가 멱등성의 전부다. 여기 버그는 조용히 재리뷰 누락 또는 중복을 만든다 → 골든 테스트 스위트 필수(rebase/amend/force-push/공백변경/파일이동 케이스).

## Alternatives considered

| 대안 | 기각 이유 |
|---|---|
| 커밋 SHA를 멱등성 키로 | rebase·amend·force-push마다 재리뷰. 비용 낭비 + 중복 코멘트 |
| 경로 1만 (로컬 전용) | PR 자동 리뷰 없이는 경쟁 대상이 아니다 |
| 경로 3만 (CI 전용) | 로컬의 유일한 차별(푸시 전 리뷰, 미커밋 변경)을 버린다. 그러면 CodeRabbit을 쓰면 된다 |
| 중복을 사용자 설정으로 해결 | 사용자에게 떠넘기는 설계. 4경로를 켠 사용자가 코멘트 3중복을 보면 이탈한다 |

## Revisit if
- diff 정규화가 실전에서 신뢰할 수 없다고 판명되는 경우 → GitHub이 제공하는 patch ID 유사 식별자 조사
- 경로 4(플러그인)의 채택률이 경로 1을 압도하는 경우 → CLI 투자 재배분
