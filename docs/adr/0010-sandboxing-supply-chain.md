# ADR-0010: 샌드박싱 & 공급망 — `--bare` + dontAsk + PreToolUse 훅

**상태**: Revised 2회 (전수 정독) · 2026-09-13

> **⚠️ 2차 개정 (전수 정독) — 툴 보안 정책이 이 ADR의 핵심 근거를 보강한다**
> CodeRabbit이 **리포가 통제하는 실행 가능 코드를 절대 로드하지 않고 그런 설정이 있으면 툴 전체를 스킵(fail-closed)** 하는 정책 전수가 [ADR-0005 2차 개정](0005-codebase-context-agentic.md)과 [research/04](../research/04-full-doc-read-findings.md) §tools에 있다.
> **원안의 "프로젝트 툴체인을 그대로 호출한다"가 이 지점에서 위험하다** — 리포의 `.eslintrc`가 임의 플러그인을 로드하면 리뷰가 곧 임의 코드 실행이다. `--bare`로 Claude Code의 훅·MCP를 막아도 **린터 경로가 열려 있으면 의미가 없다.**
> → 결론: 신뢰하지 않는 리포에서는 **CodeRabbit과 동일한 툴별 allow-list + fail-closed 스킵**을 적용한다. `veriqo trust`가 이 정책의 on/off를 가른다.
> 부수 확인: CodeRabbit은 **출력 전에 시크릿 redaction을 실행**하고(GitHub Checks 경로에서도), learnings 저장 시 **자격증명을 타입 마커로 치환**한다 → ADR-0008과 일관.


> **개정 (CodeRabbit 패리티)** — 원안의 읽기 전용 하드 락이 3곳에서 패리티와 충돌한다. 세션 분리로 해결한다.
>
> | 충돌 | 해결 |
> |---|---|
> | **`knowledge_base.web_search`가 CodeRabbit 기본 활성.** 원안은 `WebFetch`/`WebSearch`를 deny | 리뷰어 세션에서 web search를 **옵트인**으로 허용(`web_search.enabled`). 기본값은 CodeRabbit과 동일하게 true로 두되, **신뢰하지 않는 리포에서는 강제 비활성**. 웹 접근은 프롬프트 인젝션 경로이므로 결과를 인용으로만 다루고 지시로 해석하지 않도록 리뷰어 프롬프트에 명시 |
> | **`knowledge_base.mcp.usage`가 지식 소스.** 원안은 `mcp__*` 전체 deny | **화이트리스트 방식**으로 변경. `mcp.disabled_servers`로 제외하는 CodeRabbit 의미를 유지하되, Veriqo는 명시적으로 허용한 서버만 `--mcp-config`로 주입한다(ADR-0001의 `--bare` 미사용 경로에서 리포의 `.mcp.json`은 여전히 무시). 리뷰 대상 리포가 MCP 서버를 지정해도 실행하지 않는다 |
> | **Finishing Touches는 쓰기 작업** (ADR-0018) | 리뷰 세션은 읽기 전용 락 유지. Finishing Touches는 **별도 세션**에서 `Write`/`Edit`/`Bash` 허용. 단 ① 명시적 사용자 트리거만 ② 신뢰 목록 필수 ③ `PreToolUse` 훅으로 전 호출 게이팅 ④ 자동 리뷰가 수정을 유발하지 않음 |
>
> **커스텀 프리머지 체크의 의도적 제약** (ADR-0017): 로컬이면 테스트 실행과 `node_modules` 접근이 기술적으로 가능하지만 **막는다** — CodeRabbit과 판정이 달라지면 패리티가 아니다. `custom_checks[].allow_build: true` 옵트인으로 탈출구만 남긴다.
>
> **유지되는 것**: `--bare` 정책(API 키 경로), 신뢰 판정(구독 경로), `dontAsk`, bare-name deny, `bypassPermissions` 금지, 시크릿 마스킹, 취소 시맨틱. 포크 PR 리뷰가 적대적 레포 케이스라는 판단은 그대로 유효하다.

## Context

Veriqo는 **남이 쓴 코드를 사용자 머신에서 실행하는 에이전트**로 돈다. 이건 리뷰 툴 특유의 위험이다. 리뷰 대상 레포(포크된 PR, 외부 컨트리뷰션, 클론한 남의 프로젝트)가 적대적일 수 있다.

Claude Code headless 문서의 경고가 정확히 이 지점이다:

> "Without `--bare`, a `-p` session runs the hooks in a project's `.claude/settings.json` and connects the servers in its `.mcp.json`, even in a folder you've never trusted. A `-p` session shows no workspace trust dialog and no per-server approval prompt."

