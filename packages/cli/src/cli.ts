#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { formatError, type ReviewFlags, reviewCommand } from './review-command.js'

/**
 * `veriqo` 엔트리포인트.
 *
 * stdout 은 **결과 전용**이다. 진행 상황·경고는 stderr 로 낸다 —
 * `veriqo review --json | jq` 가 동작해야 한다.
 */

const USAGE = `veriqo — 로컬 코드 리뷰

사용법:
  veriqo review [옵션]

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
  --effort <수준>        low | medium | high | xhigh | max
  --model <이름>         기본은 Claude Code 세션 기본 모델
`

async function main(argv: string[]): Promise<number> {
  const command = argv[0]
  if (command === undefined || command === '--help' || command === '-h' || command === 'help') {
    process.stdout.write(USAGE)
    return command === undefined ? 1 : 0
  }
  if (command !== 'review') {
    process.stderr.write(`알 수 없는 커맨드: ${command}\n\n${USAGE}`)
    return 1
  }

  let parsed: ReturnType<typeof parseArgs>
  try {
    parsed = parseArgs({
      args: argv.slice(1),
      allowPositionals: false,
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
  // 색은 명시 요청 또는 TTY 일 때만. 파이프로 넘기면 끈다.
  flags.color = v.color === true || (v.color === undefined && process.stdout.isTTY === true)

  return await reviewCommand(flags, {
    stdout: (s) => process.stdout.write(`${s}\n`),
    stderr: (s) => process.stderr.write(`${s}\n`),
  })
}

main(process.argv.slice(2))
  .then((code) => {
    process.exitCode = code
  })
  .catch((e: unknown) => {
    process.stderr.write(`${formatError(e)}\n`)
    process.exitCode = 1
  })
