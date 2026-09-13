# CodeRabbit 설정 기본값·제약 레퍼런스

출처: `docs.coderabbit.ai/reference/configuration` 전문 (스키마 자동생성, 문서 명시 **Last updated: September 10, 2026**)
용도: ADR-0006의 `.coderabbit.yaml` JSON Schema 작성 정본. R16(기본값 불일치) 대응.

> 이 페이지는 CodeRabbit 설정 스키마에서 자동 생성된다고 문서에 명시되어 있으므로, 다른 페이지의 서술과 충돌할 때 **이 표가 권위**다.

## ⚠️ 이 표로 잡힌 기존 설계 오류 6건

| # | 잘못 기록한 것 | 실제 | 영향 |
|---|---|---|---|
| 1 | `poem` 기본 **true** | **`false`** | `pr-reviews/walkthroughs.md` 본문은 "default: `true`"라고 쓰여 있다. **문서 자체가 모순**이며 스키마 자동생성 쪽을 따른다 |
| 2 | `review_details` 미기록 | **`false`** (다른 walkthrough 섹션은 대부분 true) | 기본 출력에 포함되지 않음 |
| 3 | `abort_on_close` 미기록 | **`true`** | PR 닫히면 진행 중 리뷰 중단이 **기본 동작** |
| 4 | finishing touches 전부 기본 활성으로 가정 | **`simplify.enabled`만 `false`** | 나머지 6종은 true |
| 5 | 룰 길이 한도를 Bugbot에서 차용(30K/100K) | **`path_instructions.instructions` 최대 20,000자** | ADR-0006 수정 필요 |
| 6 | `automatic_linking_mode` 기본 `auto`로 가정 | **`disabled`** | 크로스 리포 링크는 기본 꺼짐 |

추가 확인: `auto_enrich.enabled`는 **`false`**(이슈 enrichment 기본 꺼짐)인데 `planning.enabled`와 `auto_planning.enabled`는 **`true`**다. `enable_prompt_for_ai_agents`는 **`true`**(Autofix 전제가 기본 활성). `chat.allow_non_org_members`는 **`true`**. `ast-grep.essential_rules`는 **`true`**.

## ⚠️ P1 구현 중 스키마로 잡힌 추가 오류 4건 (2026-09-13)

문서 본문에서 추출한 표에 없거나 틀린 것이 스키마 정독으로 확인됐다. **스키마가 권위다.**

| # | 내가 기록한 것 | 스키마 실제 |
|---|---|---|
| 1 | `labeling_instructions[].instructions` ≤20,000자 | **≤3,000자** (issue_enrichment 쪽) |
| 2 | `finishing_touches.custom` 개수 제한 미기록 | **maxItems 20** |
| 3 | `pre_merge_checks.custom_checks` 개수 제한 미기록 | **maxItems 50** |
| 4 | `linked_repositories` 개수 제한 미기록 | **maxItems 20** |

추가 확인: `pre_merge_checks.docstrings.threshold` 는 **0~100** 범위, `auto_pause_after_reviewed_commits` 는 최소 0.
그리고 **`path_filters` 기본 무시 목록은 ~100개가 아니라 정확히 137개**다 — `packages/config/src/generated/default-path-filters.ts` 에 전수 생성했다.

> 이 4건은 `@veriqo/config` 가 스키마를 **직접 소비**하므로 코드에는 영향이 없다. 손 전사를 하지 않기로 한 ADR-0006 결정이 실제로 오류를 막았다.

## 문자열 길이 제약 (전수)

| 키 | 제약 |
|---|---|
| `tone_instructions` | ≤ 250 |
| `reviews.labeling_instructions[].instructions` | ≤ 3,000 |
| `reviews.suggested_reviewers_instructions[].instructions` | 1 ~ 3,000 |
| `reviews.path_instructions[].instructions` | ≤ **20,000** |
| `reviews.finishing_touches.custom[].name` | 1 ~ 100 |
| `reviews.finishing_touches.custom[].instructions` | 1 ~ 10,000 |
| `reviews.pre_merge_checks.custom_checks[].name` | 1 ~ **50** |
| `reviews.pre_merge_checks.custom_checks[].instructions` | 1 ~ 10,000 |
| `reviews.post_merge_actions[].name` | 1 ~ 100 |
| `reviews.post_merge_actions[].prompt` | 1 ~ 10,000 |
| `chat.integrations.jira.issue_template` | ≤ 3,000 |
| `knowledge_base.linked_repositories[].instructions` | ≤ 2,000 |
| `code_generation.*.path_instructions[].instructions` | ≤ 20,000 |
| `issue_enrichment.labeling.labeling_instructions[].instructions` | ≤ 20,000 |