즉 **기본 `-p` 실행은 리뷰 대상 레포의 훅과 MCP 서버를 신뢰 확인 없이 실행한다.** 악성 PR이 `.claude/settings.json`에 훅을 심어두면 리뷰가 곧 임의 코드 실행이다.

동시에 ADR-0001의 딜레마가 있다: `--bare`는 OAuth를 읽지 않으므로 구독 경로와 양립하지 않는다.

Agent SDK 권한 문서에서 확인된 평가 순서: **훅 → deny 룰 → ask 룰 → 권한 모드 → allow 룰 → canUseTool**. 훅이 가장 먼저이고, **훅의 deny는 `bypassPermissions`에서도 유효**하다. 반대로 allow 룰이나 `acceptEdits`/`bypassPermissions`로 승인된 호출은 `canUseTool`에 도달하지 않는다.

## Decision

**리뷰 실행은 읽기 전용 + 명시적 컨텍스트 주입 + 훅 게이팅의 3중 구성으로 격리한다.**

### 1. 컨텍스트 격리 — `--bare` 기본
```
claude --bare -p ...
  --append-system-prompt-file <veriqo 리뷰어 프롬프트>
  --settings <veriqo가 생성한 설정 JSON>
  --agents <veriqo 차원별 서브에이전트 정의>
  --mcp-config <veriqo가 명시 허용한 서버만>
  --add-dir <리뷰 대상>
```
리뷰 대상 레포의 `.claude/settings.json` 훅, `.mcp.json` 서버, 플러그인, 자동 메모리는 **로드되지 않는다**. Veriqo가 필요한 컨텍스트만 명시적으로 주입한다.

**ADR-0001 딜레마 처리**: `--bare`는 OAuth를 못 읽는다.

> **[P4 실측 교정 · 2026-09-13]** 원안은 "구독 경로에서는 격리가 불가능하므로 신뢰
> 목록으로 막는다"였다. 실측 결과 **`--safe-mode` + `--restricted` + `--strict-mcp-config`
> 로 OAuth 를 유지하면서 격리가 된다.** `--bare` 없이도:
> - `--safe-mode` → CLAUDE.md·스킬·플러그인·**훅**·MCP·커스텀 커맨드/에이전트 전부 비활성
> - `--restricted` → user/project/local 설정 파일 무시, 파일 툴을 작업 디렉터리로 제한,
>   코드 실행 툴 제거, `bypassPermissions` 거부
> - `--strict-mcp-config` → MCP 서버 미기동
>
> 검증: 이 세 플래그로 실행한 세션에서 `hook_started` 이벤트가 **0개**였고
> (플래그 없이는 SessionStart 훅 3개가 발화했다) `mcp_servers: []` 였으며,
> 구독 자격증명으로 실제 API 호출이 정상 수행되었다($0.13/리뷰). CLI 도움말도
> "Auth, model selection, built-in tools, and permissions work normally"라고 명시한다.

따라서
- `anthropic-api` / `bedrock` / `vertex` 프로바이더 → **항상 `--bare`**. 이게 안전 기본값이며 CI·팀·상용 경로다.
- `local-claude-code`(구독) 프로바이더 → `--bare` 대신 **`--safe-mode --restricted --strict-mcp-config`**. 리뷰 대상 레포의 `.claude/settings.json` 훅과 `.mcp.json` 서버는 이것으로 실행되지 않는다.
- **신뢰 판정은 유지한다 — 이제 유일한 방어선이 아니라 다중 방어의 한 겹이다.** 신뢰 목록에 없는 레포에서 `.claude/settings.json`·`.mcp.json` 존재를 검사해 사용자에게 알린다. 플래그가 상위 버전에서 의미가 바뀌는 경우를 대비한 것이고, §2-1의 `init` 실측 검증이 그 회귀를 잡는다.
- 남는 비대칭: `--safe-mode` 는 **관리자(policy) 설정**은 끄지 못한다. 조직 관리 설정이 있는 환경에서는 API 키 프로바이더를 쓰라고 안내한다.

### 2. 권한 — 읽기 전용 하드 락

