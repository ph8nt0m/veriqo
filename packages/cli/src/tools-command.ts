import { arch, platform } from 'node:os'
import { join } from 'node:path'
import {
  consentText,
  installBinary,
  MANIFESTS,
  manifestFor,
  planProvision,
  platformKey,
  type ToolManifest,
} from '@veriqo/tools'
import type { CommandIo } from './review-command.js'

/**
 * `veriqo tools` — 목록 · 설치 (ADR-0005 2계층).
 *
 * **리뷰가 이것을 부르지 않는다.** 사용자가 직접 쳐야 한다 — 코드 리뷰를
 * 돌렸을 뿐인데 머신에 파일이 생기면 그것은 놀라움이고, 놀라움은 신뢰를 깎는다.
 *
 * `--install` 도 그 자체로는 설치하지 않는다. 무엇이 어디에 생기는지 보여
 * 주고 `--yes` 를 요구한다.
 */

export type ToolsFlags = {
  /** 설치할 툴 id. 비면 전부 */
  ids?: string[]
  install?: boolean
  /** 확인. **없으면 보여주기만 한다** */
  yes?: boolean
  json?: boolean
}

/** 바이너리를 두는 곳 (ADR-0005) */
export function toolsCacheDir(): string {
  const base = process.env.XDG_DATA_HOME ?? join(process.env.HOME ?? '.', '.local', 'share')
  return join(base, 'veriqo', 'tools')
}

export async function toolsCommand(flags: ToolsFlags, io: CommandIo): Promise<number> {
  const cacheDir = toolsCacheDir()
  const wanted =
    flags.ids === undefined || flags.ids.length === 0 ? MANIFESTS.map((m) => m.id) : flags.ids

  const unknown = wanted.filter((id) => manifestFor(id) === undefined)
  if (unknown.length > 0) {
    // **모르는 이름을 조용히 넘기지 않는다.** 오타면 아무것도 안 받고 끝난다.
    io.stderr(`프로비저닝 매니페스트가 없는 툴: ${unknown.join(', ')}`)
    io.stderr(`가능한 것: ${MANIFESTS.map((m) => m.id).join(', ')}`)
    return 2
  }

  const manifests = wanted
    .map((id) => manifestFor(id))
    .filter((m): m is ToolManifest => m !== undefined)

  if (flags.json === true) {
    io.stdout(
      JSON.stringify(
        { cacheDir, plan: planProvision({ installed: [], wanted }), manifests },
        null,
        2,
      ),
    )
    return 0
  }

  if (flags.install !== true) {
    io.stdout(`프로비저닝 가능한 툴 ${manifests.length}종. 캐시: ${cacheDir}`)
    // 러너별로 묶는다. 목록이 길어서 한 줄씩 늘어놓으면 무엇이 설치를
    // 요구하는지 한눈에 안 보인다.
    for (const runner of ['npx', 'uvx', 'go', 'binary'] as const) {
      const group = manifests.filter((m) => m.runner === runner)
      if (group.length === 0) continue
      io.stdout('')
      io.stdout(
        runner === 'binary'
          ? `[binary] ${group.length}종 — 내려받아야 쓴다`
          : `[${runner}] ${group.length}종 — 설치 없이 실행만 한다`,
      )
      for (const m of group) {
        io.stdout(`  ${m.id.padEnd(20)} ${m.version.padEnd(10)} ${m.what}`)
      }
    }
    io.stdout('')
    io.stdout('설치하려면 `veriqo tools --install --yes` 를 쓴다.')
    io.stdout('**이미 설치된 툴은 건드리지 않는다** — 프로젝트 버전이 더 정확하다.')
    io.stdout('RuboCop·PHPStan·detekt 처럼 그 언어 패키지 매니저가 관리하는 툴은')
    io.stdout('여기 없다 — 프로젝트가 쓰는 버전과 어긋나는 쪽이 더 나쁘다.')
    return 0
  }

  // `--install` 만으로는 아무것도 하지 않는다. 동의를 따로 받는다.
  if (flags.yes !== true) {
    io.stdout(consentText(manifests, cacheDir))
    io.stdout('')
    io.stdout('진행하려면 `--yes` 를 붙여라.')
    return 0
  }

  const downloads = manifests.filter((m) => !m.ephemeral)
  const ephemeral = manifests.filter((m) => m.ephemeral)

  if (ephemeral.length > 0) {
    // **실행 시점 러너는 미리 받지 않는다.** `npx`·`uvx`·`go run` 이 알아서
    // 받으므로, 우리가 미리 받으면 같은 것을 두 벌 두게 된다.
    io.stderr(
      `${ephemeral.length}종은 실행 시점에 ${[...new Set(ephemeral.map((m) => m.runner))].join('·')} 가 받는다 — 미리 받지 않는다`,
    )
  }
  if (downloads.length === 0) {
    io.stdout('내려받을 바이너리가 없다.')
    return 0
  }

  const plat = { os: platform(), arch: arch() }
  if (platformKey(plat.os, plat.arch) === undefined) {
    // **추측해서 받으러 가지 않는다.** 404 를 우리 버그로 오해하게 된다.
    io.stderr(`${plat.os}/${plat.arch} 는 지원 플랫폼이 아니다 — 바이너리를 받지 않는다`)
    return 1
  }

  let ok = 0
  const failures: string[] = []

  for (const m of downloads) {
    const r = await installBinary(m, plat, cacheDir)
    if (r.ok) {
      io.stdout(`${m.id} ${m.version} → ${r.path}`)
      ok += 1
      continue
    }
    io.stderr(`${m.id}: ${r.reason}`)
    failures.push(m.id)
  }

  io.stderr(
    `받음 ${ok}종${failures.length > 0 ? `, 실패 ${failures.length}종 (${failures.join(', ')})` : ''}`,
  )
  // **하나라도 실패하면 0 을 돌려주지 않는다.** 스크립트가 성공으로 읽으면
  // 없는 툴을 있다고 가정하게 된다.
  return failures.length > 0 ? 1 : 0
}
