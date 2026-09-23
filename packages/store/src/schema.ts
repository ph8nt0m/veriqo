import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  unique,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core'

/**
 * SQLite 스키마 (ADR-0011).
 *
 * 원칙:
 *   - 대용량(트랜스크립트·diff 스냅샷)은 DB 에 넣지 않는다. 파일로 쓰고 경로·해시만 저장한다.
 *   - `reviewKey` UNIQUE 가 멱등성을 DB 레벨에서 강제한다 (ADR-0003).
 *   - Security learnings 는 일반 learnings 와 **별도 테이블**이다 (ADR-0021).
 *     스코프 매칭 규칙이 다르므로 CodeRabbit 도 분리했다.
 */

const now = () => Math.floor(Date.now() / 1000)

/** 등록된 리포. 신뢰 상태가 ADR-0010 의 샌드박싱 정책을 가른다. */
export const repos = sqliteTable(
  'repos',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    /** 안정적 식별자. 예: `github.com/acme/app` */
    repoId: text('repo_id').notNull(),
    /** 로컬 워킹 트리 경로 */
    path: text('path').notNull(),
    defaultBranch: text('default_branch'),
    /**
     * 신뢰 여부. 신뢰하지 않는 리포에서는 툴 allow-list fail-closed 정책과
     * 쓰기 세션 금지가 적용된다 (ADR-0010).
     */
    trusted: integer('trusted', { mode: 'boolean' }).notNull().default(false),
    createdAt: integer('created_at').notNull().$defaultFn(now),
  },
  (t) => [unique('repos_repo_id').on(t.repoId), index('repos_path').on(t.path)],
)

/** 리뷰 실행 1회. `reviewKey` 가 캐시 키다. */
export const reviews = sqliteTable(
  'reviews',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    /** `repo:patchId:configHash:rulesHash:engineVersion` (ADR-0003) */
    reviewKey: text('review_key').notNull(),
    repoId: text('repo_id').notNull(),
    patchId: text('patch_id').notNull(),
    /** 어느 트리거 경로에서 왔나 */
    trigger: text('trigger', { enum: ['cli', 'hook', 'watch', 'command', 'plugin'] }).notNull(),
    provider: text('provider').notNull(),
    /**
     * 런 결과 5상태 (ADR-0020).
     * **success 만 findings 를 생산한다** — 나머지는 "아무것도 말해주지 않았다"는 뜻이다.
     */
    status: text('status', {
      enum: ['running', 'success', 'skipped', 'error', 'rate_limited', 'cancelled'],
    })
      .notNull()
      .default('running'),
    /** 상태 부연. skipped 이유, error 메시지 등 */
    statusDetail: text('status_detail'),
    headSha: text('head_sha'),
    /** head 커밋 시각(epoch 초). 푸시부터 게시까지를 재는 기준점 */
    headPushedAt: integer('head_pushed_at'),
    /**
     * 감시 루프가 이 PR 을 리뷰 대상으로 판단한 시각(epoch 초).
     *
     * **우리 대기만 재는 기준점이다.** `headPushedAt` 으로 재면 draft 로 있던 시간처럼
     * 우리가 기다린 것이 아닌 시간이 섞인다.
     */
    queuedAt: integer('queued_at'),
    baseSha: text('base_sha'),
    /** PR 번호. 로컬 리뷰면 null */
    prNumber: integer('pr_number'),
    /** 프로바이더가 보고한 클라이언트 측 추정치 (ADR-0014 §6, 관측용) */
    costUsd: integer('cost_usd_micros'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    cacheReadTokens: integer('cache_read_tokens'),
    durationMs: integer('duration_ms'),
    /**
     * 실제로 돌아간 정적분석 도구 수. **merge readiness 의 confidence 근거다.**
     * 기록하지 않으면 대시보드가 "정적분석이 안 돌았다"를 영구히 말하게 된다.
     */
    toolsRan: integer('tools_ran'),
    /** 게이트가 보류한 finding 수. 많으면 판단 근거가 부족하다는 신호다 */
    heldCount: integer('held_count'),
    startedAt: integer('started_at').notNull().$defaultFn(now),
    finishedAt: integer('finished_at'),
  },
  (t) => [
    // 멱등성을 DB 가 강제한다. 같은 키의 두 번째 삽입은 거부된다.
    unique('reviews_review_key').on(t.reviewKey),
    index('reviews_repo_patch').on(t.repoId, t.patchId),
    index('reviews_status').on(t.status),
  ],
)

