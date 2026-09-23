import { mkdirSync } from 'node:fs'
import { homedir, platform } from 'node:os'
import { dirname, join } from 'node:path'
import Database from 'better-sqlite3'
import { type BetterSQLite3Database, drizzle } from 'drizzle-orm/better-sqlite3'
import { schema } from './schema.js'

/**
 * drizzle 이 `$client` 로 raw better-sqlite3 핸들을 노출한다 (클래스가 아니라
 * `drizzle()` 반환 타입의 교차에 있다). pragma·트랜잭션·직접 prepare 에 쓴다.
 */
export type Db = BetterSQLite3Database<typeof schema> & { $client: Database.Database }

/**
 * 데이터 디렉터리 (ADR-0011).
 * macOS 는 Application Support, 그 외는 XDG 를 따른다.
 */
export function dataDir(): string {
  const env = process.env.VERIQO_DATA_DIR
  if (env !== undefined && env !== '') return env
  if (platform() === 'darwin') {
    return join(homedir(), 'Library', 'Application Support', 'veriqo')
  }
  const xdg = process.env.XDG_DATA_HOME
  return join(xdg !== undefined && xdg !== '' ? xdg : join(homedir(), '.local', 'share'), 'veriqo')
}

export function dbPath(): string {
  return join(dataDir(), 'veriqo.db')
}

/** 대용량 트랜스크립트·diff 스냅샷을 두는 곳. DB 에는 경로만 저장한다. */
export function blobsDir(): string {
  return join(dataDir(), 'blobs')
}

export type OpenOptions = {
  /** `:memory:` 를 주면 인메모리 DB. 테스트용 */
  path?: string
  /** 스키마를 자동 적용한다. 기본 true */
  migrate?: boolean
  readonly?: boolean
}

/**
 * DB 를 연다.
 *
 * WAL 을 켜는 이유: 데몬과 CLI 가 동시에 붙는다 (ADR-0011).
 * 쓰기는 데몬이 담당하지만 CLI 단발 실행 경로도 있으므로 경합이 실제로 발생한다.
 */
export function openDb(opts: OpenOptions = {}): Db {
  const path = opts.path ?? dbPath()
  if (path !== ':memory:') {
    mkdirSync(dirname(path), { recursive: true })
  }
  const raw = new Database(path, opts.readonly === true ? { readonly: true } : {})

  if (opts.readonly !== true) {
    // 동시 접근을 위한 설정. 순서가 중요하다 — journal_mode 는 트랜잭션 밖에서만 바뀐다.
    raw.pragma('journal_mode = WAL')
    // 쓰기 잠금 대기. CLI 가 데몬의 쓰기를 기다릴 수 있게 한다.
    raw.pragma('busy_timeout = 5000')
    // FK cascade 가 실제로 동작하려면 켜야 한다 (SQLite 기본 off).
    raw.pragma('foreign_keys = ON')
    // NORMAL 은 WAL 에서 안전하며 FULL 보다 훨씬 빠르다.
    raw.pragma('synchronous = NORMAL')
  }

  const db = drizzle(raw, { schema })
  if (opts.migrate !== false && opts.readonly !== true) applySchema(raw)
  return db
}

export function closeDb(db: Db): void {
  db.$client.close()
}

/**
 * 스키마 마이그레이션.
 *
 * drizzle-kit 의 생성 마이그레이션 대신 직접 관리하는 이유:
 * 단일 사용자 로컬 DB 이고, 스키마가 곧 `schema.ts` 이므로
 * 버전 테이블 + 순차 스텝이 생성 파일보다 추적하기 쉽다.
 */