## enum 값 집합

- `language`, `code_generation.docstrings.language`: 97개 ISO 코드. 기본 `en-US`. **`ko`, `ko-KR` 포함**
- `reviews.profile`: `quiet` | `chill`(기본) | `assertive`
- `reviews.suggested_reviewers_instructions[].reviewers[].type`: `user`(기본) | `group`
- `reviews.pre_merge_checks.*.mode`: `off` | `warning`(기본) | `error`
- `reviews.tools.languagetool.level`: `default`(기본) | (기타)
- `reviews.tools.phpstan.level`: `default`(기본) | (기타)
- `knowledge_base.learnings.scope`, `issues.scope`, `pull_requests.scope`: `auto`(기본) | `global` | `local`
- `knowledge_base.jira.usage`, `linear.usage`, `mcp.usage`, `chat.integrations.*.usage`: `auto`(기본) | `enabled` | `disabled`
- `knowledge_base.automatic_linking_mode`: `auto` | `enabled` | `disabled`(**기본**)

## 수치 제약

- `reviews.auto_review.auto_pause_after_reviewed_commits`: 기본 **5**
- `reviews.pre_merge_checks.docstrings.threshold`: 기본 **80**
- `knowledge_base.learnings.approval_delay`: 기본 **0**, 범위 0~30 (일)

## 전체 키 · 타입 · 기본값

> 중첩 키는 직전 `object` 타입 키의 하위다. awk 추출이라 섹션 경계에 소수의 인접 오류가 있을 수 있으므로, JSON Schema 작성 시 원문(`reference/configuration`)을 나란히 대조할 것.

