# ADR-0006: 설정 스키마 — `.veriqo/` 캐스케이딩 + 기존 룰 파일 흡수

**상태**: Revised 3회 (전수 정독) · 2026-09-13

> **⚠️ 3차 개정 (전수 정독) — 정본은 공개 JSON Schema다**
>
> **⭐ `https://www.coderabbit.ai/integrations/schema.v2.json`** (draft 2020-12, 329 경로/300 property). `cr config validate`가 이 URL에서 받아 검증한다. **손으로 전사하지 말고 이 스키마를 직접 소비한다.** 리포에 `packages/config/schema/coderabbit-schema.v2.json`로 스냅샷 보관.
>
> **설정 계층은 8단계다** (내가 3단계로 썼다):
> `0` Workspace global overrides → `1` Organization global overrides → `2` 리포 `.coderabbit.yaml` → `3` **Central YAML(`coderabbit` 리포)** → `4` Repository UI → `5` Organization UI → `6` Workspace settings → `7` 스키마 기본값
> 셀프호스트는 4단계이며 **`YAML_CONFIG` 환경변수** 레이어가 있다.
> **global overrides는 inheritance 체인 해석 후 마지막 레이어로 적용**되어 전부를 이긴다. **global override에 `inheritance: true`를 넣으면 조직 전체에 강제되어 어떤 리포도 opt out 할 수 없다**
>
> **⭐ 타입별 머지 규칙 (정확히 복제)**
> - Objects: **deep merge** — 각 중첩 레벨에서 child가 parent를 오버라이드
> - Arrays: **child 항목 먼저, 그 다음 unique parent 항목 append.** 중복 제거 키는 **`path`, `label`, `name`, `id`, `key`**
> - Scalars: child 값이 이김
>
> **⭐ 설정은 리뷰 중인 feature 브랜치에서 읽는다** (base가 아니다). fork PR만 target 브랜치 설정을 쓴다.
> `.coderabbit.yaml`은 **리포 루트**여야 하고 `.coderabbit.yml`도 허용된다.
> **`inheritance`(최상위, 기본 false)** 키가 내 목록에 없었다 — 스키마 diff로 발견.
> 출처 추적 라벨 8종: Repository YAML / Central YAML / Environment YAML(셀프호스트) / Repository UI / Organization UI / Workspace UI / Defaults / Global overrides


