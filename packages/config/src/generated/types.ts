/**
 * 이 파일은 자동 생성된다. 직접 수정하지 말 것.
 * 생성: pnpm --filter @veriqo/config gen:types
 * 정본: schema/coderabbit-schema.v2.json (ADR-0006)
 */

export interface CodeRabbitConfig {
  /**
   * Set the language for reviews by using the corresponding ISO language code.
   */
  language?:
    | 'de'
    | 'de-DE'
    | 'de-AT'
    | 'de-CH'
    | 'en'
    | 'en-US'
    | 'en-AU'
    | 'en-GB'
    | 'en-CA'
    | 'en-NZ'
    | 'en-ZA'
    | 'es'
    | 'es-AR'
    | 'fr'
    | 'fr-CA'
    | 'fr-CH'
    | 'fr-BE'
    | 'nl'
    | 'nl-BE'
    | 'pt-AO'
    | 'pt'
    | 'pt-BR'
    | 'pt-MZ'
    | 'pt-PT'
    | 'ar'
    | 'ast-ES'
    | 'ast'
    | 'be-BY'
    | 'be'
    | 'br-FR'
    | 'br'
    | 'ca-ES'
    | 'ca'
    | 'ca-ES-valencia'
    | 'ca-ES-balear'
    | 'da-DK'
    | 'da'
    | 'de-DE-x-simple-language'
    | 'el-GR'
    | 'el'
    | 'eo'
    | 'fa'
    | 'ga-IE'
    | 'ga'
    | 'gl-ES'
    | 'gl'
    | 'it'
    | 'ja-JP'
    | 'ja'
    | 'km-KH'
    | 'km'
    | 'ko-KR'
    | 'ko'
    | 'pl-PL'
    | 'pl'
    | 'ro-RO'
    | 'ro'
    | 'ru-RU'
    | 'ru'
    | 'sk-SK'
    | 'sk'
    | 'sl-SI'
    | 'sl'
    | 'sv'
    | 'ta-IN'
    | 'ta'
    | 'tl-PH'
    | 'tl'
    | 'tr'
    | 'uk-UA'
    | 'uk'
    | 'zh-CN'
    | 'zh'
    | 'zh-TW'
    | 'crh-UA'
    | 'crh'
    | 'cs-CZ'
    | 'cs'
    | 'nb'
    | 'no'
    | 'nl-NL'
    | 'de-DE-x-simple-language-DE'
    | 'es-ES'
    | 'it-IT'
    | 'fa-IR'
    | 'sv-SE'
    | 'de-LU'
    | 'fr-FR'
    | 'bg-BG'
    | 'bg'
    | 'he-IL'
    | 'he'
    | 'hi-IN'
    | 'hi'
    | 'vi-VN'
    | 'vi'
    | 'th-TH'
    | 'th'
    | 'bn-BD'
    | 'bn'
  /**
   * Set the tone of reviews and chat. Example: 'You must talk like Mr. T. I pity the fool who doesn't!'
   */
  tone_instructions?: string
  /**
   * Enable early-access features.
   */
  early_access?: boolean
  /**
   * Enable free tier features for users not on a paid plan.
   */
  enable_free_tier?: boolean
  /**
   * Inheritance | Use parent settings for any values not defined here. Inheritance only propagates upward if enabled at each level.
   */
  inheritance?: boolean
  /**
   * Settings related to reviews.
   */
  reviews?: {
    /**
     * Set the review profile: quiet for only the most important feedback, chill for balanced feedback, assertive for more feedback (which may feel nitpicky).
     */
    profile?: 'quiet' | 'chill' | 'assertive'
    /**
     * Automatically approve when CodeRabbit’s comments are resolved, the latest commit has been reviewed, and no pre-merge checks are failing. Note: In GitLab, all discussions must be resolved.
     */
    request_changes_workflow?: boolean
    /**
     * Generate a high-level summary of the changes in the PR description or walkthrough.
     */
    high_level_summary?: boolean
    /**
     * By default, CodeRabbit generates release notes in the description. Use this to customize the summary content and format. Example: 'Create concise release notes as a bullet-point list, followed by a Markdown table showing lines added and removed by each contributing author.' Note: Use `high_level_summary_in_walkthrough` to place the summary in the walkthrough instead of the description.
     */
    high_level_summary_instructions?: string
    /**
     * Placeholder in the PR description that CodeRabbit replaces with the high-level summary. If `high_level_summary` is false, the summary is still generated when this placeholder is present.
     */
    high_level_summary_placeholder?: string
    /**
     * Include the high-level summary in the walkthrough comment.
     */
    high_level_summary_in_walkthrough?: boolean
    /**
     * Add this keyword to the PR title to auto-generate a title.
     */
    auto_title_placeholder?: string
    /**
     * Auto Title Instructions | Customize how CodeRabbit generates the PR title.
     */
    auto_title_instructions?: string
    /**
     * Post review status messages (e.g., when a review is skipped) in the walkthrough summary comment.
     */
    review_status?: boolean
    /**
     * Post review details (ignored files, extra context used, suppressed comments, etc.).
     */
    review_details?: boolean
    /**
     * Publish the canonical user-facing review status and progress updates (GitHub progress reports/check runs today; other platform equivalents may follow).
     */
    review_progress?: boolean
    /**
     * Mirror review progress using legacy commit statuses for compatibility with required checks and existing automations. This setting is only used when review_progress is disabled.
     */
    commit_status?: boolean
    /**
     * On review errors, fail the active outward review status surface. When review_progress is enabled this applies to progress reporting; otherwise it applies to the legacy commit-status mirror when enabled.
     */
    fail_commit_status?: boolean
    /**
     * Wrap the walkthrough in a Markdown collapsible section.
     */
    collapse_walkthrough?: boolean
    /**
     * Include a summary of the changed files in the walkthrough.
     */
    changed_files_summary?: boolean
    /**
     * Include sequence diagrams in the walkthrough.
     */
    sequence_diagrams?: boolean
    /**
     * Include an estimated code review effort in the walkthrough.
     */
    estimate_code_review_effort?: boolean
    /**
     * Include an assessment of how well the changes address linked issues in the walkthrough.
     */
    assess_linked_issues?: boolean
    /**
     * Include potentially related issues in the walkthrough.
     */
    related_issues?: boolean
    /**
     * Related PRs | Include potentially related PRs in the walkthrough.
     */
    related_prs?: boolean
    /**
     * Suggest labels based on the changes, and include them in the walkthrough.
     */
    suggested_labels?: boolean
    /**
     * Labeling Instructions | Define allowed labels and when to suggest them. When provided, CodeRabbit suggests only from this list (still informed by prior PRs); when empty, suggestions rely entirely on prior PRs.
     */
    labeling_instructions?: {
      /**
       * Label to suggest for the PR. Example: frontend
       */
      label: string
      /**
       * Instructions for the label. Example: Apply when the PR contains changes to React components.
       */
      instructions: string
    }[]
    /**
     * Mutually Exclusive Groups | Define labels that should not coexist. Example: `{ risk: ['critical', 'high', 'medium', 'low'] }`.
     */
    mutually_exclusive_groups?: {
      /**
       * @minItems 2
       */
      [k: string]: [string, string, ...string[]]
    }
    /**
     * Automatically apply suggested labels to the PR.
     */
    auto_apply_labels?: boolean
    /**
     * Suggest reviewers based on the changes, and include them in the walkthrough.
     */
    suggested_reviewers?: boolean
    /**
     * Automatically assign the suggested reviewers to the PR.
     */
    auto_assign_reviewers?: boolean
    /**
     * Reviewer Instructions | Map reviewers (users or team) to PR scenarios where they should be assigned. When empty, suggestions rely on prior PRs. Team handles are supported only on GitHub.
     */
    suggested_reviewers_instructions?: {
      /**
       * List of reviewers to assign when the PR matches the instructions below. Each entry pairs a handle (username or team slug) with its type (user or group).
       *
       * @minItems 1
       */
      reviewers: [
        {
          /**
           * Reviewer username or team slug to assign. Example: security-pdl
           */
          handle: string
          /**
           * Whether the reviewer is an individual user or a team/group.
           */
          type?: 'user' | 'group'
        },
        ...{
          /**
           * Reviewer username or team slug to assign. Example: security-pdl
           */
          handle: string
          /**
           * Whether the reviewer is an individual user or a team/group.
           */
          type?: 'user' | 'group'
        }[],
      ]
      /**
       * Instructions for when to assign these reviewers. Example: Assign when the PR contains Windows registry changes.
       */
      instructions: string
    }[]
    /**
     * Post a fortune message while the review is running.
     */
    in_progress_fortune?: boolean
    /**
     * Generate a poem in the walkthrough comment.
     */
    poem?: boolean
    /**
     * Prompt for AI Agents | Include the '🤖 Prompt for AI Agents' section in inline review comments to provide codegen instructions for AI agents.
     */
    enable_prompt_for_ai_agents?: boolean
    /**
     * Specify file patterns to include or exclude in a review using glob patterns (e.g., `!dist/**`, `src/**`). These patterns also apply to 'git sparse-checkout', including specified patterns and ignoring excluded ones (starting with '!') when cloning the repository.
     */
    path_filters?: string[]
    /**
     * Path Instructions | Add path-specific guidance for code review.
     */
    path_instructions?: {
      /**
       * File path glob pattern. Example: `** /*.js`.
       */
      path: string
      /**
       * Additional review guidance for matching paths.
       */
      instructions: string
    }[]
    /**
     * Abort the in-progress review if the PR is closed or merged.
     */
    abort_on_close?: boolean
    /**
     * Disable caching of code and dependencies; fetch them fresh on each run.
     */
    disable_cache?: boolean
    /**
     * Anti-Slop | Settings for detecting and managing spam or low-quality PRs on GitHub. Available for public repositories on all plans and private repositories on the Essentials plan and above.
     */
    slop_detection?: {
      /**
       * Enable or disable slop and low-quality PR detection.
       */
      enabled?: boolean
      /**
       * Run slop detection for all PR authors, including collaborators, contributors, organization members, and repository owners.
       */
      include_all_authors?: boolean
      /**
       * Label to apply to the PR when it is classified as slop. Example: slop
       */
      label?: string
    }
    auto_review?: {
      /**
       * Automatic Review | Review PRs automatically.
       */
      enabled?: boolean
      /**
       * Keyword in the PR description that triggers a review when automatic reviews are disabled. If `enabled` is false and this field is not empty, CodeRabbit reviews the PR only when this keyword is present in the description.
       */
      description_keyword?: string
      /**
       * Incremental Review | Re-run the review on each push.
       */
      auto_incremental_review?: boolean
      /**
       * Auto Pause After Reviewed Commits | Pause automatic reviews after this many reviewed commits since the last pause. Set to 0 to disable.
       */
      auto_pause_after_reviewed_commits?: number
      /**
       * Skip reviews when the PR title contains any of these keywords (case-insensitive).
       */
      ignore_title_keywords?: string[]
      /**
       * Labels that control which PRs are reviewed. Labels starting with '!' are negative matches. Examples: ['bug', 'feature'] reviews PRs with either label. ['!wip'] reviews all PRs except those labeled 'wip' when automatic reviews are enabled. ['bug', '!wip'] reviews PRs labeled 'bug' but not 'wip'. When `enabled` is false, a positive label match (for example ['review-ready']) triggers a review; negative-only labels such as ['!wip'] remain exclusion filters and do not opt PRs in by themselves.
       */
      labels?: string[]
      /**
       * Include draft PRs.
       */
      drafts?: boolean
      /**
       * Base branches (other than the default branch) to review. Accepts regex patterns. Use '.*' to match all branches.
       */
      base_branches?: string[]
      /**
       * Skip reviews for PRs authored by these usernames (exact match; not email addresses).
       */
      ignore_usernames?: string[]
    }
    finishing_touches?: {
      /**
       * Docstrings | Configure docstring generation.
       */
      docstrings?: {
        /**
         * Docstrings | Enable the docstrings finishing touch (trigger via the 📝 Generate docstrings checkbox or `@coderabbitai generate docstrings`). CodeRabbit generates or improves docstrings for functions changed in the PR and opens a follow-up PR containing the docstring edits.
         */
        enabled?: boolean
      }
      /**
       * Unit Tests | Configure unit test generation.
       */
      unit_tests?: {
        /**
         * Unit Tests | Generate unit tests for changes in PRs.
         */
        enabled?: boolean
      }
      /**
       * Simplify | Configure code simplification.
       */
      simplify?: {
        /**
         * Simplify | Enable the simplify finishing touch (trigger via the ✨ Simplify code checkbox). CodeRabbit reviews changed code for reuse, quality, and efficiency, then applies targeted improvements.
         */
        enabled?: boolean
      }
      /**
       * Autofix | Configure autofix behavior.
       */
      autofix?: {
        /**
         * Autofix | Enable the autofix finishing touch (trigger via the 🪄 Autofix checkboxes under review comments or the `@coderabbitai autofix` command). When disabled, the autofix checkboxes are hidden, the command is removed from help, and CodeRabbit declines `@coderabbitai autofix` requests.
         */
        enabled?: boolean
      }
      /**
       * Fix Failing CI | Configure the CI fixer.
       */
      fix_ci?: {
        /**
         * Fix Failing CI | Enable the fix-ci finishing touch on GitHub and Azure DevOps; requires a Team plan. When CI failures are attributed to the current pull request, Finishing Touches offers the delivery modes supported by the repository. Where both modes are available, it offers mutually exclusive stacked-pull-request and direct-commit options; where stacked-pull-request delivery is unavailable but direct commits are supported, it offers direct commit only. The `@coderabbitai fix-ci` command requests a stacked pull request by default, but commits in place on a CodeRabbit-authored pull request to avoid creating another stacked pull request. Use `@coderabbitai fix-ci commit` to request a direct commit. When disabled, both commands are removed from help and CodeRabbit declines fix-ci requests.
         */
        enabled?: boolean
      }
      /**
       * Resolve Merge Conflicts | Configure the merge-conflict resolver.
       */
      resolve_merge_conflict?: {
        /**
         * Resolve Merge Conflicts | Enable the merge-conflict resolver (trigger via `@coderabbitai resolve merge conflict`). CodeRabbit analyzes the intent behind both sides of a conflict and commits a resolution to your branch. When disabled, the command is removed from help and CodeRabbit declines resolution requests. Available on GitHub and GitLab; requires a Team plan.
         */
        enabled?: boolean
      }
      /**
       * Custom Recipes | Define custom finishing touch recipes up to your plan limit. Trigger a recipe with `@coderabbitai run <recipe name>`.
       *
       * @maxItems 20
       */
      custom?:
        | []
        | [
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
          ]
        | [
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
          ]
        | [
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
          ]
        | [
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
          ]
        | [
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
          ]
        | [
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
          ]
        | [
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
          ]
        | [
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
          ]
        | [
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
          ]
        | [
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
          ]
        | [
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
          ]
        | [
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
          ]
        | [
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
          ]
        | [
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
          ]
        | [
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
          ]
        | [
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
          ]
        | [
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
          ]
        | [
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
          ]
        | [
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
          ]
        | [
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
            {
              /**
               * Enabled | Enable this custom finishing touch recipe.
               */
              enabled?: boolean
              /**
               * Name | Recipe name used in commands (for example: `@coderabbitai run cleanup stale imports`). Run with `@coderabbitai run <recipe name>`.
               */
              name?: string
              /**
               * Instructions | Describe what this recipe should do. Trigger with `@coderabbitai run <recipe name>` or the checkbox under "✨ Finishing Touches". CodeRabbit provides PR context and runs this with an agent.
               */
              instructions?: string
            },
          ]
    }
    pre_merge_checks?: {
      /**
       * Override Requested Reviewers Only | When enabled, only requested reviewers (and not the pull request author) can override/ignore failing pre-merge checks.
       */
      override_requested_reviewers_only?: boolean
      /**
       * Docstring Coverage | Check that docstring coverage meets the configured threshold.
       */
      docstrings?: {
        /**
         * Mode | Enforcement level: `off` disables the check, `warning` posts a warning, and `error` requires resolution before merging. If the request-changes workflow is enabled, `error` can block the PR until the check passes.
         */
        mode?: 'off' | 'warning' | 'error'
        /**
         * Threshold | Minimum docstring coverage (%) required to pass.
         */
        threshold?: number
      }
      /**
       * Title Check | Validate the PR title against the requirements.
       */
      title?: {
        /**
         * Mode | Enforcement level: `off` disables the check, `warning` posts a warning, and `error` requires resolution before merging. If the request-changes workflow is enabled, `error` can block the PR until the check passes.
         */
        mode?: 'off' | 'warning' | 'error'
        /**
         * Requirements | Describe title requirements. Example: 'Title should be concise and descriptive, ideally under 50 characters.'
         */
        requirements?: string
      }
      /**
       * Description Check | Check that the PR description follows best practices.
       */
      description?: {
        /**
         * Mode | Enforcement level: `off` disables the check, `warning` posts a warning, and `error` requires resolution before merging. If the request-changes workflow is enabled, `error` can block the PR until the check passes.
         */
        mode?: 'off' | 'warning' | 'error'
      }
      /**
       * Linked Issue Assessment | Assess how well the PR addresses linked issues.
       */
      issue_assessment?: {
        /**
         * Mode | Enforcement level: `off` disables the check, `warning` posts a warning, and `error` requires resolution before merging. If the request-changes workflow is enabled, `error` can block the PR until the check passes.
         */
        mode?: 'off' | 'warning' | 'error'
      }
      /**
       * Custom Pre-merge Checks | Define custom checks that must pass before merging. Each check needs a unique name (≤50 chars) and deterministic instructions (≤10,000 chars).
       *
       * @maxItems 50
       */
      custom_checks?: {
        /**
         * Mode | Enforcement level: `off` disables the check, `warning` posts a warning, and `error` requires resolution before merging. If the request-changes workflow is enabled, `error` can block the PR until the check passes.
         */
        mode?: 'off' | 'warning' | 'error'
        /**
         * Name | Display name (max 50 characters).
         */
        name?: string
        /**
         * Instructions | Deterministic pass/fail criteria (max 10,000 characters).
         */
        instructions?: string
      }[]
    }
    /**
     * Custom Post-merge Actions | Define custom actions to run after merging. Each action needs a unique name (≤100 chars) and a deterministic prompt (≤10,000 chars).
     *
     * @maxItems 5
     */
    post_merge_actions?:
      | []
      | [
          {
            /**
             * Enabled | Run this action after a PR is merged.
             */
            enabled?: boolean
            /**
             * Name | Display name (max 100 characters).
             */
            name?: string
            /**
             * Prompt | Deterministic instructions describing the action to perform (max 10,000 characters).
             */
            prompt?: string
          },
        ]
      | [
          {
            /**
             * Enabled | Run this action after a PR is merged.
             */
            enabled?: boolean
            /**
             * Name | Display name (max 100 characters).
             */
            name?: string
            /**
             * Prompt | Deterministic instructions describing the action to perform (max 10,000 characters).
             */
            prompt?: string
          },
          {
            /**
             * Enabled | Run this action after a PR is merged.
             */
            enabled?: boolean
            /**
             * Name | Display name (max 100 characters).
             */
            name?: string
            /**
             * Prompt | Deterministic instructions describing the action to perform (max 10,000 characters).
             */
            prompt?: string
          },
        ]
      | [
          {
            /**
             * Enabled | Run this action after a PR is merged.
             */
            enabled?: boolean
            /**
             * Name | Display name (max 100 characters).
             */
            name?: string
            /**
             * Prompt | Deterministic instructions describing the action to perform (max 10,000 characters).
             */
            prompt?: string
          },
          {
            /**
             * Enabled | Run this action after a PR is merged.
             */
            enabled?: boolean
            /**
             * Name | Display name (max 100 characters).
             */
            name?: string
            /**
             * Prompt | Deterministic instructions describing the action to perform (max 10,000 characters).
             */
            prompt?: string
          },
          {
            /**
             * Enabled | Run this action after a PR is merged.
             */
            enabled?: boolean
            /**
             * Name | Display name (max 100 characters).
             */
            name?: string
            /**
             * Prompt | Deterministic instructions describing the action to perform (max 10,000 characters).
             */
            prompt?: string
          },
        ]
      | [
          {
            /**
             * Enabled | Run this action after a PR is merged.
             */
            enabled?: boolean
            /**
             * Name | Display name (max 100 characters).
             */
            name?: string
            /**
             * Prompt | Deterministic instructions describing the action to perform (max 10,000 characters).
             */
            prompt?: string
          },
          {
            /**
             * Enabled | Run this action after a PR is merged.
             */
            enabled?: boolean
            /**
             * Name | Display name (max 100 characters).
             */
            name?: string
            /**
             * Prompt | Deterministic instructions describing the action to perform (max 10,000 characters).
             */
            prompt?: string
          },
          {
            /**
             * Enabled | Run this action after a PR is merged.
             */
            enabled?: boolean
            /**
             * Name | Display name (max 100 characters).
             */
            name?: string
            /**
             * Prompt | Deterministic instructions describing the action to perform (max 10,000 characters).
             */
            prompt?: string
          },
          {
            /**
             * Enabled | Run this action after a PR is merged.
             */
            enabled?: boolean
            /**
             * Name | Display name (max 100 characters).
             */
            name?: string
            /**
             * Prompt | Deterministic instructions describing the action to perform (max 10,000 characters).
             */
            prompt?: string
          },
        ]
      | [
          {
            /**
             * Enabled | Run this action after a PR is merged.
             */
            enabled?: boolean
            /**
             * Name | Display name (max 100 characters).
             */
            name?: string
            /**
             * Prompt | Deterministic instructions describing the action to perform (max 10,000 characters).
             */
            prompt?: string
          },
          {
            /**
             * Enabled | Run this action after a PR is merged.
             */
            enabled?: boolean
            /**
             * Name | Display name (max 100 characters).
             */
            name?: string
            /**
             * Prompt | Deterministic instructions describing the action to perform (max 10,000 characters).
             */
            prompt?: string
          },
          {
            /**
             * Enabled | Run this action after a PR is merged.
             */
            enabled?: boolean
            /**
             * Name | Display name (max 100 characters).
             */
            name?: string
            /**
             * Prompt | Deterministic instructions describing the action to perform (max 10,000 characters).
             */
            prompt?: string
          },
          {
            /**
             * Enabled | Run this action after a PR is merged.
             */
            enabled?: boolean
            /**
             * Name | Display name (max 100 characters).
             */
            name?: string
            /**
             * Prompt | Deterministic instructions describing the action to perform (max 10,000 characters).
             */
            prompt?: string
          },
          {
            /**
             * Enabled | Run this action after a PR is merged.
             */
            enabled?: boolean
            /**
             * Name | Display name (max 100 characters).
             */
            name?: string
            /**
             * Prompt | Deterministic instructions describing the action to perform (max 10,000 characters).
             */
            prompt?: string
          },
        ]
    /**
     * Tools that provide additional context to code reviews.
     */
    tools?: {
      /**
       * Enable ast-grep | ast-grep is a code analysis tool that helps you to find patterns in your codebase using abstract syntax trees patterns. | v0.45.3
       */
      'ast-grep'?: {
        /**
         * List of rules directories.
         */
        rule_dirs?: string[]
        /**
         * List of utils directories.
         */
        util_dirs?: string[]
        /**
         * Use ast-grep essentials package.
         */
        essential_rules?: boolean
        /**
         * Predefined packages to be used.
         */
        packages?: string[]
      }
      /**
       * ShellCheck is a static analysis tool that finds bugs in your shell scripts.
       */
      shellcheck?: {
        /**
         * Enable ShellCheck | ShellCheck is a static analysis tool that finds bugs in your shell. | Enable ShellCheck integration. | v0.11.0
         */
        enabled?: boolean
      }
      /**
       * Ruff is a Python linter and code formatter.
       */
      ruff?: {
        /**
         * Enable Ruff | Ruff is a Python linter and code formatter. |  Enable Ruff integration. | v0.16.4
         */
        enabled?: boolean
      }
      /**
       * markdownlint-cli2 is a static analysis tool to enforce standards and consistency for Markdown files.
       */
      markdownlint?: {
        /**
         * Enable markdownlint | markdownlint-cli2 is a static analysis tool to enforce standards and consistency for Markdown files. | Enable markdownlint integration. | v0.23.2
         */
        enabled?: boolean
      }
      /**
       * GitHub Checks integration configuration.
       */
      'github-checks'?: {
        /**
         * Enable GitHub Checks
         * 			| Enable integration, defaults to true
         * 			| Enable GitHub Checks integration.
         */
        enabled?: boolean
      }
      /**
       * LanguageTool is a style and grammar checker for 30+ languages.
       */
      languagetool?: {
        /**
         * Enable LanguageTool | Enable LanguageTool integration.
         */
        enabled?: boolean
        /**
         * IDs of rules to be enabled. The rule won't run unless 'level' is set to a level that activates the rule.
         */
        enabled_rules?: string[]
        /**
         * IDs of rules to be disabled. Note: EN_UNPAIRED_BRACKETS, and EN_UNPAIRED_QUOTES are always disabled.
         */
        disabled_rules?: string[]
        /**
         * IDs of categories to be enabled.
         */
        enabled_categories?: string[]
        /**
         * IDs of categories to be disabled. Note: TYPOS, TYPOGRAPHY, and CASING are always disabled.
         */
        disabled_categories?: string[]
        /**
         * Only the rules and categories whose IDs are specified with 'enabledRules' or 'enabledCategories' are enabled.
         */
        enabled_only?: boolean
        /**
         * If set to 'picky', additional rules will be activated, i.e. rules that you might only find useful when checking formal text.
         */
        level?: 'default' | 'picky'
      }
      /**
       * Biome is a fast formatter, linter, and analyzer for web projects.
       */
      biome?: {
        /**
         * Enable Biome | Biome is a fast formatter, linter, and analyzer for web projects. | Enable Biome integration. | v2.5.10
         */
        enabled?: boolean
      }
      /**
       * Hadolint is a Dockerfile linter.
       */
      hadolint?: {
        /**
         * Enable Hadolint | Hadolint is a Dockerfile linter. | Enable Hadolint integration. | v2.15.1
         */
        enabled?: boolean
      }
      /**
       * SwiftLint integration configuration object.
       */
      swiftlint?: {
        /**
         * Enable SwiftLint | SwiftLint is a Swift linter. | Enable SwiftLint integration. | v0.65.1
         */
        enabled?: boolean
        /**
         * Optional path to the SwiftLint configuration file relative to the repository. This is useful when the configuration file is named differently than the default '.swiftlint.yml' or '.swiftlint.yaml'.
         */
        config_file?: string
      }
      /**
       * PHPStan is a tool to analyze PHP code.
       */
      phpstan?: {
        /**
         * Enable PHPStan | PHPStan requires [config file](https://phpstan.org/config-reference#config-file) in your repository root. Please ensure that this file contains the `paths:` parameter. | v2.2.9
         */
        enabled?: boolean
        /**
         * Level | Specify the [rule level](https://phpstan.org/user-guide/rule-levels) to run. When set to `default`, the level is determined by the review profile: `chill` uses level 3 (real bugs only — return/property type mismatches, array offset errors) and `assertive` uses level 8 (adds dead code detection, argument type checking, null safety, and typehint checks). This setting is ignored if your configuration file already has a `level:` parameter.
         */
        level?: '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | 'default' | 'max'
      }
      /**
       * PHPMD is a tool to find potential problems in PHP code.
       */
      phpmd?: {
        /**
         * Enable PHPMD | PHPMD is a tool to find potential problems in PHP code. | v2.15.0
         */
        enabled?: boolean
      }
      /**
       * PHP CodeSniffer is a PHP linter and coding standard checker.
       */
      phpcs?: {
        /**
         * Enable PHP CodeSniffer | PHP CodeSniffer is a PHP linter and coding standard checker. | v3.13.6
         */
        enabled?: boolean
      }
      /**
       * golangci-lint is a fast linters runner for Go.
       */
      'golangci-lint'?: {
        /**
         * Enable golangci-lint | golangci-lint is a fast linters runner for Go. | Enable golangci-lint integration. | v2.13.2
         */
        enabled?: boolean
        /**
         * Optional path to the golangci-lint configuration file relative to the repository. Useful when the configuration file is named differently than the default '.golangci.yml', '.golangci.yaml', '.golangci.toml', '.golangci.json'.
         */
        config_file?: string
      }
      /**
       * YAMLlint is a linter for YAML files.
       */
      yamllint?: {
        /**
         * Enable YAMLlint | YAMLlint is a linter for YAML files. | Enable YAMLlint integration. | v1.37.1
         */
        enabled?: boolean
      }
      /**
       * Betterleaks is a secret scanner (an improved version of Gitleaks).
       */
      gitleaks?: {
        /**
         * Enable Betterleaks | Betterleaks is a secret scanner (an improved version of Gitleaks). | Enable Betterleaks integration. | v1.8.1
         */
        enabled?: boolean
      }
      /**
       * TruffleHog is a secret scanner with verification capabilities that can detect and verify secrets in code.
       */
      trufflehog?: {
        /**
         * Enable TruffleHog | TruffleHog is a secret scanner with verification capabilities. | Enable TruffleHog integration. | v3.96.0
         */
        enabled?: boolean
      }
      /**
       * Checkov is a static code analysis tool for infrastructure-as-code files.
       */
      checkov?: {
        /**
         * Enable Checkov | Checkov is a static code analysis tool for infrastructure-as-code files. | v3.3.13
         */
        enabled?: boolean
      }
      /**
       * TFLint is a Terraform linter for finding potential errors and enforcing best practices.
       */
      tflint?: {
        /**
         * Enable TFLint | TFLint is a Terraform linter for finding potential errors. | v0.64.0
         */
        enabled?: boolean
      }
      /**
       * Detekt is a static code analysis tool for Kotlin files.
       */
      detekt?: {
        /**
         * Enable detekt | detekt is a static code analysis tool for Kotlin files. | v1.23.8
         */
        enabled?: boolean
        /**
         * Optional path to the detekt configuration file relative to the repository.
         */
        config_file?: string
      }
      /**
       * ESLint is a static code analysis tool for JavaScript files.
       */
      eslint?: {
        /**
         * Enable ESLint | ESLint is a static code analysis tool for JavaScript files.
         */
        enabled?: boolean
        /**
         * Optional path to an ESLint configuration file relative to the repository. When set, this configuration is used for every file instead of discovering ESLint configurations recursively.
         */
        config_file?: string
        /**
         * @e18e/eslint-plugin modernization, performance, and dependency replacement checks.
         */
        e18e?: {
          /**
           * Enable @e18e/eslint-plugin | Detects dependencies with modern replacements, flags unmaintained packages, and suggests native API alternatives or lighter replacements | v0.8.0
           */
          enabled?: boolean
        }
      }
      /**
       * Flake8 is a Python linter that wraps PyFlakes, pycodestyle and Ned Batchelder's McCabe script.
       */
      flake8?: {
        /**
         * Enable Flake8 | Flake8 is a Python linter that wraps PyFlakes, pycodestyle and Ned Batchelder's McCabe script. | v7.3.0
         */
        enabled?: boolean
      }
      /**
       * Configuration for Infer to find bugs in Java and C/C++ code
       */
      fbinfer?: {
        /**
         * Enable Infer for static bug analysis in Java and C/C++ code | v1.3.0
         */
        enabled?: boolean
        /**
         * Enable Java analysis | Disabled by default because Java analysis may require compiling more than the changed files.
         */
        enable_java?: boolean
      }
      /**
       * Fortitude is a Fortran linter that checks for code quality and style issues.
       */
      fortitudeLint?: {
        /**
         * Enable Fortitude | Fortitude is a Fortran linter that checks for code quality and style issues | v0.9.2
         */
        enabled?: boolean
      }
      /**
       * RuboCop is a Ruby static code analyzer (a.k.a. linter ) and code formatter.
       */
      rubocop?: {
        /**
         * Enable RuboCop | RuboCop is a Ruby static code analyzer (a.k.a. linter ) and code formatter. | v1.90.0
         */
        enabled?: boolean
      }
      /**
       * Buf offers linting for Protobuf files.
       */
      buf?: {
        /**
         * Enable Buf | Buf offers linting for Protobuf files. | v1.72.0
         */
        enabled?: boolean
      }
      /**
       * Regal is a linter and language server for Rego.
       */
      regal?: {
        /**
         * Enable Regal | Regal is a linter and language server for Rego. | v0.42.0
         */
        enabled?: boolean
      }
      /**
       * actionlint is a static checker for GitHub Actions workflow files.
       */
      actionlint?: {
        /**
         * Enable actionlint | actionlint is a static checker for GitHub Actions workflow files. | v1.7.12
         */
        enabled?: boolean
      }
      /**
       * zizmor is a static security analyzer for GitHub Actions workflow files.
       */
      zizmor?: {
        /**
         * Enable zizmor | zizmor is a static security analyzer for GitHub Actions workflow files. | v1.29.0
         */
        enabled?: boolean
      }
      /**
       * PMD is an extensible multilanguage static code analyzer. It’s mainly concerned with Java.
       */
      pmd?: {
        /**
         * Enable PMD | PMD is an extensible multilanguage static code analyzer. It’s mainly concerned with Java. | v7.26.0
         */
        enabled?: boolean
        /**
         * Optional path to the PMD configuration file relative to the repository.
         */
        config_file?: string
      }
      /**
       * Configuration for Clang to perform static analysis on C and C++ code
       */
      clang?: {
        /**
         * Enable Clang for C/C++ static analysis and code quality checks | v14.0.6
         */
        enabled?: boolean
      }
      /**
       * Cppcheck is a static code analysis tool for the C and C++ programming languages.
       */
      cppcheck?: {
        /**
         * Enable Cppcheck | Cppcheck is a static code analysis tool for the C and C++ programming languages. | v2.21.0
         */
        enabled?: boolean
      }
      /**
       * Vale lints prose using the repository's checked-in style rules.
       */
      vale?: {
        /**
         * Enable Vale | Vale checks prose against repository-defined editorial style rules. It runs only when a supported root Vale configuration is present. | v3.18.0
         */
        enabled?: boolean
      }
      /**
       * Verilator statically analyzes Verilog and SystemVerilog source files.
       */
      verilator?: {
        /**
         * Enable Verilator | Verilator lints Verilog and SystemVerilog for syntax, width, connectivity, and behavioral correctness issues. | v5.050
         */
        enabled?: boolean
      }
      /**
       * OpenGrep is a high-performance static code analysis engine, compatible with Semgrep configurations.
       */
      opengrep?: {
        /**
         * Enable OpenGrep | OpenGrep is a high-performance static code analysis engine for finding security vulnerabilities and bugs across 17+ languages. | v1.28.0
         */
        enabled?: boolean
      }
      /**
       * Semgrep is a static analysis tool designed to scan code for security vulnerabilities and code quality issues.
       */
      semgrep?: {
        /**
         * Enable Semgrep | Semgrep is a static analysis tool designed to scan code for security vulnerabilities and code quality issues. | Enable Semgrep integration. | v1.174.0
         */
        enabled?: boolean
        /**
         * Optional path to the Semgrep configuration file relative to the repository.
         */
        config_file?: string
      }
      /**
       * CircleCI tool is a static checker for CircleCI config files.
       */
      circleci?: {
        /**
         * Enable CircleCI | CircleCI tool is a static checker for CircleCI config files. | v1.0.48692
         */
        enabled?: boolean
      }
      /**
       * Clippy is a collection of lints to catch common mistakes and improve your Rust code.
       */
      clippy?: {
        /**
         * Enable Clippy | Clippy is a collection of lints to catch common mistakes and improve your Rust code. | Enable Clippy integration.
         */
        enabled?: boolean
      }
      /**
       * SQLFluff is an open source, dialect-flexible and configurable SQL linter.
       */
      sqlfluff?: {
        /**
         * Enable SQLFluff | SQLFluff is an open source, dialect-flexible and configurable SQL linter. | v4.3.0
         */
        enabled?: boolean
        /**
         * Optional path to the SQLFluff configuration file relative to the repository. Use this when the config file is not named one of SQLFluff's default filenames.
         */
        config_file?: string
      }
      /**
       * Configuration for Squawk to lint Postgres migrations and SQL for safe schema changes
       */
      squawk?: {
        /**
         * Enable Squawk for Postgres migration linting | Detects unsafe schema changes that can cause downtime or blocking locks | v2.63.0
         */
        enabled?: boolean
      }
      /**
       * Trivy is a comprehensive security scanner that detects misconfigurations and secrets in Infrastructure as Code files
       */
      trivy?: {
        /**
         * Enable Trivy for security scanning of IaC files (Terraform, Kubernetes, Docker, etc.) | v0.74.0
         */
        enabled?: boolean
      }
      /**
       * Configuration for Prisma Schema linting to ensure schema file quality
       */
      prismaLint?: {
        /**
         * Enable Prisma Schema linting | Prisma Schema linting helps maintain consistent and error-free schema files | v0.13.1
         */
        enabled?: boolean
      }
      /**
       * Pylint is a Python static code analysis tool.
       */
      pylint?: {
        /**
         * Enable Pylint | Pylint is a Python static code analysis tool. | v4.0.7
         */
        enabled?: boolean
      }
      /**
       * Oxlint is a JavaScript/TypeScript linter for OXC written in Rust.
       */
      oxc?: {
        /**
         * Enable Oxlint | Oxlint is a JavaScript/TypeScript linter for OXC written in Rust. | v1.80.0
         */
        enabled?: boolean
      }
      /**
       * Configuration for Shopify Theme Check to ensure theme quality and best practices
       */
      shopifyThemeCheck?: {
        /**
         * Enable Shopify Theme Check | A linter for Shopify themes that helps you follow Shopify theme & Liquid best practices | cli 4.7.0 | theme 3.58.2
         */
        enabled?: boolean
      }
      /**
       * Configuration for Lua code linting to ensure code quality
       */
      luacheck?: {
        /**
         * Enable Lua code linting | Luacheck helps maintain consistent and error-free Lua code | v1.2.0
         */
        enabled?: boolean
      }
      /**
       * Brakeman is a static analysis security vulnerability scanner for Ruby on Rails applications. | v8.0.6
       */
      brakeman?: {
        /**
         * Enable Brakeman | Brakeman is a static analysis security vulnerability scanner for Ruby on Rails applications. | v8.0.6
         */
        enabled?: boolean
      }
      /**
       * dotenv-linter is a tool for checking and fixing .env files for problems and best practices
       */
      dotenvLint?: {
        /**
         * Enable dotenv-linter | dotenv-linter is a tool for checking and fixing .env files for problems and best practices | v4.0.0
         */
        enabled?: boolean
      }
      /**
       * HTMLHint is a static code analysis tool for HTML files.
       */
      htmlhint?: {
        /**
         * Enable HTMLHint | HTMLHint is a static code analysis tool for HTML files. | Enable HTMLHint integration. | v1.9.2
         */
        enabled?: boolean
      }
      /**
       * Stylelint is a linter for stylesheets (CSS, SCSS, Sass, Less, SugarSS, Stylus) that helps avoid errors and enforce conventions.
       */
      stylelint?: {
        /**
         * Enable Stylelint | Stylelint is a linter for stylesheets (CSS, SCSS, Sass, Less, SugarSS, Stylus) that helps avoid errors and enforce conventions. | Enable Stylelint integration. | v17.14.0
         */
        enabled?: boolean
      }
      /**
       * checkmake is a linter for Makefiles.
       */
      checkmake?: {
        /**
         * Enable checkmake | checkmake is a linter for Makefiles. | v0.3.2
         */
        enabled?: boolean
      }
      /**
       * OSV Scanner is a tool for vulnerability package scanning.
       */
      osvScanner?: {
        /**
         * Enable OSV Scanner | OSV Scanner is a tool for vulnerability package scanning | v2.5.1
         */
        enabled?: boolean
      }
      /**
       * oasdiff detects breaking changes between OpenAPI specifications.
       */
      oasdiff?: {
        /**
         * Enable oasdiff | oasdiff detects breaking changes between OpenAPI specifications. | v1.29.1
         */
        enabled?: boolean
      }
      /**
       * React Doctor scans React codebases for security, performance, correctness, and accessibility issues.
       */
      reactDoctor?: {
        /**
         * Enable React Doctor | React Doctor scans React codebases for security, performance, correctness, and accessibility issues. | v0.9.12
         */
        enabled?: boolean
      }
      /**
       * Microsoft Presidio Analyzer 2.2.364 detects sensitive identifiers (including payment cards, US SSN, cryptocurrency wallets, and phone numbers) in changed files. Tune entities, thresholds, and languages in repository Presidio configuration (for example .presidiocli or AnalyzerEngineProvider YAML); the built-in scan uses fixed defaults and is skipped when that configuration is present.
       */
      presidio?: {
        /**
         * Enable Microsoft Presidio Analyzer for high-signal PII in changed files | v2.2.364
         */
        enabled?: boolean
      }
      /**
       * Blinter is a linter for Windows batch files that provides comprehensive static analysis to identify syntax errors, security vulnerabilities, performance issues, and style problems.
       */
      blinter?: {
        /**
         * Enable Blinter | Blinter is a linter for Windows batch files that provides comprehensive static analysis to identify syntax errors, security vulnerabilities, performance issues, and style problems. | v1.1.17
         */
        enabled?: boolean
      }
      /**
       * smarty-lint is a linter for Smarty 3 template files that checks for common issues such as incorrect operator usage, naming conventions, empty blocks, and unquoted strings.
       */
      smartyLint?: {
        /**
         * Enable smarty-lint | smarty-lint is a linter for Smarty 3 template files that checks for common issues such as incorrect operator usage, naming conventions, empty blocks, and unquoted strings. | v0.3.3
         */
        enabled?: boolean
      }
      /**
       * ember-template-lint is a linter for Handlebars template files that checks for common issues such as accessibility violations, deprecated patterns, and template anti-patterns.
       */
      emberTemplateLint?: {
        /**
         * Enable ember-template-lint | ember-template-lint is a linter for Handlebars template files that checks for common issues such as accessibility violations, deprecated patterns, and template anti-patterns. | v7.9.3
         */
        enabled?: boolean
      }
      /**
       * SkillSpector is a security scanner for AI agent skills that detects vulnerabilities, malicious patterns, and security risks
       */
      skillspector?: {
        /**
         * Enable SkillSpector | SkillSpector is a security scanner for AI agent skills. It detects vulnerabilities, malicious patterns, and security risks in SKILL.md manifests and MCP configurations. | v2.9.6
         */
        enabled?: boolean
      }
      /**
       * PSScriptAnalyzer is a static code checker for PowerShell scripts and modules.
       */
      psscriptanalyzer?: {
        /**
         * Enable PSScriptAnalyzer | PSScriptAnalyzer is a static code checker for PowerShell scripts and modules. | v1.25.0
         */
        enabled?: boolean
      }
    }
  }
  chat?: {
    /**
     * Generate art in chat responses (ASCII or emoji).
     */
    art?: boolean
    /**
     * Allow non-organization members to interact with CodeRabbit in comment chat. Set to false to restrict issue/review comment interactions to organization members on GitHub organization repositories. This does not affect automatic PR review eligibility.
     */
    allow_non_org_members?: boolean
    /**
     * Let CodeRabbit reply automatically without requiring a mention/tag.
     */
    auto_reply?: boolean
    integrations?: {
      jira?: {
        /**
         * Jira | Allow creating Jira issues from chat. 'auto' disables the integration for public repositories.
         */
        usage?: 'auto' | 'enabled' | 'disabled'
        /**
         * Jira Issue Template | Structure to use for the description of Jira issues created from chat. Provide the headings your team expects, one per line, for example '## Goal', '## Description', '## Acceptance Criteria'. Leave empty to let CodeRabbit choose the structure.
         */
        issue_template?: string
      }
      linear?: {
        /**
         * Linear | Allow creating Linear issues from chat. 'auto' disables the integration for public repositories.
         */
        usage?: 'auto' | 'enabled' | 'disabled'
      }
    }
  }
  knowledge_base?: {
    /**
     * Opt Out | Disable knowledge base features that require data retention. Opting out removes any existing stored knowledge base data.
     */
    opt_out?: boolean
    web_search?: {
      /**
       * Web Search | Use web search to gather additional context.
       */
      enabled?: boolean
    }
    /**
     * Use your coding guideline documents (see File Patterns) as review criteria.
     */
    code_guidelines?: {
      /**
       * Enabled | Apply your organization's coding standards during reviews.
       */
      enabled?: boolean
      /**
       * File Patterns | Patterns for your coding guideline documents. CodeRabbit scans these files to learn your standards and apply them during reviews. Multiple files supported; file names are case-sensitive. An entry may also reference a same-organization repository the CodeRabbit installation can read, as repo:path or owner/repo:path (e.g. engineering-standards:frontend/react.md, globs supported); such files are read at that repository's default branch. Defaults include: (** /.cursorrules, .github/copilot-instructions.md, ** /CLAUDE.md, ** /GEMINI.md, ** /.cursor/rules/*, ** /.windsurfrules, ** /.clinerules/*, ** /.rules/*, ** /AGENT.md, ** /AGENTS.md, ** /REVIEW.md).
       */
      filePatterns?: (
        | string
        | {
            /**
             * Files | Comma-separated glob patterns for guideline files (e.g., `** /AGENTS.md`). Multiple patterns supported. File names are case-sensitive.
             */
            files: string
            /**
             * Apply To | Comma-separated glob patterns for files these guidelines applies to (e.g., `** /*.ts`). Multiple patterns supported. File names are case-sensitive.
             */
            applyTo: string
          }
      )[]
    }
    learnings?: {
      /**
       * Learnings | Choose scope: 'local' (repo), 'global' (org), or 'auto' (local for public repos, global for private repos).
       */
      scope?: 'local' | 'global' | 'auto'
      /**
       * Days admins have to approve or reject a learning before it is automatically applied. Must be an integer between 0 and 30. Set to 0 to apply learnings immediately without approval.
       */
      approval_delay?: number
    }
    issues?: {
      /**
       * Issues | Choose scope for GitHub/GitLab issues: 'local' (repo), 'global' (org), or 'auto' (local for public repos, global for private repos).
       */
      scope?: 'local' | 'global' | 'auto'
    }
    jira?: {
      /**
       * Jira | Use Jira as a knowledge source. 'auto' disables the integration for public repositories.
       */
      usage?: 'auto' | 'enabled' | 'disabled'
      /**
       * Jira Project Keys | Restrict Jira context to these projects.
       */
      project_keys?: string[]
      /**
       * Jira Excluded Project Keys | Never use these Jira projects as CodeRabbit context, regardless of repository allowlists. Managed at the workspace level as a security policy; exclusions always take precedence over any allowlist.
       */
      excluded_project_keys?: string[]
    }
    linear?: {
      /**
       * Linear | Use Linear as a knowledge source. 'auto' disables the integration for public repositories.
       */
      usage?: 'auto' | 'enabled' | 'disabled'
      /**
       * Linear Team Keys | Restrict Linear context to these teams (e.g. 'ENG').
       */
      team_keys?: string[]
    }
    pull_requests?: {
      /**
       * PRs | Choose scope: 'local' (repo), 'global' (org), or 'auto' (local for public repos, global for private repos).
       */
      scope?: 'local' | 'global' | 'auto'
    }
    mcp?: {
      /**
       * MCP | Use MCP servers as a knowledge source. 'auto' disables the integration for public repositories.
       */
      usage?: 'auto' | 'enabled' | 'disabled'
      /**
       * Disabled MCP Servers | Specify MCP server labels to disable (case-insensitive). These servers will be excluded from reviews and knowledge base queries.
       */
      disabled_servers?: string[]
    }
    /**
     * Automatic Linking Mode | For Auto, private repositories may automatically link to public or private repositories, while public repositories may automatically link only to public repositories. Enabled uses context from any eligible repository in the organization, whether public or private. Disabled creates no automatic repository links. Manual repository links configured below are unaffected.
     */
    automatic_linking_mode?: 'auto' | 'enabled' | 'disabled'
    /**
     * @deprecated
     * Automatic Repository Linking | Deprecated. This setting has no effect. Use knowledge_base.automatic_linking_mode instead.
     */
    automatic_repository_linking?: boolean
    /**
     * Linked Repositories | Repositories that CodeRabbit should consider when reviewing PRs in this repo. Use this to surface cross-repo dependencies and catch breaking changes across related codebases.
     *
     * @maxItems 20
     */
    linked_repositories?:
      | []
      | [
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
        ]
      | [
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
        ]
      | [
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
        ]
      | [
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
        ]
      | [
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
        ]
      | [
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
        ]
      | [
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
        ]
      | [
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
        ]
      | [
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
        ]
      | [
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
        ]
      | [
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
        ]
      | [
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
        ]
      | [
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
        ]
      | [
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
        ]
      | [
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
        ]
      | [
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
        ]
      | [
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
        ]
      | [
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
        ]
      | [
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
        ]
      | [
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
          {
            /**
             * Repository name in owner/repo format (e.g., GitHub: myorg/backend-api, Azure DevOps: My Project/backend-api, GitLab: group/subgroup/repo, Bitbucket: workspace/repo)
             */
            repository: string
            /**
             * Optionally provide description and guidance on what this repository contains for CodeRabbit to consider during reviews. Example: 'Contains REST API endpoints and database models.'
             */
            instructions?: string
          },
        ]
  }
  code_generation?: {
    /**
     * Docstring Generation | Settings for generating docstrings.
     */
    docstrings?: {
      /**
       * Language for generated docstrings (ISO language code).
       */
      language?:
        | 'de'
        | 'de-DE'
        | 'de-AT'
        | 'de-CH'
        | 'en'
        | 'en-US'
        | 'en-AU'
        | 'en-GB'
        | 'en-CA'
        | 'en-NZ'
        | 'en-ZA'
        | 'es'
        | 'es-AR'
        | 'fr'
        | 'fr-CA'
        | 'fr-CH'
        | 'fr-BE'
        | 'nl'
        | 'nl-BE'
        | 'pt-AO'
        | 'pt'
        | 'pt-BR'
        | 'pt-MZ'
        | 'pt-PT'
        | 'ar'
        | 'ast-ES'
        | 'ast'
        | 'be-BY'
        | 'be'
        | 'br-FR'
        | 'br'
        | 'ca-ES'
        | 'ca'
        | 'ca-ES-valencia'
        | 'ca-ES-balear'
        | 'da-DK'
        | 'da'
        | 'de-DE-x-simple-language'
        | 'el-GR'
        | 'el'
        | 'eo'
        | 'fa'
        | 'ga-IE'
        | 'ga'
        | 'gl-ES'
        | 'gl'
        | 'it'
        | 'ja-JP'
        | 'ja'
        | 'km-KH'
        | 'km'
        | 'ko-KR'
        | 'ko'
        | 'pl-PL'
        | 'pl'
        | 'ro-RO'
        | 'ro'
        | 'ru-RU'
        | 'ru'
        | 'sk-SK'
        | 'sk'
        | 'sl-SI'
        | 'sl'
        | 'sv'
        | 'ta-IN'
        | 'ta'
        | 'tl-PH'
        | 'tl'
        | 'tr'
        | 'uk-UA'
        | 'uk'
        | 'zh-CN'
        | 'zh'
        | 'zh-TW'
        | 'crh-UA'
        | 'crh'
        | 'cs-CZ'
        | 'cs'
        | 'nb'
        | 'no'
        | 'nl-NL'
        | 'de-DE-x-simple-language-DE'
        | 'es-ES'
        | 'it-IT'
        | 'fa-IR'
        | 'sv-SE'
        | 'de-LU'
        | 'fr-FR'
        | 'bg-BG'
        | 'bg'
        | 'he-IL'
        | 'he'
        | 'hi-IN'
        | 'hi'
        | 'vi-VN'
        | 'vi'
        | 'th-TH'
        | 'th'
        | 'bn-BD'
        | 'bn'
      /**
       * Path Instructions | Add path-specific guidelines for docstring generation.
       */
      path_instructions?: {
        /**
         * File path glob pattern. Example: `** /*.js`.
         */
        path: string
        /**
         * Additional docstring-generation guidelines for matching paths.
         */
        instructions: string
      }[]
    }
    /**
     * Unit Test Generation | Settings for generating unit tests.
     */
    unit_tests?: {
      /**
       * Path Instructions | Add path-specific guidelines for unit test generation.
       */
      path_instructions?: {
        /**
         * File path glob pattern. Example: `** /*.js`.
         */
        path: string
        /**
         * Additional unit-test-generation guidelines for matching paths.
         */
        instructions: string
      }[]
    }
  }
  issue_enrichment?: {
    /**
     * Settings for automatic issue enrichment.
     */
    auto_enrich?: {
      /**
       * Automatic Issue Enrichment | Analyze and enrich issues with additional context (related code, potential solutions, complexity assessment).
       */
      enabled?: boolean
    }
    /**
     * Settings for issue planning.
     */
    planning?: {
      /**
       * Issue Planning | Generate an implementation plan for issues (early preview).
       */
      enabled?: boolean
      auto_planning?: {
        /**
         * Automatic Planning | Trigger issue planning based on labels.
         */
        enabled?: boolean
        /**
         * Labels that trigger automatic issue planning. Labels starting with '!' are negative matches. Examples: ['feature', 'enhancement'] plans issues with either label. ['!wip'] plans all issues except those labeled 'wip'. ['feature', '!wip'] plans issues labeled 'feature' but not 'wip'.
         */
        labels?: string[]
      }
    }
    /**
     * Settings for issue labeling.
     */
    labeling?: {
      /**
       * Labeling Instructions | Define issue labels to suggest and when to suggest them.
       */
      labeling_instructions?: {
        /**
         * Label to suggest for the issue. Example: enhancement
         */
        label: string
        /**
         * Instructions for the label. Example: New feature or request.
         */
        instructions: string
      }[]
      /**
       * Automatically apply suggested labels to the issue. When enabled without labeling instructions, labels are auto-suggested based on similar issues.
       */
      auto_apply_labels?: boolean
    }
  }
}