type Migration = { version: number; name: string; up: string[] }

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial',
    up: [
      `CREATE TABLE IF NOT EXISTS repos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        repo_id TEXT NOT NULL,
        path TEXT NOT NULL,
        default_branch TEXT,
        trusted INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      )`,
      'CREATE UNIQUE INDEX IF NOT EXISTS repos_repo_id ON repos (repo_id)',
      'CREATE INDEX IF NOT EXISTS repos_path ON repos (path)',

      `CREATE TABLE IF NOT EXISTS reviews (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        review_key TEXT NOT NULL,
        repo_id TEXT NOT NULL,
        patch_id TEXT NOT NULL,
        trigger TEXT NOT NULL,
        provider TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'running',
        status_detail TEXT,
        head_sha TEXT,
        base_sha TEXT,
        pr_number INTEGER,
        cost_usd_micros INTEGER,
        input_tokens INTEGER,
        output_tokens INTEGER,
        cache_read_tokens INTEGER,
        duration_ms INTEGER,
        started_at INTEGER NOT NULL,
        finished_at INTEGER
      )`,
      'CREATE UNIQUE INDEX IF NOT EXISTS reviews_review_key ON reviews (review_key)',
      'CREATE INDEX IF NOT EXISTS reviews_repo_patch ON reviews (repo_id, patch_id)',
      'CREATE INDEX IF NOT EXISTS reviews_status ON reviews (status)',

      `CREATE TABLE IF NOT EXISTS findings (
        id TEXT PRIMARY KEY,
        review_id INTEGER NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
        file TEXT NOT NULL,
        line_start INTEGER NOT NULL,
        line_end INTEGER NOT NULL,
        type TEXT NOT NULL,
        severity TEXT NOT NULL,
        category TEXT NOT NULL,
        effort_effort TEXT NOT NULL,
        effort_reward TEXT NOT NULL,
        confidence_permille INTEGER NOT NULL,
        verdict TEXT NOT NULL,
        short_summary TEXT NOT NULL,
        summary TEXT NOT NULL,
        failure_scenario TEXT NOT NULL,
        agent_prompt TEXT NOT NULL,
        suggested_patch TEXT,
        comment TEXT,
        provenance TEXT NOT NULL,
        estimated_review_minutes INTEGER,
        reachability TEXT,
        exploitability TEXT,
        schema_version INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL
      )`,
      'CREATE INDEX IF NOT EXISTS findings_review ON findings (review_id)',
      'CREATE INDEX IF NOT EXISTS findings_file ON findings (file)',
      'CREATE INDEX IF NOT EXISTS findings_severity ON findings (severity)',

      `CREATE TABLE IF NOT EXISTS rejected_candidates (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        review_id INTEGER NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
        file TEXT NOT NULL,
        dimension TEXT NOT NULL,
        summary TEXT NOT NULL,
        rebuttal TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )`,
      'CREATE INDEX IF NOT EXISTS rejected_review ON rejected_candidates (review_id)',

      `CREATE TABLE IF NOT EXISTS feedback (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        finding_id TEXT,
        repo_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        note TEXT,
        created_at INTEGER NOT NULL
      )`,
      'CREATE INDEX IF NOT EXISTS feedback_finding ON feedback (finding_id)',
      'CREATE INDEX IF NOT EXISTS feedback_kind ON feedback (kind)',

      `CREATE TABLE IF NOT EXISTS rule_proposals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        repo_id TEXT NOT NULL,
        text TEXT NOT NULL,
        scope TEXT NOT NULL DEFAULT 'auto',
        evidence_count INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'pending',
        source_pr_number INTEGER,
        usage_count INTEGER NOT NULL DEFAULT 0,
        last_used_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
      'CREATE INDEX IF NOT EXISTS proposals_repo_status ON rule_proposals (repo_id, status)',

      `CREATE TABLE IF NOT EXISTS dismissals (
        finding_id TEXT PRIMARY KEY,
        repo_id TEXT NOT NULL,
        reason TEXT,
        created_at INTEGER NOT NULL
      )`,
      'CREATE INDEX IF NOT EXISTS dismissals_repo ON dismissals (repo_id)',

      `CREATE TABLE IF NOT EXISTS security_learnings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        repo_id TEXT NOT NULL,
        guidance TEXT NOT NULL,
        scope TEXT NOT NULL,
        file_path TEXT,
        path_glob TEXT,
        updated_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      )`,
      'CREATE INDEX IF NOT EXISTS sec_learnings_repo ON security_learnings (repo_id)',

      `CREATE TABLE IF NOT EXISTS agent_transcripts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        review_id INTEGER NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
        label TEXT NOT NULL,
        blob_path TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        bytes INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      )`,
      'CREATE INDEX IF NOT EXISTS transcripts_review ON agent_transcripts (review_id)',
    ],
  },
  {
    version: 2,
    name: 'review_evidence_counters',
    // merge readiness 의 confidence 는 "근거를 얼마나 봤나"에 달려 있다.
    // 이 두 값을 기록하지 않으면 대시보드가 매번 근거 없음으로 판정한다.
    up: [
      'ALTER TABLE reviews ADD COLUMN tools_ran INTEGER',
      'ALTER TABLE reviews ADD COLUMN held_count INTEGER',
    ],
  },
  {
    version: 3,
    name: 'command_surface',
    up: [
      // `kind` 를 키에 넣는다 — issue comment 와 review comment 의 id 공간이
      // 다르므로 숫자만으로는 충돌할 수 있다.
      `CREATE TABLE IF NOT EXISTS processed_comments (
        comment_id INTEGER NOT NULL,
        kind TEXT NOT NULL,
        repo_id TEXT NOT NULL,
        pr_number INTEGER NOT NULL,
        command TEXT,
        acted INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (kind, comment_id)
      )`,
      'CREATE INDEX IF NOT EXISTS processed_pr ON processed_comments (repo_id, pr_number)',

      `CREATE TABLE IF NOT EXISTS pr_state (
        repo_id TEXT NOT NULL,
        pr_number INTEGER NOT NULL,
        paused INTEGER NOT NULL DEFAULT 0,
        ignored INTEGER NOT NULL DEFAULT 0,
        ignore_head_sha TEXT,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (repo_id, pr_number)
      )`,
    ],
  },
  {
    version: 4,
    name: 'check_overrides',
    // 체크 무시와 액션 건너뛰기는 **이 PR 에만** 적용된다. 설정이 아니라
    // PR 상태이므로 여기 둔다 (ADR-0017).
    up: [
      'ALTER TABLE pr_state ADD COLUMN checks_ignored INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE pr_state ADD COLUMN checks_ignored_by TEXT',
      'ALTER TABLE pr_state ADD COLUMN skipped_actions TEXT',
      'ALTER TABLE pr_state ADD COLUMN skip_all_actions INTEGER NOT NULL DEFAULT 0',
    ],
  },
  {
    version: 5,
    name: 'watched_orgs',
    // 대시보드에서 켜고 끄므로 설정 파일이 아니라 DB 에 둔다 — 파일이면
    // UI 와 데몬이 같은 파일을 두고 경합한다.
    up: [
      `CREATE TABLE IF NOT EXISTS watched_orgs (
        org TEXT PRIMARY KEY,
        enabled INTEGER NOT NULL DEFAULT 1,
        interval_seconds INTEGER NOT NULL DEFAULT 60,
        max_per_cycle INTEGER NOT NULL DEFAULT 5,
        commands INTEGER NOT NULL DEFAULT 1,
        last_polled_at INTEGER,
        last_error TEXT,
        created_at INTEGER NOT NULL
      )`,
      'CREATE INDEX IF NOT EXISTS watched_enabled ON watched_orgs (enabled)',
    ],
  },
  {
    version: 6,
    name: 'fired_triggers',
    // 체크박스는 체크된 채로 남는다. 어느 것을 이미 돌렸는지 기억하지 않으면
    // 폴링마다 같은 액션이 다시 돈다 — 커밋이 쌓이고 PR 이 늘어난다.
    up: [
      `CREATE TABLE IF NOT EXISTS fired_triggers (
        repo_id TEXT NOT NULL,
        pr_number INTEGER NOT NULL,
        comment_id INTEGER NOT NULL,
        trigger_key TEXT NOT NULL,
        fired_at INTEGER NOT NULL,
        PRIMARY KEY (comment_id, trigger_key)
      )`,
      'CREATE INDEX IF NOT EXISTS fired_pr ON fired_triggers (repo_id, pr_number)',
    ],
  },
  {
    version: 7,
    name: 'learnings',
    // `rule_proposals` 는 자동 채굴 제안만 담는 이름이었다. 실제로는 채팅·
    // 파일·CSV 로 만든 learning 이 같은 테이블에 들어가므로 이름을 맞춘다
    // (ADR-0008). 데이터는 그대로 옮겨간다.
    up: [
      'ALTER TABLE rule_proposals RENAME TO learnings',
      `ALTER TABLE learnings ADD COLUMN source TEXT NOT NULL DEFAULT 'auto'`,
      'ALTER TABLE learnings ADD COLUMN created_by TEXT',
      'ALTER TABLE learnings ADD COLUMN file_pattern TEXT',
      // **기본이 0 이다.** 기존 행에는 소스 PR 이 없으므로 PR 한정이 아니다.
      'ALTER TABLE learnings ADD COLUMN pr_scoped INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE learnings ADD COLUMN approved_at INTEGER',
      'DROP INDEX IF EXISTS proposals_repo_status',
      'CREATE INDEX IF NOT EXISTS learnings_repo_status ON learnings (repo_id, status)',
      'CREATE INDEX IF NOT EXISTS learnings_last_used ON learnings (last_used_at)',
    ],
  },
  {
    version: 8,
    name: 'finding_fingerprint',
    // 수락 판정은 "다음 증분 리뷰에서 이 지적이 사라졌나"를 묻는다. `id` 는
    // `patchId` 를 포함해 커밋마다 바뀌므로 그 질문에 답할 수 없다 (ADR-0008).
    //
    // 기존 행은 빈 문자열로 남는다. **역산할 수 없다** — 지문의 입력인 스니펫을
    // 저장하지 않기 때문이다. 빈 값은 판정에서 제외한다.
    up: [
      `ALTER TABLE findings ADD COLUMN fingerprint TEXT NOT NULL DEFAULT ''`,
      'CREATE INDEX IF NOT EXISTS findings_fingerprint ON findings (fingerprint)',
    ],
  },
  {
    version: 9,
    name: 'change_stacks',
    // 레이어 구조는 **스냅샷(patchId) 단위로 고정**된다 (ADR-0020). 같은
    // 변경을 다시 리뷰해도 레이어가 흔들리면 링크·앵커가 전부 깨진다.
    up: [
      `CREATE TABLE IF NOT EXISTS change_stacks (
        snapshot_id TEXT PRIMARY KEY,
        repo_id TEXT NOT NULL,
        review_id INTEGER,
        origin TEXT NOT NULL,
        layers TEXT NOT NULL,
        notes TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )`,
      'CREATE INDEX IF NOT EXISTS stacks_repo ON change_stacks (repo_id)',
    ],
  },
  {
    version: 10,
    name: 'read_findings',
    // 읽은 것 추적 (ADR-0020 티어 C). **finding id 로 건다** — 라인 번호가
    // 아니라서 주변 편집으로 흔들리지 않는다.
    up: [
      `CREATE TABLE IF NOT EXISTS read_findings (
        finding_id TEXT PRIMARY KEY,
        repo_id TEXT NOT NULL,
        read_at INTEGER NOT NULL
      )`,
      'CREATE INDEX IF NOT EXISTS read_repo ON read_findings (repo_id)',
    ],
  },
  {
    version: 11,
    name: 'plans',
    // **모든 버전을 보존한다** (ADR-0019). 무엇을·언제·왜 결정했는지가 감사
    // 추적이고, 덮어쓰면 "예전엔 왜 저렇게 했지"에 답할 수 없다.
    up: [
      `CREATE TABLE IF NOT EXISTS plans (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        repo_id TEXT NOT NULL,
        issue_number INTEGER NOT NULL,
        version INTEGER NOT NULL,
        markdown TEXT NOT NULL,
        plan_json TEXT NOT NULL,
        created_by TEXT,
        refine_request TEXT,
        created_at INTEGER NOT NULL
      )`,
      'CREATE UNIQUE INDEX IF NOT EXISTS plans_version ON plans (repo_id, issue_number, version)',
    ],
  },
  {
    version: 12,
    name: 'held_findings',
    /**
     * 게이트가 보류한 finding 을 **버리지 않고 남긴다**.
     *
     * 게이트는 확신이 낮다는 이유로 접는 것이지 틀렸다고 판정한 것이 아니다.
     * 실제로 보류 2건이 전부 진짜 결함이었던 적이 있다 (plan.md P11). 그런데
     * 저장을 안 해서 프로세스가 끝나면 사라졌고, 대시보드에서 지난 리뷰의
     * 보류를 볼 방법이 없었다.
     *
     * 같은 테이블에 두고 `held_reason` 으로 구분한다. 별도 테이블로 나누면
     * finding 을 읽는 코드가 두 벌이 되고, 보류가 게시로 승격될 때 옮겨야 한다.
     * **`activeFindings` 는 `held_reason IS NULL` 만 돌려준다** — 기존 호출자가
     * 갑자기 보류를 게시된 것으로 보면 안 된다.
     */
    up: ['ALTER TABLE findings ADD COLUMN held_reason TEXT'],
  },
  {
    version: 13,
    name: 'watched_orgs_fail_on',
    /**
     * 어느 심각도부터 **머지를 막을지**.
     *
     * 지금까지 `failOn` 은 CLI 플래그로만 있었고 데몬은 넘기지 않았다. 그래서
     * 데몬이 돌린 리뷰는 finding 이 몇 개든 `decideCheck` 가 `neutral` 을
     * 돌려줬고, GitHub commit status 에 `neutral` 이 없어 `success` 로
     * 나갔다 — **지적이 있어도 머지가 막히지 않았다.** 머지 게이트의 마지막
     * 고리가 끊겨 있었던 것이다.
     *
     * **리포 설정(`.veriqo.yaml`)이 아니라 여기 둔다.** 리뷰당하는 리포가
     * 자기 게이트의 강도를 정하면 게이트가 아니다 — 느슨하게 적어 두면
     * 그만이다. 이건 감시하는 쪽의 정책이다.
     *
     * `NULL` 은 **막지 않는다**는 뜻이고 기본값이다. 켜는 것은 사람이 정한다.
     */
    up: ['ALTER TABLE watched_orgs ADD COLUMN fail_on TEXT'],
  },
  {
    version: 14,
    name: 'pr_state_watched_head',
    /**
     * 감시가 **끝까지 처리한** head.
     *
     * 지금까지 이것은 데몬 메모리에만 있었다. 그래서 데몬을 재시작할 때마다 열린
     * PR 전부를 다시 처리했고 — 리뷰는 캐시로 넘어가도 pre-merge 체크·워크스루·
     * Change Stack 세션이 PR 마다 다시 떴다. 오늘 재시작 몇 번이 그렇게 모델
     * 한도를 태웠다.
     */
    up: ['ALTER TABLE pr_state ADD COLUMN watched_head_sha TEXT'],
  },
  {
    version: 15,
    name: 'dimension_results',
    /** 끊긴 리뷰를 이어서 돌리기 위한 차원별 출력. 리뷰가 성공하면 지운다 */
    up: [
      `CREATE TABLE IF NOT EXISTS dimension_results (
        review_key TEXT NOT NULL,
        dimension TEXT NOT NULL,
        output TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (review_key, dimension)
      )`,
    ],
  },
  {
    version: 16,
    name: 'check_results',
    /**
     * pre-merge 체크 결과 — **입력이 같으면 다시 판정하지 않는다.**
     *
     * 리뷰는 `reviewKey` 로 캐시되는데 체크는 매번 돌았다. 같은 head 를 두 번
     * 처리하면(웹훅 두 개가 겹치거나 재시작 뒤) 리뷰는 캐시로 넘어가도 체크 세션이
     * 다시 떴다 — 실측으로 acme-chat#71 이 그렇게 세션 하나(3.5분)를 더 썼다.
     */
    up: [
      `CREATE TABLE IF NOT EXISTS check_results (
        cache_key TEXT PRIMARY KEY,
        results TEXT NOT NULL,
        config_issues TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )`,
    ],
  },
  {
    version: 17,
    name: 'check_verdicts',
    /**
     * 체크 **하나씩** 캐시한다.
     *
     * 16 은 체크 묶음 전체를 diff 까지 포함한 한 키로 캐시했다. 그래서 푸시가 한 번
     * 오면 세 판정이 **전부** 무효가 됐다 — 제목·설명 판정은 diff 와 무관한데도.
     * 실측으로 PR 27개 중 12개가 체크를 2~3번 돌렸다.
     */
    up: [
      `CREATE TABLE IF NOT EXISTS check_verdicts (
        cache_key TEXT PRIMARY KEY,
        verdict TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )`,
      'DROP TABLE IF EXISTS check_results',
    ],
  },
  {
    version: 18,
    name: 'reviews_head_pushed_at',
    /**
     * head 커밋 시각 — **사용자가 겪는 지연의 기준점.**
     *
     * 지금까지 지연을 리뷰 행이 생긴 시각부터 쟀다. 그러면 자리 대기와 푸시 뭉침
     * 게이팅이 빠져 실제보다 짧게 보인다 — 실측으로 리뷰 행 기준 중앙값 9.2분이던 것이
     * 푸시 기준으로는 18분이었고 최대 50분이었다. 그 차이가 보이지 않으면 "병목이 없다"는
     * 잘못된 결론에 이른다 (실제로 그렇게 보고했다).
     */
    up: ['ALTER TABLE reviews ADD COLUMN head_pushed_at INTEGER'],
  },
  {
    version: 19,
    name: 'reviews_queued_at',
    /**
     * 이 PR 이 **리뷰 대상이 된 시각** — 우리 대기만 따로 재는 기준점.
     *
     * `head_pushed_at`(커밋 시각)으로 대기를 재면 우리가 기다린 것이 아닌 시간이
     * 섞인다: draft 로 있던 시간, 데몬이 꺼져 있던 시간, 라벨이 붙기 전 시간.
     * 실측 (2026-09-23): draft 였다가 해제된 acme-infra#186 이 **521분 대기**로
     * 계산됐고, 그 수치를 보고 자리 부족을 의심했다 — 실제로는 그 시간 내내 리뷰
     * 대상이 아니었다. 같은 착오를 하루에 세 번 했다.
     *
     * 이 값은 감시 루프가 이미 계산한다(`queuedAt`) — 줄 순서를 정하는 데 쓰고
     * 버렸을 뿐이다. 저장하면 두 숫자를 나눠 볼 수 있다:
     *
     *     순수 대기 = started_at - queued_at    (우리 책임)
     *     전체 지연 = finished_at - head_pushed_at  (작성자가 겪는 것)
     */
    up: ['ALTER TABLE reviews ADD COLUMN queued_at INTEGER'],
  },
]

export const SCHEMA_VERSION = MIGRATIONS.at(-1)?.version ?? 0

function applySchema(raw: Database.Database): void {
  raw.exec(`CREATE TABLE IF NOT EXISTS _migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at INTEGER NOT NULL
  )`)
  const applied = new Set(
    raw
      .prepare('SELECT version FROM _migrations')
      .all()
      .map((r) => (r as { version: number }).version),
  )

  for (const m of MIGRATIONS) {
    if (applied.has(m.version)) continue
    // 마이그레이션 하나는 원자적으로 적용한다. 중간에 실패하면 전부 되돌린다.
    const tx = raw.transaction(() => {
      // **트랜잭션 안에서 다시 확인한다.** 밖에서 읽은 목록은 이미 낡았을 수
      // 있다 — 데몬과 CLI 가 동시에 DB 를 열면 둘 다 "아직 안 됐다"로 보고
      // 둘 다 `ALTER TABLE` 을 시도해, 뒤늦은 쪽이 `duplicate column name` 으로
      // 죽는다. `openDb` 가 던지면 그 프로세스는 아무것도 못 한다.
      const done = raw.prepare('SELECT 1 FROM _migrations WHERE version = ?').get(m.version)
      if (done !== undefined) return
      for (const stmt of m.up) raw.exec(stmt)
      raw
        .prepare('INSERT INTO _migrations (version, name, applied_at) VALUES (?, ?, ?)')
        .run(m.version, m.name, Math.floor(Date.now() / 1000))
    })
    // `immediate` 는 쓰기 잠금을 **먼저** 잡는다. 기본 deferred 는 읽기로 시작해
    // 쓰기 승격에서 경합하고, 그때는 되돌릴 수 없는 지점을 이미 지났다.
    tx.immediate()
  }
}

/** 적용된 마이그레이션 버전 목록 */
export function appliedMigrations(db: Db): Array<{ version: number; name: string }> {
  return db.$client
    .prepare('SELECT version, name FROM _migrations ORDER BY version')
    .all() as Array<{ version: number; name: string }>
}