> **⚠️ 전면 개정 (CodeRabbit 패리티)**
>
> 원안은 Greptile식 `.veriqo/`(config.json + rules.md + files.json)였다. **CodeRabbit 패리티 요구에 따라 설정 형식을 `.coderabbit.yaml` 스키마로 전면 교체한다.** 키 이름·타입·기본값·중첩 구조를 동일하게 맞춘다. 250+ 키, 5개 섹션:
>
> | 섹션 | 키 수 | 내용 |
> |---|---|---|
> | General | 4 | `language`(ISO — **`ko`/`ko-KR` 지원**), `tone_instructions`(≤250자), `early_access`, `enable_free_tier` |
> | Reviews | ~170 | `profile`, 산출물 토글 전부, `path_filters`, `path_instructions`, `auto_review.*`, `finishing_touches.*`, `pre_merge_checks.*`, `post_merge_actions[]`, `tools.*`, `slop_detection.*`, `abort_on_close`, `disable_cache`, `commit_status`, `fail_commit_status`, `enable_prompt_for_ai_agents` |
> | Chat | 8 | `art`, `allow_non_org_members`, `auto_reply`, `integrations.jira/linear` |
> | Knowledge base | ~25 | `opt_out`, `web_search`, `code_guidelines.*`, `learnings.*`, `issues.scope`, `jira`, `linear`, `pull_requests.scope`, `mcp.*`, `automatic_linking_mode`, `automatic_repository_linking`, `linked_repositories[]` |
> | Code generation | 8 | `docstrings.{language, path_instructions[]}`, `unit_tests.path_instructions[]` |
> | Issue enrichment | 10 | `auto_enrich`, `planning.*`, `auto_planning.labels`, `labeling.*` |
>
> **파일 이름**: `.coderabbit.yaml`을 **1급으로 읽는다**(CodeRabbit 사용자가 파일을 그대로 쓸 수 있게). `.veriqo.yaml`도 같은 스키마로 허용하고, 둘 다 있으면 `.veriqo.yaml`이 우선한다. `.veriqo/` 디렉터리 형식은 폐기한다.
>
> **계층 (Configuration Inheritance)**: 리포 YAML > 사용자 전역(`~/.config/veriqo/config.yaml`) > 기본값. `inheritance` 켜면 계층 간 **머지**(최고 우선순위만 쓰는 게 아니라), 타입별 머지 규칙. `@veriqo configuration` 명령이 각 값의 **출처를 주석으로** 표시한다 (ADR-0016).
>
> **`path_filters` 기본 무시 ~100 패턴을 그대로 복제한다**: 빌드 디렉터리(dist, node_modules, .svelte-kit, .webpack, .yarn, .docusaurus, .temp, .cache, .next, .nuxt) / 락파일(package-lock.json, yarn.lock, pnpm-lock.yaml, bun.lockb, *.lock) / 생성 코드(generated, @generated, __generated__, __generated, _generated, gen, @gen, __gen__, __gen, _gen, *.generated.*) / 바이너리(app bin class dll dylib exe o so wasm) / 압축(bz2 gz xz zip 7z rar zst tar jar war nar) / 미디어(mp3 wav wma mp4 avi mkv wmv m4a m4v 3gp 3g2 rm mov flv swf flac ogg) / 이미지·폰트(ico svg jpeg jpg png gif bmp tiff webm ttf otf woff woff2 eot) / 문서·데이터(pdf doc docx xls xlsx ppt pptx csv tsv dat db parquet) / tags. `!` = 제외, 없으면 명시적 포함(기본 제외 무력화). **minimatch** 문법.
>
> **Code guidelines 자동 감지 11종** (대소문자 구분 — `claude.md`는 `**/CLAUDE.md`에 매칭되지 않는다): `**/AGENTS.md`, `**/AGENT.md`, `**/CLAUDE.md`, `**/GEMINI.md`, `**/.cursorrules`, `**/.cursor/rules/*`, `.github/copilot-instructions.md`, `.github/instructions/*.instructions.md`, `**/.windsurfrules`, `**/.clinerules/*`, `**/.rules/*`
>
> **스코핑 규칙 정정**: 가이드라인 파일은 **자신이 있는 디렉터리와 그 하위에만** 적용된다. 루트 `CLAUDE.md`는 전체, `src/frontend/CLAUDE.md`는 `src/frontend/**`만. 원안의 "디렉터리 위치에 따라"는 이 규칙을 정확히 기술하지 않았다. 명시 매핑은 `filePatterns` 객체형 `{files, applyTo}`. 커스텀 패턴은 기본값에 **추가**(교체 아님).
>
> **함정 문서화**: 가이드라인 파일명을 `path_instructions`에 넣는 것은 그 파일을 *리뷰 대상 코드로* 취급하라는 뜻이다. `filePatterns`를 써야 한다. CodeRabbit 문서가 경고로 명시한 흔한 실수다.
>
> **정정 — 룰 길이 한도**: 원안은 Bugbot에서 차용한 30K/100K를 썼으나, CodeRabbit 실제 제약은 키별로 다르다. **전수 목록은 [설정 기본값 레퍼런스](../research/03-coderabbit-config-defaults.md)에 있다.** 핵심: `path_instructions[].instructions` ≤ **20,000**, `custom_checks[].name` 1~**50**, `custom[].name` 1~100, 각종 instructions 1~10,000, `tone_instructions` ≤ 250. CodeRabbit 제약을 그대로 쓴다.
>
> **기본값은 [03-coderabbit-config-defaults.md](../research/03-coderabbit-config-defaults.md)가 정본이다.** 그 문서에서 기존 설계 오류 6건이 잡혔다 (`poem`=false, `review_details`=false, `abort_on_close`=true, `simplify.enabled`=false, `automatic_linking_mode`=disabled, `auto_enrich.enabled`=false).
>
> 아래 원안은 기록으로 남긴다.

## Context

조사에서 3사가 독립적으로 **같은 형태**에 도달했다. 이건 수렴된 정답으로 취급해야 한다.