/** 게시된 finding (ADR-0007). REJECTED 는 여기 오지 않는다. */
export const findings = sqliteTable(
  'findings',
  {
    /** 안정적 해시. 라인 번호를 넣지 않으므로 주변 편집에 흔들리지 않는다 */
    id: text('id').primaryKey(),
    /**
     * 패치를 가로지르는 신원 (ADR-0008 수락 판정).
     * `id` 와 달리 `patchId` 를 포함하지 않아 커밋이 쌓여도 같다.
     */
    fingerprint: text('fingerprint').notNull().default(''),
    /**
     * 게이트 보류 사유. **NULL 이면 게시된 것**이다.
     *
     * 보류를 버리지 않는 것이 설계다 (ADR-0009). `activeFindings` 는 NULL 인
     * 것만 돌려주므로 기존 호출자는 영향받지 않는다.
     */
    heldReason: text('held_reason'),
    reviewId: integer('review_id')
      .notNull()
      .references(() => reviews.id, { onDelete: 'cascade' }),
    file: text('file').notNull(),
    lineStart: integer('line_start').notNull(),
    lineEnd: integer('line_end').notNull(),
    type: text('type', {
      enum: ['Nitpick', 'Potential issue', 'Refactor suggestion'],
    }).notNull(),
    severity: text('severity', {
      enum: ['critical', 'major', 'minor', 'trivial', 'info', 'none'],
    }).notNull(),
    category: text('category', {
      enum: [
        'functional correctness',
        'security and privacy',
        'data integrity and integration',
        'performance and scalability',
        'stability and availability',
        'maintainability and code quality',
      ],
    }).notNull(),
    /** effort × reward 2×2 매트릭스 */
    effortEffort: text('effort_effort', { enum: ['low', 'high'] }).notNull(),
    effortReward: text('effort_reward', { enum: ['low', 'high'] }).notNull(),
    confidence: integer('confidence_permille').notNull(),
    verdict: text('verdict', { enum: ['CONFIRMED', 'PLAUSIBLE'] }).notNull(),
    shortSummary: text('short_summary').notNull(),
    summary: text('summary').notNull(),
    /** 필수. 없으면 finding 이 생성되지 않는다 (ADR-0004) */
    failureScenario: text('failure_scenario').notNull(),
    /** Autofix 가 읽는 기계 판독 지시문 (ADR-0018) */
    agentPrompt: text('agent_prompt').notNull(),
    suggestedPatch: text('suggested_patch'),
    comment: text('comment'),
    /** JSON. dimension·ruleSource·linterSource·verifiedBy */
    provenance: text('provenance', { mode: 'json' }).notNull(),
    estimatedReviewMinutes: integer('estimated_review_minutes'),
    reachability: text('reachability', {
      enum: ['external', 'internal', 'unreachable', 'unknown'],
    }),
    exploitability: text('exploitability', {
      enum: ['trivial', 'moderate', 'difficult', 'theoretical', 'unknown'],
    }),
    schemaVersion: integer('schema_version').notNull().default(1),
    createdAt: integer('created_at').notNull().$defaultFn(now),
  },
  (t) => [
    index('findings_review').on(t.reviewId),
    index('findings_fingerprint').on(t.fingerprint),
    index('findings_file').on(t.file),
    index('findings_severity').on(t.severity),
  ],
)

/**
 * Stage 2 에서 기각된 후보 (ADR-0004).
 * 정밀도 계측 전용이며 게시되지 않는다. REJECTED 비율이 5% 미만이면
 * 검증이 일하지 않는다는 신호다.
 */
export const rejectedCandidates = sqliteTable(
  'rejected_candidates',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    reviewId: integer('review_id')
      .notNull()
      .references(() => reviews.id, { onDelete: 'cascade' }),
    file: text('file').notNull(),
    dimension: text('dimension').notNull(),
    summary: text('summary').notNull(),
    /** 왜 기각됐나. 반증 근거 */
    rebuttal: text('rebuttal').notNull(),
    createdAt: integer('created_at').notNull().$defaultFn(now),
  },
  (t) => [index('rejected_review').on(t.reviewId)],
)

/**
 * 피드백 신호 (ADR-0008).
 *
 * ⚠️ 수락 판정은 엄격하다. `resolve` 명령은 수락이 **아니다** —
 * 머지 블로커만 제거하며, 코드가 실제로 바뀌었음을 검증해야 수락이다.
 */