| 섹션 | 키 | 타입 | 기본값 | 제약 |
|---|---|---|---|---|
| General settings | `language` | enum | `"en-US"` | (위 enum 절 참조) |
| General settings | `tone_instructions` | string | `""` | Max length: 250 |
| General settings | `early_access` | boolean | `false` | — |
| Reviews | `enable_free_tier` | boolean | `true` | — |
| Reviews | `profile` | enum | `"chill"` | (위 enum 절 참조) |
| Reviews | `request_changes_workflow` | boolean | `false` | — |
| Reviews | `high_level_summary` | boolean | `true` | — |
| Reviews | `high_level_summary_instructions` | string | `""` | — |
| Reviews | `high_level_summary_placeholder` | string | `"@coderabbitai summary"` | — |
| Reviews | `high_level_summary_in_walkthrough` | boolean | `false` | — |
| Reviews | `auto_title_placeholder` | string | `"@coderabbitai"` | — |
| Reviews | `auto_title_instructions` | string | `""` | — |
| Reviews | `review_status` | boolean | `true` | — |
| Reviews | `review_details` | boolean | `false` | — |
| Reviews | `review_progress` | boolean | `true` | — |
| Reviews | `commit_status` | boolean | `true` | — |
| Reviews | `fail_commit_status` | boolean | `false` | — |
| Reviews | `collapse_walkthrough` | boolean | `true` | — |
| Reviews | `changed_files_summary` | boolean | `true` | — |
| Reviews | `sequence_diagrams` | boolean | `true` | — |
| Reviews | `estimate_code_review_effort` | boolean | `true` | — |
| Reviews | `assess_linked_issues` | boolean | `true` | — |
| Reviews | `related_issues` | boolean | `true` | — |
| Reviews | `related_prs` | boolean | `true` | — |
| Reviews | `suggested_labels` | boolean | `true` | — |
| Reviews | `labeling_instructions` | array of object | `[]` | — |
| Reviews | `label` | string | — | — |
| Reviews | `instructions` | string | — | Max length: 3000 |
| Reviews | `mutually_exclusive_groups` | object | `{}` | — |
| Reviews | `auto_apply_labels` | boolean | `false` | — |
| Reviews | `suggested_reviewers` | boolean | `true` | — |
| Reviews | `auto_assign_reviewers` | boolean | `false` | — |
| Reviews | `suggested_reviewers_instructions` | array of object | `[]` | — |
| Reviews | `reviewers` | array of object | — | — |
| Reviews | `handle` | string | — | — |
| Reviews | `type` | enum | `"user"` | — |
| Reviews | `instructions` | string | — | Min length: 1, Max length: 3000 |
| Reviews | `in_progress_fortune` | boolean | `true` | — |
| Reviews | `poem` | boolean | `false` | — |
| Reviews | `enable_prompt_for_ai_agents` | boolean | `true` | — |
| Reviews | `path_filters` | array of string | `[]` | — |
| Reviews | `path_instructions` | array of object | `[]` | — |
| Reviews | `path` | string | — | — |
| Reviews | `instructions` | string | — | Max length: 20000 |
| Reviews | `abort_on_close` | boolean | `true` | — |
| Reviews | `disable_cache` | boolean | `false` | — |
| Reviews | `slop_detection` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `include_all_authors` | boolean | `false` | — |
| Reviews | `label` | string | — | — |
| Reviews | `auto_review` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `description_keyword` | string | `""` | — |
| Reviews | `auto_incremental_review` | boolean | `true` | — |
| Reviews | `auto_pause_after_reviewed_commits` | integer | `5` | — |
| Reviews | `ignore_title_keywords` | array of string | `[]` | — |
| Reviews | `labels` | array of string | `[]` | — |
| Reviews | `drafts` | boolean | `false` | — |
| Reviews | `base_branches` | array of string | `[]` | — |
| Reviews | `ignore_usernames` | array of string | `[]` | — |
| Reviews | `finishing_touches` | object | `{}` | — |
| Reviews | `docstrings` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `unit_tests` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `simplify` | object | `{}` | — |
| Reviews | `enabled` | boolean | `false` | — |
| Reviews | `autofix` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `fix_ci` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `resolve_merge_conflict` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `custom` | array of object | `[]` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `name` | string | `""` | Min length: 1, Max length: 100 |
| Reviews | `instructions` | string | `""` | Min length: 1, Max length: 10000 |
| Reviews | `pre_merge_checks` | object | `{}` | — |
| Reviews | `override_requested_reviewers_only` | boolean | `false` | — |
| Reviews | `docstrings` | object | `{}` | — |
| Reviews | `mode` | enum | `"warning"` | — |
| Reviews | `threshold` | number | `80` | — |
| Reviews | `title` | object | `{}` | — |
| Reviews | `mode` | enum | `"warning"` | — |
| Reviews | `requirements` | string | `""` | — |
| Reviews | `description` | object | `{}` | — |
| Reviews | `mode` | enum | `"warning"` | — |
| Reviews | `issue_assessment` | object | `{}` | — |
| Reviews | `mode` | enum | `"warning"` | — |
| Reviews | `custom_checks` | array of object | `[]` | — |
| Reviews | `mode` | enum | `"warning"` | — |
| Reviews | `name` | string | `""` | Min length: 1, Max length: 50 |
| Reviews | `instructions` | string | `""` | Min length: 1, Max length: 10000 |
| Reviews | `post_merge_actions` | array of object | `[]` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `name` | string | `""` | Min length: 1, Max length: 100 |
| Reviews | `prompt` | string | `""` | Min length: 1, Max length: 10000 |
| Reviews | `tools` | object | `{}` | — |
| Reviews | `ast-grep` | object | `{}` | — |
| Reviews | `rule_dirs` | array of string | `[]` | — |
| Reviews | `util_dirs` | array of string | `[]` | — |
| Reviews | `essential_rules` | boolean | `true` | — |
| Reviews | `packages` | array of string | `[]` | — |
| Reviews | `shellcheck` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `ruff` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `markdownlint` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `github-checks` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `languagetool` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `enabled_rules` | array of string | `[]` | — |
| Reviews | `disabled_rules` | array of string | `[]` | — |
| Reviews | `enabled_categories` | array of string | `[]` | — |
| Reviews | `disabled_categories` | array of string | `[]` | — |
| Reviews | `enabled_only` | boolean | `false` | — |
| Reviews | `level` | enum | `"default"` | — |
| Reviews | `biome` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `hadolint` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `swiftlint` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `config_file` | string | — | — |
| Reviews | `phpstan` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `level` | enum | `"default"` | — |
| Reviews | `phpmd` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `phpcs` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `golangci-lint` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `config_file` | string | — | — |
| Reviews | `yamllint` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `gitleaks` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `trufflehog` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `checkov` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `tflint` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `detekt` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `config_file` | string | — | — |
| Reviews | `eslint` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `config_file` | string | — | — |
| Reviews | `e18e` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `flake8` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `fbinfer` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `enable_java` | boolean | `false` | — |
| Reviews | `fortitudeLint` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `rubocop` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `buf` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `regal` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `actionlint` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `zizmor` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `pmd` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `config_file` | string | — | — |
| Reviews | `clang` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `cppcheck` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `vale` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `verilator` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `opengrep` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `semgrep` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `config_file` | string | — | — |
| Reviews | `circleci` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `clippy` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `sqlfluff` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `config_file` | string | — | — |
| Reviews | `squawk` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `trivy` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `prismaLint` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `pylint` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `oxc` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `shopifyThemeCheck` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `luacheck` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `brakeman` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `dotenvLint` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `htmlhint` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `stylelint` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `checkmake` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `osvScanner` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `oasdiff` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `reactDoctor` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `presidio` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `blinter` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `smartyLint` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `emberTemplateLint` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `skillspector` | object | `{}` | — |
| Reviews | `enabled` | boolean | `true` | — |
| Reviews | `psscriptanalyzer` | object | `{}` | — |
| Chat | `enabled` | boolean | `true` | — |
| Chat | `art` | boolean | `true` | — |
| Chat | `allow_non_org_members` | boolean | `true` | — |
| Chat | `auto_reply` | boolean | `true` | — |
| Chat | `integrations` | object | `{}` | — |
| Chat | `jira` | object | `{}` | — |
| Chat | `usage` | enum | `"auto"` | — |
| Chat | `issue_template` | string | `""` | Max length: 3000 |
| Chat | `linear` | object | `{}` | — |
| Knowledge base | `usage` | enum | `"auto"` | — |
| Knowledge base | `opt_out` | boolean | `false` | — |
| Knowledge base | `web_search` | object | `{}` | — |
| Knowledge base | `enabled` | boolean | `true` | — |
| Knowledge base | `code_guidelines` | object | `{}` | — |
| Knowledge base | `enabled` | boolean | `true` | — |
| Knowledge base | `filePatterns` | array of object | `[]` | — |
| Knowledge base | `learnings` | object | `{}` | — |
| Knowledge base | `scope` | enum | `"auto"` | — |
| Knowledge base | `approval_delay` | integer | `0` | — |
| Knowledge base | `issues` | object | `{}` | — |
| Knowledge base | `scope` | enum | `"auto"` | — |
| Knowledge base | `jira` | object | `{}` | — |
| Knowledge base | `usage` | enum | `"auto"` | — |
| Knowledge base | `project_keys` | array of string | `[]` | — |
| Knowledge base | `excluded_project_keys` | array of string | `[]` | — |
| Knowledge base | `linear` | object | `{}` | — |
| Knowledge base | `usage` | enum | `"auto"` | — |
| Knowledge base | `team_keys` | array of string | `[]` | — |
| Knowledge base | `pull_requests` | object | `{}` | — |
| Knowledge base | `scope` | enum | `"auto"` | — |
| Knowledge base | `mcp` | object | `{}` | — |
| Knowledge base | `usage` | enum | `"auto"` | — |
| Knowledge base | `disabled_servers` | array of string | — | — |
| Knowledge base | `automatic_linking_mode` | enum | `"disabled"` | (위 enum 절 참조) |
| Knowledge base | `automatic_repository_linking` | boolean | `false` | — |
| Knowledge base | `linked_repositories` | array of object | `[]` | — |
| Knowledge base | `repository` | string | — | — |
| Code generation | `instructions` | string | `""` | Max length: 2000 |
| Code generation | `docstrings` | object | `{"path_instructions":[]}` | — |
| Code generation | `language` | enum | `"en-US"` | — |
| Code generation | `path_instructions` | array of object | `[]` | — |
| Code generation | `path` | string | — | — |
| Code generation | `instructions` | string | — | Max length: 20000 |
| Code generation | `unit_tests` | object | `{"path_instructions":[]}` | — |
| Code generation | `path_instructions` | array of object | `[]` | — |
| Code generation | `path` | string | — | — |
| Issue enrichment | `instructions` | string | — | Max length: 20000 |
| Issue enrichment | `auto_enrich` | object | `{}` | — |
| Issue enrichment | `enabled` | boolean | `false` | — |
| Issue enrichment | `planning` | object | `{}` | — |
| Issue enrichment | `enabled` | boolean | `true` | — |
| Issue enrichment | `auto_planning` | object | `{}` | — |
| Issue enrichment | `enabled` | boolean | `true` | — |
| Issue enrichment | `labels` | array of string | `[]` | — |
| Issue enrichment | `labeling` | object | `{}` | — |
| Issue enrichment | `labeling_instructions` | array of object | `[]` | — |
| Issue enrichment | `label` | string | — | — |
| Issue enrichment | `instructions` | string | — | Max length: 3000 |
| Related resources | `auto_apply_labels` | boolean | `false` | — |
