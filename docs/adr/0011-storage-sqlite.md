# ADR-0011: 저장소 & 상태 — SQLite + Drizzle

**상태**: Revised (개인용 전제) · 2026-09-13

> **전수 정독 검토 (2026-09-13)**: 261페이지 정독 결과 이 ADR에 정정 사항 없음. 근거: [research/05 커버리지 보고](../research/05-doc-coverage-report.md)
**초안에서 삭제**: Postgres 전환 경로 대비, 팀 서버 모드 고려

> **개정 요약 (개인용)**: SQLite + Drizzle, WAL, 데몬 단일 쓰기, 대용량은 파일로, 보존 정책 — **전부 유지**. 애초에 로컬 단일 사용자에 맞는 설계였다.
>
> 삭제: "Postgres 방언 전환 경로가 열려 있다"는 서술과 관련 고려. 올 일이 없다. SQLite 기능을 자유롭게 쓴다.
>
> `rejected_candidates` 테이블은 유지하되 보존 기간을 30일 → 14일로 줄인다 (ADR-0009의 경량 스위트가 상시 집계를 요구하지 않음).

## Context

로컬 우선, 팀 확장 가능 전제(단일 프로세스 데몬 + localhost 대시보드). 저장할 것: 리뷰 실행 이력, findings, REJECTED 후보(정밀도 계측용), 피드백 신호, 룰 제안 큐, 릴레이 큐 오프셋/lease, 비용 기록, 신뢰 목록, 무시 목록.

제약: 사용자 머신에 서버를 설치하게 만들 수 없다. `npm i -g veriqo && veriqo start`로 끝나야 한다.

## Decision

**SQLite 단일 파일 + Drizzle ORM.**

```
~/.local/share/veriqo/veriqo.db        # 상태 정본 (XDG. macOS는 ~/Library/Application Support/veriqo/)
~/.config/veriqo/config.json            # 사용자 전역 설정
~/.config/veriqo/rules.md               # 사용자 전역 룰
<repo>/.veriqo/                         # 리포 룰 (git, ADR-0006)
<repo>/.veriqo/cache/                   # 파생 캐시, gitignore
```

### 주요 테이블
| 테이블 | 용도 |
|---|---|
| `repos` | 등록된 리포, 신뢰 상태, 기본 브랜치 |
| `reviews` | `reviewKey`(UNIQUE, ADR-0003), 트리거 경로, 프로바이더, 상태, 비용, 지연, 커밋 SHA |
| `findings` | `Finding`(ADR-0007). `id` UNIQUE. `reviewId` FK |
| `rejected_candidates` | Stage 2에서 폐기된 후보 + 반증 근거. 정밀도 계측 전용 |
| `feedback` | 무시/리액션/패치적용/미탐지 신호 (ADR-0008) |
| `rule_proposals` | 승인 큐 |
| `relay_cursor` | lease_id, delivery_id 멱등성, 마지막 ack |
| `dismissals` | `findingId` 단위 무시 |
| `agent_transcripts` | 차원별/검증별 트랜스크립트 참조 (대용량은 파일로, DB엔 경로) |

### 운영 방침
- **WAL 모드** 활성. 데몬과 CLI가 동시에 붙는다.
- **쓰기는 데몬 프로세스만.** CLI는 데몬에 IPC/HTTP로 요청하고, 데몬이 없으면 자기가 단발 실행 모드로 돌되 쓰기 잠금을 짧게 유지한다.
- **마이그레이션은 Drizzle 마이그레이션 파일로.** 버전 스킵 없이 순차 적용. 실패 시 DB 백업 후 중단.
- **대용량은 DB에 넣지 않는다.** 트랜스크립트·diff 스냅샷은 `~/.local/share/veriqo/blobs/`에 파일로, DB엔 경로+해시. SQLite를 수 GB로 키우지 않는다.
- **보존 정책**: `reviews`/`findings` 기본 90일, `rejected_candidates` 30일, `agent_transcripts` 14일. `veriqo prune`으로 수동 정리.
- **팀 서버 모드 대비**: 스키마를 Drizzle로 정의하면 Postgres 방언 전환 경로가 열려 있다. 다만 **v1에서 Postgres 호환을 위해 SQLite 기능을 제한하지 않는다** — 추측성 이식성은 비용만 낸다. 서버 모드가 실제 요구가 되면 그때 마이그레이션 ADR을 쓴다.

## Consequences

- (+) 설치가 npm 하나다. 외부 의존 프로세스 0.
- (+) 백업·이동·삭제가 파일 복사다. 사용자가 자기 데이터를 완전히 통제한다.
- (+) 로컬 쿼리가 빠르고, 대시보드 집계에 네트워크 왕복이 없다.
- (−) 다중 프로세스 쓰기 경합이 있다. WAL + 데몬 단일 쓰기로 해결하되, CLI 단발 모드 경로에서 경합 테스트가 필요하다.
- (−) 팀 공유가 DB로는 안 된다. 의도된 설계이며 `.veriqo/` git 커밋이 공유 채널이다(ADR-0008).
- (−) Postgres 전환 시 마이그레이션 작업이 발생한다. 지금 미리 추상화하는 비용보다 나중에 한 번 하는 비용이 싸다고 판단.

## Alternatives considered

| 대안 | 기각 이유 |
|---|---|
| Postgres (로컬 도커) | 설치 마찰이 치명적. "로컬 툴"에 도커 의존을 강제할 수 없다 |
| JSON 파일 저장 | 리뷰 이력·findings 집계 쿼리가 필요하다. 대시보드 필터/정렬이 파일 스캔이 된다 |
| 처음부터 Postgres 호환 제약 | 오지 않을 수도 있는 요구를 위해 v1 전체에 세금. 서버 모드 요구 확인 후 전환 |
| `libsql`/Turso | 로컬 전용에 원격 동기화 기능은 불필요한 복잡도. 서버 모드 검토 시 후보 |