export const feedback = sqliteTable(
  'feedback',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    findingId: text('finding_id'),
    repoId: text('repo_id').notNull(),
    kind: text('kind', {
      enum: [
        'accepted_suggestion', // 원클릭 제안 적용 + 다음 리뷰에서 확인
        'accepted_ai_fix', // Fix with AI 커밋 + 검증
        'accepted_manual', // IDE 수정·푸시 + 다음 리뷰에서 addressed
        'accepted_reply', // 스레드 답글로 수정 확인
        'dismissed', // 무시 (수락 아님)
        'resolved_command', // resolve 명령 (수락 아님)
        'missed', // 사람이 지적했으나 Veriqo 가 놓침 — 미탐지 학습 신호
      ],
    }).notNull(),
    note: text('note'),
    createdAt: integer('created_at').notNull().$defaultFn(now),
  },
  (t) => [index('feedback_finding').on(t.findingId), index('feedback_kind').on(t.kind)],
)

/**
 * learnings (ADR-0008). **자동 적용하지 않는다** — 승인 큐를 거친다.
 *
 * 채팅·파일 임포트·CSV·자동 채굴이 전부 여기 들어온다. `source` 가 어디서
 * 왔는지 남기고, 대시보드 상세와 CSV 내보내기가 그것을 보여 준다.
 */
export const learnings = sqliteTable(
  'learnings',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    repoId: text('repo_id').notNull(),
    /** 제안된 룰 텍스트. 자격증명은 타입 마커로 치환된 상태다 */
    text: text('text').notNull(),
    scope: text('scope', { enum: ['auto', 'local', 'global'] })
      .notNull()
      .default('auto'),
    /** 이 제안을 뒷받침한 신호 수 */
    evidenceCount: integer('evidence_count').notNull().default(1),
    /** 어디서 왔나 — 채팅·파일·CSV·자동 채굴 */
    source: text('source', { enum: ['chat', 'file', 'csv', 'auto'] })
      .notNull()
      .default('auto'),
    /** 누가 만들었나. 대시보드 필터와 상세가 쓴다 */
    createdBy: text('created_by'),
    /** 이 learning 이 걸리는 파일 패턴. 없으면 리포 전체 */
    filePattern: text('file_pattern'),
    status: text('status', { enum: ['pending', 'approved', 'rejected'] })
      .notNull()
      .default('pending'),
    /**
     * 어느 PR 에서 만들어졌나. **머지 후에도 남긴다** — 출처를 지우면
     * 대시보드에서 "이게 어디서 왔지"를 답할 수 없다.
     */
    sourcePrNumber: integer('source_pr_number'),
    /**
     * 아직 그 PR 에만 적용되나 (ADR-0008 소스 PR 스코핑).
     * 어느 브랜치로든 머지되면 `false` 가 되어 리포 전역으로 승격한다.
     */
    prScoped: integer('pr_scoped', { mode: 'boolean' }).notNull().default(false),
    /** 승인된 시각. `approval_delay` 자동 승인도 여기 찍는다 */
    approvedAt: integer('approved_at'),
    /** 적용 횟수·최종 사용 시각. 대시보드 KPI 카드에 쓴다 */
    usageCount: integer('usage_count').notNull().default(0),
    lastUsedAt: integer('last_used_at'),
    createdAt: integer('created_at').notNull().$defaultFn(now),
    updatedAt: integer('updated_at').notNull().$defaultFn(now),
  },
  (t) => [
    index('learnings_repo_status').on(t.repoId, t.status),
    index('learnings_last_used').on(t.lastUsedAt),
  ],
)

/**
 * finding 단위 무시 (ADR-0008).
 * 패턴 단위 억제는 룰로 승격되므로 여기 오지 않는다 — 둘을 섞으면 추적이 안 된다.
 */
export const dismissals = sqliteTable(
  'dismissals',
  {
    findingId: text('finding_id').notNull(),
    repoId: text('repo_id').notNull(),
    reason: text('reason'),
    createdAt: integer('created_at').notNull().$defaultFn(now),
  },
  (t) => [primaryKey({ columns: [t.findingId] }), index('dismissals_repo').on(t.repoId)],
)

/**
 * Security learnings (ADR-0021). 일반 learnings 와 **별도**다.
 * 스코프가 `auto` / `current file` / `entire repository` 3종이고,
 * **동작과 스코프가 모두 일치할 때만** 적용된다.
 */