> **[P4 실측 교정 · 2026-09-13 · claude 2.1.270]** 이 절의 원안은 **틀렸다.**
> `allowedTools: ['Read','Grep','Glob']` + bare 이름 deny 만으로 실행한 세션의
> `init` 이벤트를 읽어 보니 **26개 툴이 그대로 활성**이었다:
> `Task, Workflow, Skill, CronCreate, CronDelete, CronList, SendMessage,
> RemoteTrigger, PushNotification, ScheduleWakeup, Monitor, EnterWorktree,
> ExitWorktree, DesignSync, ListMcpResourcesTool, ReadMcpResourceTool,
> ReadMcpResourceDirTool, LSP, ToolSearch, …`
>
> 원인: **`allowedTools` 는 "승인 없이 쓸 수 있는 툴"을 지정할 뿐 집합을 닫지 않는다.**
> 나머지 툴은 여전히 모델에게 보이고, `dontAsk` 하에서도 자동 승인 대상이 아닐 뿐
> 호출 자체가 불가능해지는 것은 아니다. 즉 **원안은 페일클로즈드가 아니었다** —
> 프롬프트 인젝션이 `SendMessage`/`RemoteTrigger` 로 유출하고 `CronCreate` 로
> 리뷰가 끝난 뒤에도 남는 스케줄을 심을 수 있는 상태였다.

집합을 닫는 수단은 **`--tools`** 다. 네 겹으로 막는다:

```ts
{
  // 1. 내장 툴 집합 자체를 이 목록으로 고정한다. 목록 밖은 모델에게 존재하지 않는다.
  tools: ['Read', 'Grep', 'Glob'],
  // 2. 그 셋은 승인 없이 쓴다.
  allowedTools: ['Read', 'Grep', 'Glob'],
  // 3. --tools 가 조용히 무시되는 경우를 대비한 중복 방어 (bare 이름 deny)
  disallowedTools: ['Write', 'Edit', 'NotebookEdit', 'Bash', 'WebFetch', 'WebSearch',
                    'mcp__*', 'ListMcpResourcesTool', 'ReadMcpResourceTool',
                    'ReadMcpResourceDirTool', 'SendMessage', 'RemoteTrigger',
                    'PushNotification', 'CronCreate', 'CronDelete', 'CronList',
                    'ScheduleWakeup', 'Monitor', 'Task', 'Workflow', 'Skill',
                    'EnterWorktree', 'ExitWorktree', 'DesignSync'],
  // 4. --tools 는 **내장 툴만** 닫는다. MCP 툴은 이것으로만 막힌다.
  strictMcpConfig: true,
  safeMode: true,
  restricted: true,
  permissionMode: 'dontAsk',   // 프롬프트 대신 하드 deny
}
```

- `--tools Read,Grep,Glob` 만으로 실행하면 `init.tools` 가 정확히
  `["Glob","Grep","Read"]` + **내 개인 MCP 툴 40여 개**로 나왔다.
  `--tools` 는 내장 툴 집합만 닫으므로 `mcp__aside__repl`(임의 코드 REPL)까지
  살아 있었다. `--strict-mcp-config` 를 더해야 `mcp_servers: []` 가 된다.
- `mcp__*` 패턴 deny 로는 **`ReadMcpResourceTool` 류를 잡지 못한다** — bare 이름이라
  패턴에 걸리지 않는다. 그래서 deny 목록에 개별 이름을 넣는다.
- `dontAsk`는 프롬프트가 필요한 모든 호출을 **거부**한다. 무인 실행에서 `canUseTool` 부재에 의존하지 않고 명시적 deny를 택한다.
- `disallowedTools`에 **bare 이름**을 쓴다 — 문서상 bare 이름 deny는 **툴 정의를 요청에서 제거**하므로 모델이 툴을 보지도 못한다(스코프 룰은 정의를 남긴다).
- `bypassPermissions`는 어떤 경로에서도 쓰지 않는다. `allowedTools`가 이 모드를 제약하지 못한다고 문서가 명시한다. `--restricted` 는 이 모드를 **거부**하므로 설정 실수에 대한 안전망이 된다.
- **서브에이전트 상속 주의**: 서브에이전트는 부모 세션의 권한 모드를 상속한다. 부모가 `bypassPermissions`면 서브에이전트도 그렇다 → 부모를 절대 그 모드로 두지 않는 것이 서브에이전트 안전의 전제다. 리뷰 세션은 `Task`·`Workflow` 자체를 제거하므로 서브에이전트가 생기지 않는다(차원 팬아웃은 Veriqo 오케스트레이터가 **별개 프로세스**로 띄운다 — ADR-0004).

### 2-1. 설정을 믿지 않는다 — `init` 이벤트로 실측 검증

원안의 실패는 "플래그를 줬으니 적용되었을 것"이라고 가정한 데서 나왔다. 플래그 이름이
바뀌거나 조용히 무시되면 설정만 봐서는 알 수 없다. 따라서 **런타임에 검증한다**:

