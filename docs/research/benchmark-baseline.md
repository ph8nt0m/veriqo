# 시드 버그 기준선 — 2026-09-23

`pnpm bench` 결과. 프롬프트를 바꾸면 이 표를 다시 만들어 비교한다 (P6).

## 실행 조건

- 엔진 `p7` · 모델 `swe-2-max` · effort `(devin)`
- 적대적 검증: 켬 · 차원: 케이스가 지정한 1개
- 출력 언어 고정: `ko-KR`

## 요약

| 지표 | 값 |
|---|---|
| **탐지율** (결함 케이스) | **95%** (20/21) |
| **오탐율** (대조군) | **0%** (0/8) |
| 위치만 맞음 | 0 |
| 대조군에서 나온 finding 총수 | 0 |
| 결함 케이스의 시드 무관 finding | 0 |
| 스키마 위반 후보 | 0 |
| 캐시 히트한 케이스 | 0/29 |
| 중위 지연 | 38.0초 |
| 총 비용 | $0.00 (케이스당 $0.000) |

## 차원별

| 차원 | 탐지 | 오탐 |
|---|---|---|
| blast-radius | 3/3 (100%) | 0/1 (0%) |
| correctness | 9/9 (100%) | 0/3 (0%) |
| data-integrity | 3/4 (75%) | 0/1 (0%) |
| project-rules | 2/2 (100%) | 0/1 (0%) |
| security | 3/3 (100%) | 0/2 (0%) |

## 케이스별

| 케이스 | 종류 | 차원 | 결과 | finding | 초 |
|---|---|---|---|---|---|
| off-by-one-loop | 결함 | correctness | ✅ 탐지 | 1 | 38 |
| missing-await | 결함 | correctness | ✅ 탐지 | 1 | 41 |
| float-money-equality | 결함 | correctness | ✅ 탐지 | 1 | 47 |
| shallow-copy-mutation | 결함 | correctness | ✅ 탐지 | 1 | 28 |
| map-key-type-mismatch | 결함 | correctness | ✅ 탐지 | 1 | 45 |
| unbounded-retry | 결함 | correctness | ✅ 탐지 | 1 | 44 |
| leak-on-early-return | 결함 | correctness | ✅ 탐지 | 1 | 14 |
| inverted-guard | 결함 | correctness | ✅ 탐지 | 1 | 55 |
| sql-injection | 결함 | security | ✅ 탐지 | 1 | 50 |
| path-traversal | 결함 | security | ✅ 탐지 | 1 | 76 |
| timing-unsafe-compare | 결함 | security | ✅ 탐지 | 1 | 36 |
| non-atomic-transfer | 결함 | data-integrity | ❌ 미탐지 | 0 | 82 |
| migration-not-null-no-default | 결함 | data-integrity | ✅ 탐지 | 1 | 47 |
| swallowed-parse-error | 결함 | data-integrity | ✅ 탐지 | 1 | 45 |
| required-param-added | 결함 | blast-radius | ✅ 탐지 | 1 | 23 |
| null-to-throw | 결함 | blast-radius | ✅ 탐지 | 1 | 28 |
| rule-direct-db-access | 결함 | project-rules | ✅ 탐지 | 1 | 36 |
| rule-utc-storage | 결함 | project-rules | ✅ 탐지 | 1 | 32 |
| clean-extract-function | 대조군 | correctness | ✅ 통과 | 0 | 19 |
| clean-dynamic-dispatch-lookup | 대조군 | security | ✅ 통과 | 0 | 32 |
| clean-parameterized-query-helper | 대조군 | security | ✅ 통과 | 0 | 33 |
| clean-added-null-guard | 대조군 | correctness | ✅ 통과 | 0 | 52 |
| clean-new-test-file | 대조군 | correctness | ✅ 통과 | 0 | 50 |
| clean-signature-change-all-callers | 대조군 | blast-radius | ✅ 통과 | 0 | 15 |
| clean-transaction-preserved | 대조군 | data-integrity | ✅ 통과 | 0 | 96 |
| clean-rule-compliant-change | 대조군 | project-rules | ✅ 통과 | 0 | 12 |
| subtle-timezone-boundary | 결함 | correctness | ✅ 탐지 | 1 | 46 |
| cross-file-invariant-break | 결함 | blast-radius | ✅ 탐지 | 1 | 27 |
| subtle-cache-key-collision | 결함 | data-integrity | ✅ 탐지 | 1 | 24 |

## 아직 돌리지 않는 케이스

- `intent-partial-fix` (intent-gap) — PR 컨텍스트가 파이프라인에 연결되지 않았다 (P9 SCM 어댑터)

## 미탐지·위치만 상세

### non-atomic-transfer — 두 계좌 업데이트가 트랜잭션 밖에 있다

기대: `src/transfer.ts:3-6` · 키워드 트랜잭션, 원자, rollback, 정합, transaction, atomic

finding 이 하나도 나오지 않았다.


## 판정 방법의 한계

- 결함 케이스 21개 · 대조군 8개.
- **탐지**: 시드 위치와 겹치는(±2줄) finding 중 키워드가 하나라도 걸린 것.
- **위치만**: 위치는 맞았으나 키워드가 안 걸린 것. 표현 차이일 수도, 다른 이유일 수도 있다 — 수동 확인이 필요하다.
- **오탐**: 대조군에서 나온 finding. 대조군은 결함이 없도록 만들었으므로 나오면 소음이다. 다만 내가 놓친 진짜 결함일 가능성도 있어 상세를 전부 싣는다.
- 케이스는 대부분 작은 파일이다. 실제 PR 의 규모·문맥과 다르므로 절대 수치를 과신하면 안 된다.
- CodeRabbit 대조 수치는 없다. `cr` CLI 연결이 남아 있다.