export const securityLearnings = sqliteTable(
  'security_learnings',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    repoId: text('repo_id').notNull(),
    guidance: text('guidance').notNull(),
    scope: text('scope', { enum: ['auto', 'current_file', 'entire_repository'] }).notNull(),
    /** current_file 스코프일 때의 정확한 리포 상대 경로 */
    filePath: text('file_path'),
    /** path instruction 으로 저장된 경우의 글로브 */
    pathGlob: text('path_glob'),
    updatedAt: integer('updated_at').notNull().$defaultFn(now),
    createdAt: integer('created_at').notNull().$defaultFn(now),
  },
  (t) => [index('sec_learnings_repo').on(t.repoId)],
)

/**
 * 에이전트 트랜스크립트 참조 (ADR-0011).
 * 본문은 `blobs/` 에 파일로 쓰고 여기에는 경로·해시만 둔다.
 */
export const agentTranscripts = sqliteTable(
  'agent_transcripts',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    reviewId: integer('review_id')
      .notNull()
      .references(() => reviews.id, { onDelete: 'cascade' }),
    /** 차원 이름 또는 `verify:<findingId>` */
    label: text('label').notNull(),
    /** blobs/ 하위 상대 경로 */
    blobPath: text('blob_path').notNull(),
    sha256: text('sha256').notNull(),
    bytes: integer('bytes').notNull(),
    createdAt: integer('created_at').notNull().$defaultFn(now),
  },
  (t) => [index('transcripts_review').on(t.reviewId)],
)

/**
 * 처리한 `@veriqo` 명령 코멘트 (ADR-0016).
 *
 * **`kind` 를 키에 넣는다.** GitHub 의 issue comment 와 review comment 는 id
 * 공간이 다르므로 숫자만으로는 충돌할 수 있다. 충돌하면 처리하지 않은 명령을
 * 처리했다고 보고 조용히 무시한다 — 명령이 안 먹는 가장 나쁜 실패 양식이다.
 */
export const processedComments = sqliteTable(
  'processed_comments',
  {
    commentId: integer('comment_id').notNull(),
    kind: text('kind', { enum: ['review', 'issue'] }).notNull(),
    repoId: text('repo_id').notNull(),
    prNumber: integer('pr_number').notNull(),
    /** 처리한 명령 이름. 자연어 질의면 null */
    command: text('command'),
    /** 부수효과를 냈나. 안내만 돌려준 것과 구분한다 */
    acted: integer('acted', { mode: 'boolean' }).notNull().default(false),
    createdAt: integer('created_at').notNull().$defaultFn(now),
  },
  (t) => [
    primaryKey({ columns: [t.kind, t.commentId] }),
    index('processed_pr').on(t.repoId, t.prNumber),
  ],
)

/**
 * PR 별 자동 리뷰 상태 (ADR-0016).
 *
 * `ignoreHeadSha` 가 핵심이다: `ignore` 를 지운 순간이 아니라 **다음 커밋부터**
 * 재개해야 하므로, 마지막으로 ignore 를 본 시점의 head 를 기억한다.
 */
export const prState = sqliteTable(
  'pr_state',
  {
    repoId: text('repo_id').notNull(),
    prNumber: integer('pr_number').notNull(),
    /** `@veriqo pause` 로 멈춰 있나 */
    paused: integer('paused', { mode: 'boolean' }).notNull().default(false),
    /** 설명에 `@veriqo ignore` 가 있나 */
    ignored: integer('ignored', { mode: 'boolean' }).notNull().default(false),
    /** ignore 를 마지막으로 본 시점의 head */
    ignoreHeadSha: text('ignore_head_sha'),
    /**
     * `@veriqo ignore pre-merge checks` 로 언블록했나 (ADR-0017).
     * **이 PR 에만** 적용된다 — 설정을 바꾸는 것이 아니다.
     */
    checksIgnored: integer('checks_ignored', { mode: 'boolean' }).notNull().default(false),
    /** 누가 무시했나. `override_requested_reviewers_only` 감사를 위해 남긴다 */
    checksIgnoredBy: text('checks_ignored_by'),
    /** 건너뛴 post-merge 액션 이름. JSON 배열. 빈 배열은 "전부 건너뜀"이 아니다 */
    skippedActions: text('skipped_actions', { mode: 'json' }).$type<string[]>(),
    /** 액션을 전부 건너뛰나 (`skip post-merge actions` 를 이름 없이 썼다) */
    skipAllActions: integer('skip_all_actions', { mode: 'boolean' }).notNull().default(false),
    /** 감시가 끝까지 처리한 head. 재시작해도 같은 head 를 다시 처리하지 않는다 */
    watchedHeadSha: text('watched_head_sha'),
    updatedAt: integer('updated_at').notNull().$defaultFn(now),
  },
  (t) => [primaryKey({ columns: [t.repoId, t.prNumber] })],
)

