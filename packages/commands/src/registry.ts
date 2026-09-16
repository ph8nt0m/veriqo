/**
 * `@veriqo` 명령 표면 — 32개 + 별칭 (ADR-0016).
 *
 * **선언적 테이블 하나가 정본이다.** 32개 × 위치 제약 × 별칭이면 파서 테스트
 * 매트릭스가 크다. 테이블을 두면 테스트가 테이블을 순회할 수 있고, `help` 출력도
 * 같은 테이블에서 나온다 — 구현과 안내가 벌어질 수 없다.
 */

/**
 * 명령이 쓰일 수 있는 자리.
 *
 * **위치 제약은 강제한다.** CodeRabbit 이 위치를 구분하는 데는 이유가 있다 —
 * `ignore` 가 코멘트에서 동작하면 "이 PR 을 영구히 리뷰하지 마라"가 아니라
 * "이번만 건너뛰어라"로 의미가 달라진다.
 */
export type CommandSite =
  | 'pr_comment'
  | 'pr_description'
  | 'review_thread_reply'
  | 'veriqo_comment_reply'

export const SITE_LABEL: Record<CommandSite, string> = {
  pr_comment: 'PR 코멘트',
  pr_description: 'PR 설명',
  review_thread_reply: '리뷰 스레드 답글',
  veriqo_comment_reply: 'Veriqo 코멘트 답글',
}

/** 명령 이름. 정본 표기이며 별칭은 여기로 접힌다 */
export type CommandName =
  | 'review'
  | 'full review'
  | 'pause'
  | 'resume'
  | 'ignore'
  | 'summary'
  | 'generate docstrings'
  | 'generate unit tests'
  | 'autofix'
  | 'autofix stacked pr'
  | 'local commit'
  | 'fix-ci'
  | 'fix-ci commit'
  | 'simplify'
  | 'resolve merge conflict'
  | 'plan'
  | 'generate sequence diagram'
  | 'approve'
  | 'resolve'
  | 'rate limit'
  | 'configuration'
  | 'generate configuration'
  | 'emit path instructions'
  | 'generate project vocabulary'
  | 'help'
  | 'configuration override'
  | 'run'
  | 'run pre-merge checks'
  | 'evaluate custom pre-merge check'
  | 'ignore pre-merge checks'
  | 'skip post-merge actions'
  | 'add a learning using'
  | 'import file'

export type CommandSpec = {
  name: CommandName
  /** 정본 이름 외에 받아 주는 표기. 소문자로 둔다 */
  aliases: readonly string[]
  sites: readonly CommandSite[]
  /** `help` 에 쓰는 한 줄 */
  summary: string
  /** 뒤에 인자가 반드시 와야 하나 */
  requiresArgs?: boolean
  /** 본문에 YAML 펜스가 있어야 하나 */
  requiresYaml?: boolean
  /**
   * 리뷰 쿼터를 소모하나. `rate limit` 이 소모하지 않는 것이 중요하다 —
   * 남은 한도를 확인하려고 한도를 쓰면 말이 안 된다.
   */
  consumesReview?: boolean
  /**
   * 이 명령을 받쳐 주는 기능이 어느 단계에서 오나.
   *
   * **없는 기능을 조용히 무시하지 않는다.** 명령을 받아 놓고 아무 일도 하지
   * 않으면 사용자는 도구가 고장 났다고 생각한다 — "아직 없고 언제 온다"를
   * 말하는 편이 낫다. 이 필드가 그 문장을 만든다.
   */
  needs?: string
}

const ALL_PR: readonly CommandSite[] = ['pr_comment']

/**
 * 명령 32개.
 *
 * 순서는 의미가 없다 — 파서가 **긴 별칭부터** 맞춰 보므로 여기 순서에 기대지
 * 않는다. `full review` 가 `review` 보다 먼저 매칭되어야 하는 것은 파서의 몫이다.
 */
