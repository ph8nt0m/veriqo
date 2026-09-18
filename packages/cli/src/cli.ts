#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { applyCredentials, loadCredentialsFile } from '@veriqo/core'
import { type HookFlags, hookCommand, type TrustFlags, trustCommand } from './admin-commands.js'
import {
  cancelCommand,
  type DaemonFlags,
  daemonCommand,
  reloadCommand,
  statusCommand,
} from './daemon-command.js'
import { type LearningsFlags, learningsCommand } from './learnings-command.js'
import { type OrgWatchFlags, orgWatchCommand } from './org-watch-command.js'
import { type PostFlags, postCommand } from './post-command.js'
import { runPrCommand } from './pr-command-runner.js'
import { formatError, type ReviewFlags, reviewCommand } from './review-command.js'
import { type SecurityFlags, securityCommand } from './security-command.js'
import { type ToolsFlags, toolsCommand } from './tools-command.js'
import { type WatchFlags, watchCommand } from './watch-command.js'

/**
 * `veriqo` 엔트리포인트.
 *
 * stdout 은 **결과 전용**이다. 진행 상황·경고는 stderr 로 낸다 —
 * `veriqo review --json | jq` 가 동작해야 한다.
 */

const USAGE = `veriqo — 로컬 코드 리뷰

사용법:
  veriqo review [옵션]          로컬 변경을 리뷰한다 (게시하지 않는다)
  veriqo pr <번호|URL> [옵션]   PR 을 리뷰하고 결과를 게시한다
  veriqo pr <번호> <명령>       PR 명령을 실행한다 (예: resolve · rate limit · help)
  veriqo install-hook [옵션]    pre-push 훅을 설치한다 (기본 비차단)
  veriqo trust [리포] [옵션]    리포를 신뢰 목록에 넣는다
  veriqo watch [옵션]           열린 PR 을 폴링해 자동 리뷰한다
  veriqo watch --org <조직>     조직 전체의 PR 을 감시한다
  veriqo daemon [옵션]          데몬 + 대시보드를 띄운다 (127.0.0.1 전용)
  veriqo daemon reload          도는 리뷰가 끝나면 데몬을 새 코드로 다시 띄운다
  veriqo status                 도는 리뷰·Devin 자리·재시작 대기 여부를 본다
  veriqo cancel <리뷰 번호>      리뷰 하나를 취소한다 (PR 은 막지 않는다)
  veriqo learnings [옵션]       learnings 를 보고 승인하고 파일로 내보낸다
  veriqo security --format <형식>  결과를 SARIF·CSV·JSON·agents 로 내보낸다
  veriqo tools [id...]          프로비저닝 가능한 정적분석 툴을 보고 설치한다

스코프 (ADR-0003):
  --base <브랜치>        이 브랜치와의 merge-base 부터 비교 (기본: 기본 브랜치 자동 감지)
  --base-commit <sha>    이 커밋부터 비교
  --committed            커밋된 변경만
  --uncommitted          워킹 트리 변경만 (staged + unstaged)
  --include-untracked    git 에 추가되지 않은 파일도 포함
  --dir <경로>           이 하위 경로의 변경만

출력:
  --json                 기계 판독용 JSON
  --dry-run              프롬프트만 조립해 출력한다. claude 를 호출하지 않고 DB 도 쓰지 않는다
  --color                ANSI 색 사용

실행:
  --force                캐시를 무시하고 다시 리뷰한다
  --effort <수준>        low | medium | high | xhigh | max (max 는 검증을 2회 돌린다)
  --model <이름>         기본은 Claude Code 세션 기본 모델
  --dimension <이름>     차원을 골라 돌린다. 여러 번 쓸 수 있다 (기본: 6차원 전부)
  --no-verify            적대적 검증을 끈다. 빠르지만 오탐이 늘어난다
  --combined             여섯 관점을 한 세션에서 본다 (에이전트 프로바이더용 실험)
  --full-files           바뀐 파일의 전문을 프롬프트에 싣는다 (툴 호출을 줄이는 실험)
  --no-static-analysis   린터를 돌리지 않는다. 린터가 잡을 것도 Opus 가 찾아야 한다
  --no-checks            pre-merge 체크를 돌리지 않는다 (기본: 스키마 기본값대로 돈다)

노이즈 게이트 (ADR-0009 — 기본값은 조용한 쪽이다):
  --strictness <1|2|3>   1 관대 · 2 기본 · 3 엄격 (major 이상 + CONFIRMED 만)
  --min-confidence <0~1> 확신 임계 (기본 0.7)
  --no-skip-rules        문서·락파일만 바뀐 변경도 리뷰한다
  --concurrency <n>      동시에 띄우는 claude 프로세스 수 (기본 4)
  --cwd <경로>           이 디렉터리의 리포를 리뷰한다 (기본: 현재 디렉터리)

veriqo tools 전용:
  --install              설치한다 (--yes 가 함께 있어야 실제로 받는다)
  --yes                  동의. **없으면 무엇이 생기는지 보여주기만 한다**
  --json                 JSON 으로 출력한다

veriqo security 전용:
  --format <형식>        sarif · csv · json · agents (기본 sarif)
  --out <경로>           파일로 쓴다 (기본: 표준 출력)
  --security-only        보안 카테고리만 내보낸다

veriqo learnings 전용:
  --export               .veriqo/learned.md 에 승인된 규약을 쓴다 (사람이 읽는 사본)
  --approve <id>         learning 을 승인한다
  --reject <id>          learning 을 거부한다
  --json                 JSON 으로 출력한다

veriqo daemon 전용:
  --port <n>             포트 (기본 7391, 점유 시 자동 증가)
  --static <경로>        대시보드 정적 자산 디렉터리
                         (기본: 번들된 대시보드. pnpm build:ui 로 만든다)
  --public-url <url>     cloudflared 터널로 공개할 https 주소
                         이 호스트로 온 요청에만 비밀번호를 요구한다 (로컬은 무마찰)
  --password-file <경로> 공개 접속 비밀번호 파일 (0600 이어야 한다)
                         기본: ~/.config/veriqo/dashboard-password
                         VERIQO_DASHBOARD_PASSWORD 환경변수가 파일보다 세다

veriqo watch 전용:
  --org <조직>           조직 전체의 PR 을 감시한다 (리포를 미리 클론하지 않아도 된다)
  --repo <이름>          --org 안에서 이 리포만. 여러 번 쓸 수 있다
  --workspace <경로>     --org 의 클론 위치 (기본: 데이터 디렉터리/repos)
  --max-per-cycle <n>    한 회차에 리뷰할 최대 PR 수 (기본 5)
  --interval <초>        폴링 간격 (기본 60)
  --no-commands          @veriqo 명령 감지를 끈다 (기본: 켜짐)
  --once                 한 번만 돌고 끝낸다 (cron 에서 쓴다)
  --include-draft        draft PR 도 리뷰한다
  --include-bots         봇이 연 PR 도 리뷰한다
  --author <로그인>      이 작성자만 리뷰한다. 여러 번 쓸 수 있다

veriqo install-hook 전용:
  --blocking             리뷰 결과가 나쁘면 푸시를 막는다 (기본: 막지 않는다 —
                         훅이 푸시를 막으면 --no-verify 가 습관이 된다)
  --uninstall            veriqo 구간만 제거한다. 훅 파일은 남긴다

veriqo trust 전용:
  --list                 등록된 리포와 신뢰 상태를 나열한다
  --revoke               신뢰를 해제한다

veriqo pr 전용:
  --dry-run              SCM 에 아무것도 쓰지 않는다. 무엇을 올릴지만 보여준다
  --fail-on <severity>   critical | major | minor — 이 이상이면 체크를 failure 로
                         (기본은 발견이 있어도 통과시킨다 — 도구가 머지를 막으면
                          사람들이 도구를 끈다)
`

