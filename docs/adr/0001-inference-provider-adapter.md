# ADR-0001: 추론 — `claude` CLI 단일 경로

**상태**: Revised (개인용 전제) · 2026-09-13

> **전수 정독 검토 (2026-09-13)**: 261페이지 정독 결과 이 ADR에 정정 사항 없음. 근거: [research/05 커버리지 보고](../research/05-doc-coverage-report.md)
**초안에서 삭제**: ToS 리스크 격리 논거, API 키/Bedrock/Vertex 1급화, Anthropic 사전 승인 절차

## Context

초안은 상용 배포를 전제로 프로바이더 3종을 동급으로 설계했다. 근거는 Agent SDK 문서의 제약이었다:

> "Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products..."

**개인용에서는 이 조항이 적용되지 않는다.** 3자에게 로그인이나 레이트리밋을 제공하지 않는다. 내가 설치한 `claude`를 내가 쓰는 것이다.

남는 제약은 순수 기술적인 것 하나다. headless 문서:

> "In bare mode, Claude Code never reads OAuth credentials or the system keychain."
> "`--bare` is the recommended mode for scripted and SDK calls, and will become the default for `-p` in a future release."

`--bare`가 `-p` 기본값이 되면 구독 자격증명 경로가 깨진다. 이건 실제로 온다.

## Decision

**`claude` CLI 서브프로세스 단일 경로.** 프로바이더 추상화는 **얇은 어댑터 1개**만 유지한다.

```ts
// 구현체 1개. 인터페이스는 --bare 전환 대비용 봉합선이다.
interface InferenceProvider {
  review(task: ReviewTask, signal: AbortSignal): AsyncIterable<ReviewEvent>
}
```

- 호출: `claude -p --output-format stream-json --include-partial-messages --verbose` + 명시적 컨텍스트 주입 플래그
- `--bare`는 **쓰지 않는다** (구독 자격증명이 필요하므로). 대신 `--safe-mode --restricted --strict-mcp-config --tools` 로 격리하고, ADR-0010의 신뢰 판정을 다중 방어의 한 겹으로 둔다.

**[P4 실측 교정 · 2026-09-13 · claude 2.1.270] `effort` 는 CLI 플래그다.**
원안은 "`/effort` 는 `-p` 에서 슬래시 커맨드로 전달한다"였다. 실제로 `-p` 프롬프트를
`/effort low\n\n<리뷰 프롬프트>` 로 보내면 **슬래시 커맨드가 프롬프트 전체를 삼킨다**:
`num_turns: 0`, `total_cost_usd: 0`, `model: "<synthetic>"`, `duration_api_ms: 0`.
리뷰가 아예 실행되지 않는다. 그런데 **종료 코드는 0 이고 `is_error` 도 `false`** 여서
조용히 "성공"으로 통과한다 — 가장 위험한 실패 양식이다.

`--effort <level>` 플래그를 쓴다. 그리고 이 실패 양식을 잡는 판정을 어댑터에 둔다:
`didNoWork(result)` — 토큰 합이 0이거나 `num_turns` 가 0이면 무작업으로 본다.
프롬프트에 슬래시 커맨드를 절대 앞세우지 않는다.

**[P5 실측 교정] `--json-schema` 는 인라인 JSON 이다.**
파일 경로를 주면 `--json-schema is not valid JSON` 으로 실패한다. 그리고 이 플래그는
`StructuredOutput` 툴을 세션에 **자동 주입**한다 — `--tools` 허용 목록에 없어도
들어오므로 툴 락 검증이 이를 예외로 알아야 한다(ADR-0010 §2-1). 결과는
`result.structured_output` 에 객체로, `result.result` 에 문자열로 둘 다 온다.
- 미인증 시: `claude` 설치/로그인 안내만 출력. 대리 인증 시도 없음.
- **API 키는 탈출구로만 문서화한다.** 쿼터가 소진됐거나 `--bare`가 강제되는 상황에서 `ANTHROPIC_API_KEY`를 세팅하면 같은 어댑터가 동작한다. 구현은 환경변수 통과가 전부다(추가 코드 없음).
- Bedrock / Vertex / Foundry는 구현하지 않는다.

`@anthropic-ai/claude-agent-sdk` 대신 CLI를 쓰는 이유: 내가 이미 설치한 **바이너리**를 그대로 쓰므로 SDK 번들 바이너리와 버전이 갈리지 않고, 인증도 이미 끝나 있다.

> **교정**: 초안은 "플러그인·스킬을 그대로 쓴다"도 이유로 들었다. 이건 더 이상 사실이
> 아니고, 사실이어서도 안 된다. 리뷰 세션은 `--safe-mode` 로 플러그인·스킬·훅·CLAUDE.md
> 를 전부 끈다 — ① 리뷰 대상 레포의 훅이 임의 코드 실행 경로다(ADR-0010) ② 훅의
> 컨텍스트 주입이 캐시 프리픽스를 비결정론적으로 만든다(ADR-0014 §5) ③ 내 개인 환경에
> 의존하면 리뷰 결과가 재현되지 않는다. 리뷰어에게 필요한 컨텍스트는 Veriqo가
> 컨텍스트 팩으로 **명시적으로** 넣는다(ADR-0005).

## Consequences

- (+) 코드가 대폭 줄어든다. 프로바이더 3종 + capability 조건분기 + 인증 경로 3종이 사라진다.
- (+) 내 구독을 쓰므로 추론 비용이 0원이다. 이게 개인용 Veriqo의 존재 이유다.
- (−) `--bare` 전환 시 어댑터를 고쳐야 한다. `system/init`의 `capabilities` 배열로 기능 감지하고 버전 문자열 비교는 하지 않는다. 인터페이스가 남아 있으니 교체 지점이 한 군데다.
- (−) `--bare` 미사용은 기본적으로 리뷰 대상 레포의 훅·MCP를 로드한다 → **ADR-0010이 이 ADR의 필수 짝**이다. 포크 PR을 리뷰할 때 실제 위험이다. (P4에서 `--safe-mode --restricted --strict-mcp-config` 로 이 경로를 닫았고 훅 발화 0개를 실측했다. 다만 관리자 policy 설정은 끄지 못한다.)
- (−) CLI 플래그 의미는 문서만 보고 믿을 수 없다. `--allowedTools` 가 툴 집합을 닫지 않는다는 사실을 실측으로만 발견했다 → **`init` 이벤트로 실제 적용 결과를 검증**하는 것을 어댑터의 계약으로 둔다(ADR-0010 §2-1).
- (−) 쿼터를 내가 부담한다 → ADR-0014.

## Alternatives considered

| 대안 | 기각 이유 |
|---|---|
| API 키 전용 | 돈을 낸다. 개인용에서 구독을 안 쓸 이유가 없다 |
| 프로바이더 3종 유지 | 쓸 일 없는 코드. 초안의 유일한 근거(ToS 격리)가 소멸 |
| Agent SDK 라이브러리 | 번들 바이너리 버전이 내 `claude`와 갈린다. 플러그인/스킬 생태계도 어긋남 |
| 추상화 없이 직접 호출 | `--bare` 전환이 코드 전체에 퍼진다. 인터페이스 20줄이 그보다 싸다 |

## Revisit if
- `--bare`가 `-p` 기본값이 되는 경우 → 구독 경로 재설계 (API 키 전환 또는 비-bare 유지 방법 확인)