export const COMMANDS: readonly CommandSpec[] = [
  {
    name: 'review',
    aliases: ['review', 'incremental review'],
    sites: ALL_PR,
    summary: '증분 리뷰 — 마지막 full review 이후의 코멘트를 고려해 새 변경만 본다',
    consumesReview: true,
  },
  {
    name: 'full review',
    aliases: ['full review'],
    sites: ALL_PR,
    summary: '전체 재리뷰 — 이 PR 에 이미 한 코멘트를 무시하고 전부 다시 본다',
    consumesReview: true,
  },
  { name: 'pause', aliases: ['pause'], sites: ALL_PR, summary: '자동 리뷰를 일시정지한다' },
  { name: 'resume', aliases: ['resume'], sites: ALL_PR, summary: '자동 리뷰를 재개한다' },
  {
    name: 'ignore',
    aliases: ['ignore'],
    // **설명에만 둔다.** 설명에 남아 있는 동안 자동 리뷰를 하지 않고, 지우면
    // 다음 커밋부터 재개된다. 코멘트에 쓰면 그 영속성이 표현되지 않는다.
    sites: ['pr_description'],
    summary: '이 PR 의 자동 리뷰를 끈다 (설명에서 지우면 다음 커밋부터 재개). chat 은 계속 된다',
  },
  {
    name: 'summary',
    aliases: ['summary'],
    sites: ['pr_description'],
    summary: '요약이 들어갈 자리 표시 — 명령이 아니라 플레이스홀더다',
  },
  {
    name: 'generate docstrings',
    aliases: ['generate docstrings'],
    sites: ALL_PR,
    summary: 'docstring 을 생성하는 PR 을 연다',
  },
  {
    name: 'generate unit tests',
    aliases: ['generate unit tests'],
    sites: ALL_PR,
    summary: '단위 테스트를 생성한다',
  },
  {
    name: 'autofix stacked pr',
    aliases: ['autofix stacked pr', 'auto-fix stacked pr', 'auto fix stacked pr'],
    sites: ['pr_comment', 'review_thread_reply'],
    summary: '미해결 finding 을 스택 PR 로 고친다 (원본 브랜치 무손상)',
  },
  {
    name: 'autofix',
    aliases: ['autofix', 'auto-fix', 'auto fix'],
    // 스레드 답글이면 **그 스레드만**, PR 대화면 전체 미해결 스레드.
    sites: ['pr_comment', 'review_thread_reply'],
    summary: '미해결 finding 을 고쳐 커밋한다 (스레드 답글이면 그 스레드만)',
  },
  {
    name: 'local commit',
    aliases: ['local commit'],
    // 준비된 변경이 어느 코멘트에 딸려 있는지 알아야 하므로 우리 코멘트 답글이다.
    sites: ['veriqo_comment_reply'],
    summary: '준비된 변경을 현재 브랜치에 커밋한다',
  },
  {
    name: 'fix-ci commit',
    aliases: ['fix-ci commit', 'fix ci commit', 'fixci commit'],
    sites: ALL_PR,
    summary: 'CI 실패를 고쳐 이 브랜치에 커밋한다',
  },
  {
    name: 'fix-ci',
    aliases: ['fix-ci', 'fix ci', 'fixci'],
    sites: ALL_PR,
    summary: 'CI 실패를 고친다 (commit 없으면 스택 PR)',
  },
  {
    name: 'plan',
    aliases: ['plan'],
    // 이슈에서도 PR 에서도 쓴다. **자리 제약이 의미를 바꾸지 않는다** —
    // 어디서 부르든 "이걸 어떻게 만들까"를 묻는 것이다 (ADR-0019).
    sites: ALL_PR,
    summary: '구현 계획을 만든다 — Summary·Research·Design Choices·Phases·Tasks·Agent Prompt',
  },
  {
    name: 'simplify',
    aliases: ['simplify'],
    sites: ALL_PR,
    summary: '코드를 단순화한다 (public API·export 이름·테스트 단정은 건드리지 않는다)',
  },
  {
    name: 'resolve merge conflict',
    // 단수·복수 둘 다 받는다. 실제로 둘 다 쓴다.
    aliases: ['resolve merge conflicts', 'resolve merge conflict'],
    sites: ALL_PR,
    summary: '머지 충돌을 풀어 브랜치에 머지 커밋을 만든다',
  },
  {
    name: 'generate sequence diagram',
    aliases: ['generate sequence diagram', 'generate diagram', 'generate diagrams'],
    sites: ALL_PR,
    summary: '변경의 다이어그램을 낸다 (변경 성격에 맞는 종류를 고른다)',
  },
  {
    name: 'approve',
    aliases: ['approve'],
    // **최상위 코멘트만.** 승인은 PR 전체에 대한 행위다.
    sites: ALL_PR,
    summary: '스레드를 전부 resolve 하고 승인한다 (request_changes_workflow 필요)',
  },
  {
    name: 'resolve',
    aliases: ['resolve'],
    sites: ALL_PR,
    summary: '모든 코멘트를 resolve 한다 — **수락으로 세지 않는다**',
  },
  {
    name: 'rate limit',
    aliases: ['rate limit', 'rate-limit', 'limits', 'quota', 'reviews remaining?'],
    sites: ALL_PR,
    // 남은 한도를 확인하려고 한도를 쓰면 말이 안 된다.
    summary: '남은 리뷰 한도를 본다 (리뷰를 소모하지 않는다)',
  },
  {
    name: 'configuration',
    aliases: ['configuration', 'config'],
    sites: ALL_PR,
    summary: '해석된 설정을 출처 주석과 함께 보여준다',
  },
  {
    name: 'generate configuration',
    aliases: ['generate configuration'],
    sites: ALL_PR,
    summary: '현재 설정을 `.coderabbit.yaml` 로 내보내는 PR 을 연다',
  },
  {
    name: 'emit path instructions',
    aliases: ['emit path instructions', 'emit path-instructions'],
    sites: ALL_PR,
    summary: '최근 7일 path instruction 제안을 병합한 PR 을 연다',
    needs: 'P15 (learnings 제안 수집)',
  },
  {
    name: 'generate project vocabulary',
    aliases: ['generate project vocabulary', 'generate vocabulary', 'generate project vocab'],
    sites: ALL_PR,
    summary: '프로젝트 고유 용어를 최대 50개 뽑는다',
    needs: 'P15 (knowledge base)',
  },
  { name: 'help', aliases: ['help'], sites: ALL_PR, summary: '명령 레퍼런스를 보여준다' },
  {
    name: 'configuration override',
    aliases: ['configuration override'],
    // 설명에만 둔다 — 이 PR 전체에 걸리는 설정이기 때문이다.
    sites: ['pr_description'],
    requiresYaml: true,
    summary: '이 PR 만 설정을 덮어쓴다 (허용 키 2개 외에는 전체 거부)',
  },
  {
    name: 'run pre-merge checks',
    aliases: ['run pre-merge checks'],
    sites: ALL_PR,
    summary: 'pre-merge 체크를 다시 돌린다',
  },
  {
    name: 'run',
    aliases: ['run'],
    sites: ALL_PR,
    requiresArgs: true,
    summary: '커스텀 finishing touch 레시피를 돌린다 — `run <recipe>`',
  },
  {
    name: 'evaluate custom pre-merge check',
    aliases: ['evaluate custom pre-merge check'],
    sites: ALL_PR,
    requiresArgs: true,
    summary:
      '저장 전에 커스텀 체크를 시험한다 — `--name X --instructions Y [--mode error|warning]`',
  },
  {
    name: 'ignore pre-merge checks',
    aliases: ['ignore pre-merge checks'],
    sites: ALL_PR,
    summary: '실패한 체크를 무시하고 언블록한다',
  },
  {
    name: 'skip post-merge actions',
    aliases: ['skip post-merge actions'],
    sites: ALL_PR,
    summary: 'post-merge 액션을 건너뛴다 — `--name "A"` 로 고를 수 있다 (이름 정확 일치)',
  },
  {
    name: 'add a learning using',
    aliases: ['add a learning using'],
    sites: ALL_PR,
    requiresArgs: true,
    summary: '파일 내용을 learnings 로 넣는다 — `add a learning using <경로>`',
  },
  {
    name: 'import file',
    aliases: ['import file'],
    sites: ALL_PR,
    requiresArgs: true,
    summary: 'CSV 를 learnings 로 임포트한다 — `import file <x>.csv as Learnings data`',
  },
]