async function main(argv: string[]): Promise<number> {
  const command = argv[0]
  if (command === undefined || command === '--help' || command === '-h' || command === 'help') {
    process.stdout.write(USAGE)
    return command === undefined ? 1 : 0
  }

  /**
   * 자격증명 파일을 env 에 채운다 — **모든 커맨드가 지나는 자리다.**
   *
   * 예전에는 `daemon` 안에서만 읽었다. 그래서 `veriqo review` 를
   * `VERIQO_PROVIDER=openrouter` 로 돌리면 키를 못 찾아 그대로 죽었다.
   * 자격증명은 프로세스 전체의 관심사이고, 커맨드마다 배선하면 **먼저
   * 시험하는 경로가 틀린다** — 실제로 그렇게 됐다.
   *
   * 깨진 파일이면 던진다. 조용히 넘기면 설정했다고 믿는 채로 안 된다.
   */
  try {
    applyCredentials(process.env, loadCredentialsFile())
  } catch (e) {
    process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`)
    return 1
  }
  const KNOWN = [
    'review',
    'pr',
    'install-hook',
    'trust',
    'watch',
    'daemon',
    'learnings',
    'security',
    'tools',
    'status',
    'cancel',
  ]
  if (!KNOWN.includes(command)) {
    process.stderr.write(`알 수 없는 커맨드: ${command}\n\n${USAGE}`)
    return 1
  }
  // `veriqo review --help` 도 동작해야 한다. parseArgs 는 --help 를 모르므로 먼저 처리한다.
  if (argv.includes('--help') || argv.includes('-h')) {
    process.stdout.write(USAGE)
    return 0
  }

  let parsed: ReturnType<typeof parseArgs>
  try {
    parsed = parseArgs({
      args: argv.slice(1),
      // `pr` 과 `trust` 는 대상을 positional 로 받는다.
      allowPositionals:
        command === 'pr' ||
        command === 'trust' ||
        command === 'tools' ||
        command === 'daemon' ||
        command === 'cancel',
      options: {
        base: { type: 'string' },
        'base-commit': { type: 'string' },
        committed: { type: 'boolean' },
        uncommitted: { type: 'boolean' },
        'include-untracked': { type: 'boolean' },
        dir: { type: 'string' },
        json: { type: 'boolean' },
        'dry-run': { type: 'boolean' },
        force: { type: 'boolean' },
        effort: { type: 'string' },
        model: { type: 'string' },
        color: { type: 'boolean' },
        dimension: { type: 'string', multiple: true },
        'no-verify': { type: 'boolean' },
        combined: { type: 'boolean' },
        'full-files': { type: 'boolean' },
        'no-static-analysis': { type: 'boolean' },
        'no-commands': { type: 'boolean' },
        'no-checks': { type: 'boolean' },
        org: { type: 'string' },
        repo: { type: 'string', multiple: true },
        workspace: { type: 'string' },
        'max-per-cycle': { type: 'string' },
        cwd: { type: 'string' },
        'fail-on': { type: 'string' },
        strictness: { type: 'string' },
        'min-confidence': { type: 'string' },
        'no-skip-rules': { type: 'boolean' },
        blocking: { type: 'boolean' },
        uninstall: { type: 'boolean' },
        list: { type: 'boolean' },
        revoke: { type: 'boolean' },
        interval: { type: 'string' },
        once: { type: 'boolean' },
        'include-draft': { type: 'boolean' },
        'include-bots': { type: 'boolean' },
        author: { type: 'string', multiple: true },
        port: { type: 'string' },
        'public-url': { type: 'string' },
        'password-file': { type: 'string' },
        static: { type: 'string' },
        host: { type: 'string' },
        concurrency: { type: 'string' },
        // `learnings --export` 는 값이 없고 `security --format sarif` 는 값이 있다.
        // **한 이름으로 겸하지 않는다** — parseArgs 는 문자열 옵션에 값이 없으면
        // `Option '--export <value>' argument missing` 으로 죽는다 (실측).
        export: { type: 'boolean' },
        format: { type: 'string' },
        out: { type: 'string' },
        'security-only': { type: 'boolean' },
        install: { type: 'boolean' },
        yes: { type: 'boolean' },
        approve: { type: 'string' },
        reject: { type: 'string' },
      },
    })
  } catch (e) {
    process.stderr.write(`${formatError(e)}\n\n${USAGE}`)
    return 2
  }

  const v = parsed.values
  const flags: ReviewFlags = {}
  if (typeof v.base === 'string') flags.base = v.base
  if (typeof v['base-commit'] === 'string') flags.baseCommit = v['base-commit']
  if (v.committed === true) flags.committed = true
  if (v.uncommitted === true) flags.uncommitted = true
  if (v['include-untracked'] === true) flags.includeUntracked = true
  if (typeof v.dir === 'string') flags.dir = v.dir
  if (v.json === true) flags.json = true
  if (v['dry-run'] === true) flags.dryRun = true
  if (v.force === true) flags.force = true
  if (typeof v.effort === 'string') flags.effort = v.effort
  if (typeof v.model === 'string') flags.model = v.model
  if (Array.isArray(v.dimension)) {
    // parseArgs 의 multiple 값은 (string|boolean)[] 로 타입이 잡힌다.
    flags.dimensions = v.dimension.filter((d): d is string => typeof d === 'string')
  }
  if (v['no-verify'] === true) flags.noVerify = true
  if (v.combined === true) flags.combined = true
  if (v['full-files'] === true) flags.fullFiles = true
  if (v['no-static-analysis'] === true) flags.noStaticAnalysis = true
  if (typeof v.cwd === 'string') flags.cwd = v.cwd
  if (v['no-skip-rules'] === true) flags.noSkipRules = true
  if (typeof v.strictness === 'string') {
    const n = Number.parseInt(v.strictness, 10)
    if (n !== 1 && n !== 2 && n !== 3) {
      process.stderr.write(`--strictness 는 1 | 2 | 3 이어야 한다: ${v.strictness}\n`)
      return 2
    }
    flags.strictness = n
  }
  if (typeof v['min-confidence'] === 'string') {
    const x = Number.parseFloat(v['min-confidence'])
    if (!Number.isFinite(x) || x < 0 || x > 1) {
      process.stderr.write(`--min-confidence 는 0~1 이어야 한다: ${v['min-confidence']}\n`)
      return 2
    }
    flags.minConfidence = x
  }
  if (typeof v.concurrency === 'string') {
    const n = Number.parseInt(v.concurrency, 10)
    if (!Number.isInteger(n) || n < 1) {
      process.stderr.write(`--concurrency 는 1 이상의 정수여야 한다: ${v.concurrency}\n`)
      return 2
    }
    flags.concurrency = n
  }
  // 색은 명시 요청 또는 TTY 일 때만. 파이프로 넘기면 끈다.
  flags.color = v.color === true || (v.color === undefined && process.stdout.isTTY === true)

  const io = {
    stdout: (s: string) => process.stdout.write(`${s}\n`),
    stderr: (s: string) => process.stderr.write(`${s}\n`),
  }

  if (command === 'status') return await statusCommand(io)
  if (command === 'cancel') return await cancelCommand(parsed.positionals[0], io)
  if (command === 'daemon' && parsed.positionals[0] === 'reload') return await reloadCommand(io)
  if (command === 'daemon' && parsed.positionals.length > 0) {
    process.stderr.write(`모르는 daemon 하위 명령이다: ${parsed.positionals[0]} (reload)\n`)
    return 2
  }
  if (command === 'daemon') {
    const dFlags: DaemonFlags = {}
    if (typeof v.static === 'string') dFlags.staticDir = v.static
    if (typeof v.host === 'string') dFlags.host = v.host
    if (typeof v['public-url'] === 'string') dFlags.publicUrl = v['public-url']
    if (typeof v['password-file'] === 'string') dFlags.passwordFile = v['password-file']
    if (typeof v.port === 'string') {
      const n = Number.parseInt(v.port, 10)
      if (!Number.isInteger(n) || n < 1 || n > 65535) {
        process.stderr.write(`--port 는 1~65535 여야 한다: ${v.port}\n`)
        return 2
      }
      dFlags.port = n
    }
    return await daemonCommand(dFlags, io)
  }

  if (command === 'watch' && typeof v.org === 'string') {
    // 조직 모드. 로컬 원격이 아니라 조직에서 리포를 찾는다.
    const oFlags: OrgWatchFlags = { org: v.org }
    if (flags.dryRun === true) oFlags.dryRun = true
    if (v.once === true) oFlags.once = true
    if (v['include-draft'] === true) oFlags.includeDraft = true
    if (v['include-bots'] === true) oFlags.includeBots = true
    if (v['no-commands'] === true) oFlags.noCommands = true
    if (typeof v.workspace === 'string') oFlags.workspace = v.workspace
    if (Array.isArray(v.repo)) {
      oFlags.onlyRepos = v.repo.filter((r): r is string => typeof r === 'string')
    }
    if (Array.isArray(v.author)) {
      oFlags.onlyAuthors = v.author.filter((a): a is string => typeof a === 'string')
    }
    if (typeof v.interval === 'string') {
      const n = Number.parseInt(v.interval, 10)
      if (!Number.isInteger(n) || n < 5) {
        process.stderr.write(`--interval 은 5 이상의 정수여야 한다: ${v.interval}\n`)
        return 2
      }
      oFlags.intervalSeconds = n
    }
    if (typeof v['max-per-cycle'] === 'string') {
      const n = Number.parseInt(v['max-per-cycle'], 10)
      if (!Number.isInteger(n) || n < 1) {
        process.stderr.write(`--max-per-cycle 은 1 이상이어야 한다: ${v['max-per-cycle']}\n`)
        return 2
      }
      oFlags.maxPerCycle = n
    }
    const failOnO = v['fail-on']
    if (typeof failOnO === 'string') {
      if (!['critical', 'major', 'minor'].includes(failOnO)) {
        process.stderr.write(`--fail-on 은 critical | major | minor 여야 한다: ${failOnO}\n`)
        return 2
      }
      oFlags.failOn = failOnO as 'critical' | 'major' | 'minor'
    }
    return await orgWatchCommand(oFlags, io)
  }

  if (command === 'watch') {
    const watchFlags: WatchFlags = {}
    if (flags.cwd !== undefined) watchFlags.cwd = flags.cwd
    if (flags.dryRun === true) watchFlags.dryRun = true
    if (v.once === true) watchFlags.once = true
    if (v['include-draft'] === true) watchFlags.includeDraft = true
    if (v['include-bots'] === true) watchFlags.includeBots = true
    if (v['no-commands'] === true) watchFlags.noCommands = true
    if (Array.isArray(v.author)) {
      watchFlags.onlyAuthors = v.author.filter((a): a is string => typeof a === 'string')
    }
    if (typeof v.interval === 'string') {
      const n = Number.parseInt(v.interval, 10)
      if (!Number.isInteger(n) || n < 5) {
        process.stderr.write(`--interval 은 5 이상의 정수여야 한다: ${v.interval}\n`)
        return 2
      }
      watchFlags.intervalSeconds = n
    }
    const failOnW = v['fail-on']
    if (typeof failOnW === 'string') {
      if (!['critical', 'major', 'minor'].includes(failOnW)) {
        process.stderr.write(`--fail-on 은 critical | major | minor 여야 한다: ${failOnW}\n`)
        return 2
      }
      watchFlags.failOn = failOnW as 'critical' | 'major' | 'minor'
    }
    return await watchCommand(watchFlags, io)
  }

  if (command === 'install-hook') {
    const hookFlags: HookFlags = {}
    if (flags.cwd !== undefined) hookFlags.cwd = flags.cwd
    if (v.blocking === true) hookFlags.blocking = true
    if (v.uninstall === true) hookFlags.uninstall = true
    const failOn = v['fail-on']
    if (typeof failOn === 'string') {
      if (!['critical', 'major', 'minor'].includes(failOn)) {
        process.stderr.write(`--fail-on 은 critical | major | minor 여야 한다: ${failOn}\n`)
        return 2
      }
      hookFlags.failOn = failOn as 'critical' | 'major' | 'minor'
    }
    return await hookCommand(hookFlags, io)
  }

  if (command === 'tools') {
    const tf: ToolsFlags = {}
    if (parsed.positionals.length > 0) tf.ids = parsed.positionals
    if (v.install === true) tf.install = true
    if (v.yes === true) tf.yes = true
    if (v.json === true) tf.json = true
    return await toolsCommand(tf, io)
  }

  if (command === 'security') {
    const sf: SecurityFlags = {}
    if (flags.cwd !== undefined) sf.cwd = flags.cwd
    if (typeof v.format === 'string') sf.format = v.format
    if (typeof v.out === 'string') sf.out = v.out
    if (v['security-only'] === true) sf.securityOnly = true
    return await securityCommand(sf, io)
  }

  if (command === 'learnings') {
    const lf: LearningsFlags = {}
    if (flags.cwd !== undefined) lf.cwd = flags.cwd
    if (v.export === true) lf.export = true
    if (v.json === true) lf.json = true
    for (const [name, key] of [
      ['approve', 'approve'],
      ['reject', 'reject'],
    ] as const) {
      const raw = v[name]
      if (typeof raw !== 'string') continue
      const n = Number.parseInt(raw, 10)
      // **조용히 무시하지 않는다.** `--approve abc` 를 넘겼는데 목록만
      // 나오면 승인된 줄 안다.
      if (!Number.isInteger(n) || n < 1) {
        process.stderr.write(`--${name} 은 learning id (양의 정수) 여야 한다: ${raw}\n`)
        return 2
      }
      lf[key] = n
    }
    return await learningsCommand(lf, io)
  }

  if (command === 'trust') {
    const trustFlags: TrustFlags = {}
    if (flags.cwd !== undefined) trustFlags.cwd = flags.cwd
    if (v.list === true) trustFlags.list = true
    if (v.revoke === true) trustFlags.revoke = true
    const target = parsed.positionals[0]
    if (target !== undefined) trustFlags.target = target
    return await trustCommand(trustFlags, io)
  }

  if (command === 'pr') {
    const target = parsed.positionals[0]
    if (target === undefined) {
      process.stderr.write(`veriqo pr 은 PR 번호나 URL 이 필요하다\n\n${USAGE}`)
      return 2
    }
    // `veriqo pr <n> <명령>` — PR 코멘트와 **같은 핸들러**를 쓴다 (ADR-0016).
    // 위치 인자가 더 있으면 리뷰가 아니라 명령이다.
    const rest = parsed.positionals.slice(1).join(' ').trim()
    if (rest !== '') {
      return await runPrCommand(
        {
          target,
          command: rest,
          ...(flags.cwd !== undefined ? { cwd: flags.cwd } : {}),
          ...(flags.dryRun === true ? { dryRun: true } : {}),
        },
        io,
      )
    }

    const failOn = v['fail-on']
    if (failOn !== undefined && !['critical', 'major', 'minor'].includes(String(failOn))) {
      process.stderr.write(`--fail-on 은 critical | major | minor 여야 한다: ${String(failOn)}\n`)
      return 2
    }
    const postFlags: PostFlags = { target }
    // 관리 클론에서는 로컬 브랜치가 낡는다. `--base origin/main` 으로 넘긴다.
    if (flags.base !== undefined) postFlags.baseOverride = flags.base
    if (flags.dryRun === true) postFlags.dryRun = true
    if (flags.force === true) postFlags.force = true
    if (flags.noVerify === true) postFlags.noVerify = true
    if (flags.noStaticAnalysis === true) postFlags.noStaticAnalysis = true
    if (v['no-checks'] === true) postFlags.noChecks = true
    if (flags.model !== undefined) postFlags.model = flags.model
    if (flags.effort !== undefined) postFlags.effort = flags.effort
    if (flags.concurrency !== undefined) postFlags.concurrency = flags.concurrency
    if (flags.cwd !== undefined) postFlags.cwd = flags.cwd
    if (typeof failOn === 'string') {
      postFlags.failOn = failOn as 'critical' | 'major' | 'minor'
    }
    return await postCommand(postFlags, io)
  }

  return await reviewCommand(flags, io)
}

main(process.argv.slice(2))
  .then((code) => {
    process.exitCode = code
  })
  .catch((e: unknown) => {
    process.stderr.write(`${formatError(e)}\n`)
    process.exitCode = 1
  })
