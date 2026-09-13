# ADR-0002: PR 감지 — 폴링 기본, cloudflared 터널 옵션

**상태**: Revised (개인용 전제) · 2026-09-13

> **전수 정독 검토 (2026-09-13)**: 261페이지 정독 결과 이 ADR에 정정 사항 없음. 근거: [research/05 커버리지 보고](../research/05-doc-coverage-report.md)
**초안에서 삭제**: Veriqo 운영 Worker 릴레이, Cloudflare Queue, 디바이스 토큰, Worker 프록시, 메타데이터 스키마 강제, Worker 오픈소스 공개, Durable Object v2

## Context

초안은 **멀티테넌시**를 전제로 릴레이를 설계했다. 전 사용자 공통 고정 웹훅 URL, `installation_id` 파티셔닝, 사용자 데몬에 Cloudflare 토큰을 내리지 않기 위한 Worker 프록시, 3자 프라이버시 경계 강제. 사용자가 1명이면 이 요구가 전부 사라진다.

남는 문제는 원래 문제 하나다: 로컬 데몬은 공개 엔드포인트가 없어 GitHub 웹훅을 직접 못 받는다.

확인된 사실:
- **Quick Tunnel (`trycloudflare.com`)** — 계정·도메인 불필요하나 공식적으로 "testing and development only", SLA 없음, **호스트명이 실행마다 랜덤**, 동시요청 200 초과 시 429, SSE 미지원. 웹훅 URL을 매번 재설정해야 하므로 상시 사용 불가.
- **Named Tunnel (`cloudflared`)** — "creates outbound-only connections to Cloudflare's global network... Most firewalls allow outbound traffic by default." 안정적 호스트명. **Cloudflare 계정 + 자기 도메인 필요**(Free 플랜 가능).

## Decision

**폴링을 기본값으로, cloudflared named tunnel을 지연 최적화 옵션으로 둔다.**

### 기본: 폴링 (`veriqo watch`)

```
데몬이 60초 주기로:  gh pr list --state open --json number,headRefOid,baseRefOid
  → 각 PR의 reviewKey 계산 (ADR-0003)
  → SQLite에 완료 기록이 없는 것만 리뷰
```

인프라 0. 계정 0. 도메인 0. 설정 0. 내 리포 몇 개, 내 PR 몇 개를 보는 데 60초 지연은 아무 문제가 아니다. `gh` API 레이트리밋(인증 시 5000 req/h)에 근접할 일이 없다.

이 루프가 **캐치업을 공짜로 해결한다.** 노트북이 꺼져 있었거나 웹훅을 놓쳤어도, 다음 폴에서 마커 없는 PR을 발견해 리뷰한다. 초안이 Cloudflare Queue + lease + `delivery_id` 멱등성으로 풀려던 오프라인 내구성 문제가 `reviewKey` 조회 한 줄이 된다.

### 옵션: cloudflared named tunnel (즉시 리뷰가 필요할 때)

```
GitHub 리포 웹훅 (GitHub App 아님)
   → https://veriqo.<내도메인>/gh
   → cloudflared named tunnel (아웃바운드 전용)
   → localhost:7391/gh
   → X-Hub-Signature-256 HMAC 검증 → 즉시 리뷰 큐에 투입
```

- **GitHub App을 만들지 않는다.** 리포/오너 레벨 웹훅 + 공유 시크릿으로 충분하다.
- 인증은 HMAC 검증. Cloudflare Access는 앞단에 두지 않는다 — GitHub의 웹훅 POST가 Access 로그인에 막힌다(service token/bypass 정책을 `/gh`에 별도로 걸어야 하는 불필요한 복잡도).
- 대신 Cloudflare WAF 규칙으로 `/gh` 접근을 GitHub 웹훅 IP 대역(`GET /meta`의 `hooks` CIDR)으로 제한한다. HMAC + IP 제한 2중.
- **폴링을 끄지 않는다.** 터널을 켜도 폴링은 낮은 주기(예: 10분)로 계속 돈다. 터널이 죽거나 배달을 놓쳐도 조용히 누락되지 않는 안전망.

### 하지 않는 것
- Cloudflare Worker, Queue, Durable Object
- Quick Tunnel 상시 사용
- 릴레이 서버 운영

## Consequences

- (+) v1에 Cloudflare가 전혀 필요 없다. 폴링만으로 PR 자동 리뷰가 완성된다 → M3가 M1로 당겨진다.
- (+) 오프라인 내구성이 폴링에 내장된다. Queue·lease·재배달 로직이 전부 불필요.
- (+) 터널은 나중에 얹는 순수 부가 기능이다. 없어도 제품이 완전하다.
- (+) 데몬이 Cloudflare 자격증명을 갖지 않는다 (터널은 `cloudflared` 프로세스가 별도로 관리).
- (−) 기본 지연 최대 60초. 개인용에선 무의미한 비용.
- (−) 폴링이 `gh` 레이트리밋을 조금 쓴다. 리포 수가 수십 개가 되면 주기를 늘리거나 터널로 전환한다.
- (−) 터널 옵션은 도메인이 Cloudflare에 있어야 한다. 없으면 폴링만 쓰면 되므로 차단 요인이 아니다.

## Alternatives considered

| 대안 | 기각 이유 |
|---|---|
| 초안의 Worker + Queue 릴레이 | 사용자 1명에게 멀티테넌시 인프라. 운영 부담·요금·코드가 전부 순손실 |
| Quick Tunnel 상시 | 호스트명 비고정 → 웹훅 URL 매번 재설정. 공식적으로 테스팅 전용 |
| 터널만 (폴링 없음) | 터널·머신 다운 시 PR이 조용히 리뷰 없이 지나간다. 폴링이 안전망으로 남아야 한다 |
| 웹훅 재배달 API로 캐치업 | `gh api`로 실패 배달을 재전송할 수 있으나, open PR 조회가 더 단순하고 웹훅 보관 정책에 의존하지 않는다 |
| 수동 트리거만 (`veriqo review --pr N`) | 자동 리뷰가 없으면 쓰는 걸 잊는다. 폴링은 거의 무료다 |

## Revisit if
- 60초 지연이 실제로 답답한 경우 → 터널 설정 (1회 30분 작업)
- 감시 리포가 수십 개로 늘어 `gh` 레이트리밋이 문제되는 경우 → 터널 기본화 + 폴링 주기 확대