/**
 * 이 명령을 받쳐 주는 기능이 아직 없을 때 돌려줄 안내.
 *
 * 조용히 무시하는 것과 "아직 없다"고 말하는 것은 다르다. 전자는 고장으로
 * 읽히고, 후자는 기다릴 수 있게 한다.
 */
export function notImplementedMessage(spec: CommandSpec): string | undefined {
  if (spec.needs === undefined) return undefined
  return `\`${spec.name}\` 는 아직 구현되지 않았다 — ${spec.needs} 에서 온다.`
}

/** 이름으로 찾는다 */
export function findCommand(name: CommandName): CommandSpec | undefined {
  return COMMANDS.find((c) => c.name === name)
}

/**
 * 별칭을 **긴 것부터** 나열한다.
 *
 * `full review` 가 `review` 보다, `fix-ci commit` 이 `fix-ci` 보다, `autofix
 * stacked pr` 이 `autofix` 보다 먼저 맞춰져야 한다. 길이 내림차순이 그 순서를
 * 보장한다 — 테이블 순서에 기대면 항목을 추가할 때 조용히 깨진다.
 */
export const ALIASES_LONGEST_FIRST: ReadonlyArray<{ alias: string; spec: CommandSpec }> =
  COMMANDS.flatMap((spec) => spec.aliases.map((alias) => ({ alias, spec }))).sort(
    (a, b) => b.alias.length - a.alias.length || (a.alias < b.alias ? -1 : 1),
  )