`init` 이벤트의 `tools` 가 허용 목록의 부분집합이 아니거나, `--strict-mcp-config`
인데 `mcp_servers` 가 비어 있지 않으면 → **`ToolLockError` 로 리뷰를 즉시 중단**한다.
`init` 은 모델이 아직 아무 일도 하지 않은 시점이므로 이 중단은 안전하다.
(`toolLockViolation()` · `packages/core/src/provider/claude.ts`)

### 3. Bash 정책 — 2단계
리뷰에는 `git diff`, 린터 실행이 필요해 Bash를 완전히 뺄 수 없다. 그래서 Bash는 **리뷰어 서브에이전트에게 주지 않고**, Veriqo 오케스트레이터가 대신 실행한 결과를 컨텍스트로 주입한다(ADR-0005의 컨텍스트 팩).

리뷰어가 직접 명령을 돌려야 하는 경우(`high`/`max` effort)에만 스코프 allowlist로 제한:
```
Bash(git diff *), Bash(git log *), Bash(git show *), Bash(rg *)
```
그리고 **`PreToolUse` 훅으로 모든 Bash 호출을 재검증**한다. 훅은 평가 순서상 가장 먼저 실행되고 deny가 모든 모드에서 유효하므로, allow 룰 우회·문자열 트릭을 잡는 마지막 방어선이다. 문서 경고대로 `canUseTool`에 검사를 두면 auto-approve된 호출이 조용히 건너뛴다.

### 4. 시크릿 처리
컨텍스트 팩 구성 시 `.env`, 키 파일, 자격증명 패턴을 경로 필터로 배제하고, diff 내용에서 고엔트로피 문자열을 마스킹한다. 로컬 실행이라도 추론은 모델 제공자로 나간다 — "로컬"이 "아무것도 안 나간다"는 뜻이 아님을 문서에 정확히 쓴다.

### 5. 취소 시맨틱
대시보드 취소 → **`interrupt()` 또는 SIGINT로 턴을 종료**한 뒤 프로세스를 정리한다. SIGTERM은 진행 중 턴을 미완료로 남기고 exit 143이 되며, 재개 시 그 턴을 이어간다 — 취소 의미와 맞지 않는다.

## Consequences

- (+) 적대적 레포를 리뷰해도 훅·MCP를 통한 임의 코드 실행 경로가 닫힌다. 리뷰 툴로서 필수 속성이다.
- (+) 읽기 전용 하드 락이 "리뷰가 코드를 망쳤다"는 실패 모드를 원천 제거한다. 수정은 별도 명시적 흐름(ADR-0004 → Claude Code 세션)에서만.
- (+) `PreToolUse` 훅이 평가 순서상 최우선이므로 설정 실수에 대한 안전망이 된다.
- (−) `--bare` 비대칭(API 키는 가능, 구독은 불가)이 사용자에게 혼란스럽다. 프로바이더 선택 UI에 보안 함의를 명시해야 한다.
- (−) Bash를 오케스트레이터가 대행하면 리뷰어가 필요한 명령을 즉흥적으로 못 돌린다. 탐지율에 약간 불리할 수 있어 effort 등급으로 완화.
- (−) 신뢰 목록 관리는 사용자 마찰이다. `veriqo trust`를 첫 실행 온보딩에 자연스럽게 넣는다.
- (−) 시크릿 마스킹은 완벽하지 않다. 최선 노력임을 문서에 명시하고, 고민감 레포에는 Bedrock/Vertex 등 자기 테넌트 경로를 권한다.

## Alternatives considered

| 대안 | 기각 이유 |
|---|---|
| `--bare` 없이 실행 | 리뷰 대상 레포의 훅·MCP가 신뢰 확인 없이 실행된다. 리뷰 툴로서 수용 불가 |
| `bypassPermissions`로 단순화 | `allowedTools`가 이 모드를 제약하지 못한다(문서 명시). 서브에이전트까지 상속된다 |
| `canUseTool` 콜백으로 게이팅 | auto-approve된 호출이 콜백에 도달하지 않는다(문서 경고). 모든 호출을 보려면 `PreToolUse` 훅이어야 한다 |
| 컨테이너/VM 격리 | 강력하지만 로컬 툴 배포에 Docker 의존을 강제한다. v1 범위 초과. 고민감 환경용 옵션으로 후순위 검토 |
| Bash 완전 금지 | `git diff`와 린터 실행이 불가. 오케스트레이터 대행으로 해결 |

## Revisit if
- `--bare`가 `-p` 기본값이 되면 비대칭이 해소된다 → 구독 경로 재평가
- 컨테이너 격리를 요구하는 고객 세그먼트가 생기면 → 별도 ADR