/**
 * 구현 계획 (ADR-0019 Part 2).
 *
 * **버전을 덮지 않고 쌓는다.** 리파인할 때마다 새 행이 생긴다 — 무엇을·언제·
 * 왜 결정했는지가 감사 추적이고, 덮어쓰면 "예전엔 왜 저렇게 했지"에 답할 수
 * 없다.
 */
export const plans = sqliteTable(
  'plans',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    repoId: text('repo_id').notNull(),
    issueNumber: integer('issue_number').notNull(),
    /** 1부터. 같은 이슈 안에서 유일하다 */
    version: integer('version').notNull(),
    markdown: text('markdown').notNull(),
    /** 구조화 원본. 렌더만 바뀌어도 다시 만들지 않으려고 둔다 */
    planJson: text('plan_json', { mode: 'json' }).notNull().$type<unknown>(),
    createdBy: text('created_by'),
    /** 이 버전을 만든 리파인 요청. 1버전이면 없다 */
    refineRequest: text('refine_request'),
    createdAt: integer('created_at').notNull().$defaultFn(now),
  },
  (t) => [uniqueIndex('plans_version').on(t.repoId, t.issueNumber, t.version)],
)

/**
 * 읽은 finding (ADR-0020 티어 C).
 *
 * **무시(dismiss)와 다르다.** 무시는 "이건 문제가 아니다"이고 읽음은 "이건
 * 봤다"다. 둘을 섞으면 다 읽은 리뷰가 지적 없는 리뷰처럼 보인다.
 */
export const readFindings = sqliteTable(
  'read_findings',
  {
    findingId: text('finding_id').primaryKey(),
    repoId: text('repo_id').notNull(),
    readAt: integer('read_at').notNull().$defaultFn(now),
  },
  (t) => [index('read_repo').on(t.repoId)],
)

/**
 * Change Stack 레이어 구조 (ADR-0020).
 *
 * **스냅샷 단위로 고정한다.** `patchId` 가 키다 — 같은 변경을 다시 리뷰해도
 * 레이어가 흔들리면 사용자가 저장한 링크와 코멘트 앵커가 전부 깨진다.
 * 모델 생성물이라 재생성하면 다르게 나올 수 있으므로, 한 번 만든 것을 둔다.
 */
export const changeStacks = sqliteTable(
  'change_stacks',
  {
    /** `patchId`. 스냅샷 id 다 */
    snapshotId: text('snapshot_id').primaryKey(),
    repoId: text('repo_id').notNull(),
    /** 어느 리뷰가 만들었나. 리뷰가 지워져도 스택은 남는다 */
    reviewId: integer('review_id'),
    /** `generated` · `repaired` · **`synthetic`** — 신뢰 신호다 */
    origin: text('origin', { enum: ['generated', 'repaired', 'synthetic', 'deferred'] }).notNull(),
    /** JSON. `Layer[]` */
    layers: text('layers', { mode: 'json' }).notNull().$type<unknown[]>(),
    /** JSON. 복구·대체 기록. **사용자에게 보여 준다** */
    notes: text('notes', { mode: 'json' }).notNull().$type<string[]>(),
    createdAt: integer('created_at').notNull().$defaultFn(now),
  },
  (t) => [index('stacks_repo').on(t.repoId)],
)

/**
 * 이미 돌린 체크박스 트리거 (ADR-0018 Part 4).
 *
 * **체크박스는 체크된 채로 남는다.** 처리 후 코멘트를 다시 그려 미체크로
 * 되돌리지만 그 쓰기가 실패할 수 있고, 그 사이 폴링이 또 돈다. 돌린 것을
 * 기억하지 않으면 같은 액션이 반복되어 커밋이 쌓인다.
 *
 * 반대로 **미체크로 돌아온 트리거는 잊는다** — 사용자가 다시 체크하는 것은
 * 새 요청이고, 영원히 기억하면 두 번째 요청이 조용히 무시된다.
 */