- **Greptile** `.greptile/` (권장) = `config.json`(구조화 룰: `{id, rule, scope[], severity}`) + `rules.md`(자유형식 마크다운, 전체가 리뷰어 컨텍스트로 주입) + `files.json`(참조 문서 경로). 우선순위 `.greptile/` > 루트 `greptile.json` > 대시보드. 모노레포 디렉터리별 오버라이드 캐스케이딩.
- **Bugbot** 3계층 = Team rules(조직) / Project rules(`.cursor/BUGBOT.md`, 변경 파일 위치에 따라 자동 포함) / Learned rules. 룰마다 이름 + 지시문 + 경로 패턴. **개별 30,000자 truncate, 병합 합계 100,000자 상한.**
- **CodeRabbit** = `path_instructions`(글로브 + 경로별 지시문), `path_filters`, `profile: quiet|chill|assertive`, `tone_instructions`(250자). 그리고 결정적으로 `knowledge_base.code_guidelines.filePatterns`가 **`.cursorrules`, `.github/copilot-instructions.md`, `CLAUDE.md`를 스캔**한다.

마지막 항목이 Veriqo에 중요하다. 로컬 실행이므로 이 파일들이 이미 디스크에 있고, 별도 동기화가 필요 없다.

## Decision

### 디렉터리 레이아웃

```
.veriqo/
  config.json      # 트리거·필터·출력·차원·임계값 + 구조화 룰
  rules.md         # 자유형식 마크다운 룰 (전체가 컨텍스트로 주입)
  files.json       # 리뷰어가 참조할 문서 경로 (아키텍처/스키마/API 스펙)
  learned.md       # 자동 학습된 룰 (승인된 것만, git 커밋됨 — ADR-0008)
  cache/           # .gitignore 대상
packages/api/.veriqo/config.json   # 디렉터리별 오버라이드 (모노레포)
```

### 우선순위 (좁은 범위가 이긴다)
```
변경 파일에 가장 가까운 .veriqo/  >  리포 루트 .veriqo/  >  ~/.config/veriqo/  >  내장 기본값
```
룰은 **머지**된다(오버라이드 아님) — 상위 디렉터리 룰이 하위에서도 적용된다. 스칼라 설정(`strictness` 등)은 가장 좁은 범위가 이긴다.

### 구조화 룰
```jsonc
{
  "rules": [
    { "id": "no-raw-sql", "rule": "Use parameterized queries. Never string-concatenate SQL.",
      "scope": ["src/db/**", "!src/db/migrations/**"], "severity": "high" }
  ]
}
```
`id`는 필수다 — ADR-0008의 학습 루프와 ADR-0009의 억제(suppression)가 `id`로 룰을 지목하기 때문. `scope`는 글로브(`*`, `**`, `?`, `{a,b}`), `!` 부정 지원.

### 기존 룰 파일 흡수 (차별화 포인트)

`.veriqo/`가 없어도 첫 리뷰가 유용해야 한다. 다음을 **자동 감지해 읽는다**:

| 파일 | 취급 |
|---|---|
| `CLAUDE.md`, `**/CLAUDE.md` | 프로젝트 규약. 디렉터리 위치에 따라 스코프 적용 |
| `AGENTS.md` | 동일 |
| `.cursor/rules/*.mdc`, `.cursorrules` | frontmatter의 `globs`를 scope로 변환 |
| `.cursor/BUGBOT.md` | 리뷰 전용 룰로 취급 (Bugbot 사용자 마이그레이션 경로) |
| `.github/copilot-instructions.md` | 프로젝트 규약 |
| `.greptile/rules.md`, `greptile.json` | Greptile 사용자 마이그레이션 경로 |
| `.coderabbit.yaml` | `path_instructions`/`path_filters`만 매핑 |
| `CONTRIBUTING.md` | **기본 비활성** — 리뷰 룰이 아닌 내용이 섞여 노이즈 유발 |

`veriqo init`이 감지 결과를 보여주고 `.veriqo/config.json`에 명시적으로 기록한다. 암묵적 마법을 피한다 — 어떤 파일이 리뷰에 영향을 주는지 항상 파일로 확인 가능해야 한다.

