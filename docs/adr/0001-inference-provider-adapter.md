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

- 호출: `claude -p --output-format stream-json --include-partial-messages` + 명시적 컨텍스트 주입 플래그
- `--bare`는 **쓰지 않는다** (구독 자격증명이 필요하므로). 대신 ADR-0010의 신뢰 판정으로 공급망 위험을 막는다.
- 미인증 시: `claude` 설치/로그인 안내만 출력. 대리 인증 시도 없음.
- **API 키는 탈출구로만 문서화한다.** 쿼터가 소진됐거나 `--bare`가 강제되는 상황에서 `ANTHROPIC_API_KEY`를 세팅하면 같은 어댑터가 동작한다. 구현은 환경변수 통과가 전부다(추가 코드 없음).
- Bedrock / Vertex / Foundry는 구현하지 않는다.

`@anthropic-ai/claude-agent-sdk` 대신 CLI를 쓰는 이유: 내가 이미 설치한 바이너리 버전·플러그인·스킬을 그대로 쓴다. SDK 번들 바이너리와 버전이 갈리지 않는다.

## Consequences

- (+) 코드가 대폭 줄어든다. 프로바이더 3종 + capability 조건분기 + 인증 경로 3종이 사라진다.
- (+) 내 구독을 쓰므로 추론 비용이 0원이다. 이게 개인용 Veriqo의 존재 이유다.
- (−) `--bare` 전환 시 어댑터를 고쳐야 한다. `system/init`의 `capabilities` 배열로 기능 감지하고 버전 문자열 비교는 하지 않는다. 인터페이스가 남아 있으니 교체 지점이 한 군데다.
- (−) `--bare` 미사용은 리뷰 대상 레포의 훅·MCP를 로드한다 → **ADR-0010이 이 ADR의 필수 짝**이다. 포크 PR을 리뷰할 때 실제 위험이다.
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