export const firedTriggers = sqliteTable(
  'fired_triggers',
  {
    repoId: text('repo_id').notNull(),
    prNumber: integer('pr_number').notNull(),
    commentId: integer('comment_id').notNull(),
    /** `autofix:commit` 또는 `recipe:<name>` */
    triggerKey: text('trigger_key').notNull(),
    firedAt: integer('fired_at').notNull().$defaultFn(now),
  },
  (t) => [
    primaryKey({ columns: [t.commentId, t.triggerKey] }),
    index('fired_pr').on(t.repoId, t.prNumber),
  ],
)

/**
 * 데몬이 감시하는 조직 (ADR-0012).
 *
 * **설정 파일이 아니라 DB 에 둔다.** 대시보드에서 켜고 끄는 것이므로 UI 가
 * 쓰고 데몬이 읽어야 하고, 파일이면 둘이 같은 파일을 두고 경합한다.
 */
export const watchedOrgs = sqliteTable(
  'watched_orgs',
  {
    org: text('org').primaryKey(),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    /** 폴링 간격(초) */
    intervalSeconds: integer('interval_seconds').notNull().default(60),
    /** 한 회차에 리뷰할 최대 PR 수 */
    maxPerCycle: integer('max_per_cycle').notNull().default(5),
    /** `@veriqo` 명령 감지를 켤 것인가 */
    commands: integer('commands', { mode: 'boolean' }).notNull().default(true),
    /**
     * 이 심각도 이상이면 상태 체크를 `failure` 로 낸다.
     *
     * `null` 이면 막지 않는다 — finding 이 있어도 `neutral`(→ GitHub 에는
     * `success`)이다. **기본이 막지 않는 쪽인 것은 의도다**: 켜는 순간
     * 노트북이 꺼져 있으면 PR 이 서므로 사람이 정해야 한다.
     */
    failOn: text('fail_on', { enum: ['critical', 'major', 'minor'] }),
    /** 마지막 폴링 시각. 화면이 "돌고 있나"를 보여준다 */
    lastPolledAt: integer('last_polled_at'),
    /** 마지막 폴링 결과. 실패했으면 이유가 남는다 */
    lastError: text('last_error'),
    createdAt: integer('created_at').notNull().$defaultFn(now),
  },
  (t) => [index('watched_enabled').on(t.enabled)],
)

/**
 * 차원 하나의 모델 출력 — **끊긴 리뷰를 이어서 돌리기 위해** 둔다.
 *
 * 리뷰는 한도·재시작·상한 시간으로 중간에 끊긴다. 지금까지는 다시 돌릴 때 이미
 * 끝난 차원까지 처음부터 돌렸다 — 하루에 차원 세션 73개 중 55개가 그렇게 버려졌다.
 *
 * 키는 `reviewKey` 다. 변경·설정·엔진 버전·차원 집합·프로바이더가 모두 들어
 * 있으므로 **같은 리뷰일 때만** 다시 쓰인다. 리뷰가 성공하면 지운다.
 */
export const dimensionResults = sqliteTable(
  'dimension_results',
  {
    reviewKey: text('review_key').notNull(),
    dimension: text('dimension').notNull(),
    /** 마스킹을 거친 구조화 출력 */
    output: text('output', { mode: 'json' }).notNull(),
    createdAt: integer('created_at').notNull().$defaultFn(now),
  },
  (t) => [primaryKey({ columns: [t.reviewKey, t.dimension] })],
)

/**
 * pre-merge 체크 판정 **하나**. 키는 그 체크가 보는 입력만의 해시다.
 *
 * 체크마다 보는 것이 다르다: 제목 판정은 제목만, 설명 판정은 제목과 본문, 이슈 판정은
 * 거기에 링크된 이슈와 diff 까지. 묶어서 한 키로 캐시하면 푸시 한 번에 세 판정이 전부
 * 무효가 된다 — 제목 판정은 diff 와 무관한데도.
 *
 * 판정하지 못한 것(`inconclusive`)은 저장하지 않는다 — 일시적인 실패를 굳히면 안 된다.
 */
export const checkVerdicts = sqliteTable('check_verdicts', {
  cacheKey: text('cache_key').primaryKey(),
  verdict: text('verdict', { mode: 'json' }).notNull(),
  createdAt: integer('created_at').notNull().$defaultFn(now),
})

export const schema = {
  repos,
  reviews,
  findings,
  changeStacks,
  firedTriggers,
  plans,
  readFindings,
  rejectedCandidates,
  feedback,
  learnings,
  dismissals,
  securityLearnings,
  agentTranscripts,
  processedComments,
  prState,
  watchedOrgs,
  dimensionResults,
  checkVerdicts,
}