### 하드 리밋 (Bugbot 차용)
- 개별 룰 30,000자 초과 시 truncate + 경고
- 병합 룰 합계 100,000자 초과 시 스코프 매칭 우선순위로 잘라내고 대시보드에 경고
- 상한이 없으면 컨텍스트가 룰로 가득 차 리뷰 품질이 조용히 붕괴한다

### 주요 config.json 키 (ADR-0003·0007·0009와 연결)
```jsonc
{
  "$schema": "https://veriqo.dev/schema/config.json",
  "dimensions": ["correctness", "security", "project-rules"],
  "effort": "default",                    // low | default | high | max
  "strictness": 2,                        // 1~3
  "minConfidence": 0.7,
  "profile": "chill",                     // quiet | chill | assertive
  "triggers": { "onUpdates": true, "onDrafts": false, "autoPauseAfterReviewedCommits": 5 },
  "filters": { "labels": ["!wip"], "excludeAuthors": ["dependabot[bot]"],
               "excludeBranches": ["release/*"], "fileChangeLimit": 150,
               "pathFilters": ["!dist/**", "!**/*.snap"] },
  "output": { "walkthrough": true, "diagrams": ["sequence"], "confidenceScore": true,
              "issuesTable": true, "statusCheck": true, "summaryOnly": false },
  "linters": { "autodetect": true, "deny": [] },
  "inherit": { "claudeMd": true, "cursorRules": true, "copilotInstructions": true,
               "contributing": false },
  "relatedRepoPaths": ["../shared-lib"]
}
```
JSON Schema를 발행해 에디터 자동완성·검증을 제공한다.

## Consequences

- (+) 3사 사용자가 마이그레이션 없이 첫 리뷰에서 자기 룰을 쓴다. 전환 비용이 경쟁 우위가 된다.
- (+) 룰이 git에 커밋되므로 PR로 리뷰되고, 팀 간 동기화 채널이 된다(ADR-0008) — 로컬 제품의 팀 공유 문제를 git이 푼다.
- (+) 모노레포 디렉터리별 룰이 1일차부터 된다.
- (−) 흡수 대상 파일이 8종이라 "왜 이 코멘트가 나왔나" 추적이 어려워질 수 있다 → 모든 finding에 `provenance.ruleSource`(파일 경로 + 룰 id)를 필수로 붙인다(ADR-0007).
- (−) 외부 포맷(cursor `.mdc` frontmatter, coderabbit yaml) 파싱은 상대 스펙에 의존한다. 매핑 실패 시 조용히 무시하지 말고 경고한다.
- (−) `CLAUDE.md`는 리뷰 룰이 아닌 내용(빌드 명령, 디렉터리 설명)이 많다. 전체 주입 시 노이즈 → 리뷰 관련 섹션 추출을 시도하되, 실패 시 전체 주입 + 리뷰어 프롬프트에 "규약이 아닌 내용은 무시" 지시.

## Alternatives considered

| 대안 | 기각 이유 |
|---|---|
| 단일 YAML 파일 (`.coderabbit.yaml` 스타일) | 모노레포 디렉터리별 오버라이드가 안 된다. Greptile이 `.greptile/` 폴더로 옮긴 이유 |
| 대시보드 전용 설정 (파일 없음) | 버전관리 안 됨, PR로 리뷰 안 됨, 팀 동기화 안 됨. Greptile 문서도 "changes aren't version-controlled"를 단점으로 명시 |
| 기존 룰 파일 무시 | 온보딩 첫 리뷰가 빈약해진다. 이미 룰을 써 둔 팀이 가장 유망한 고객인데 그들에게 이중 작성을 요구하는 셈 |
| 룰 길이 상한 없음 | 컨텍스트가 룰로 가득 차 리뷰가 조용히 나빠진다. Bugbot이 상한을 둔 이유 |

## Revisit if
- 흡수 대상 포맷의 스펙 변경이 유지보수 부담이 되는 경우 → 인기 상위 3종만 유지
- 조직 단위 룰 배포 요구가 나오면 → `~/.config/veriqo/` 위에 조직 레이어 추가 (서버 모드 전환 시)
