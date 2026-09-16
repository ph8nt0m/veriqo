import { chmod, mkdir, writeFile } from 'node:fs/promises'
import { arch, platform } from 'node:os'
import { join } from 'node:path'
import {
  binaryUrl,
  consentText,
  MANIFESTS,
  manifestFor,
  planProvision,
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
    io.stdout('')
    for (const m of manifests) {
      const how = m.ephemeral ? `${m.runner} (설치 없음)` : '바이너리 다운로드'
      io.stdout(`  ${m.id.padEnd(12)} ${m.version.padEnd(10)} ${how.padEnd(22)} ${m.what}`)
    }
    io.stdout('')
    io.stdout('설치하려면 `veriqo tools --install --yes` 를 쓴다.')
    io.stdout('**이미 설치된 툴은 건드리지 않는다** — 프로젝트 버전이 더 정확하다.')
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

  await mkdir(cacheDir, { recursive: true })
  const plat = { os: platform(), arch: arch() }
  let ok = 0
  let failed = 0

  for (const m of downloads) {
    const url = binaryUrl(m, plat)
    if (url === undefined) {
      // **모르는 플랫폼을 추측하지 않는다.**
      io.stderr(`${m.id}: ${plat.os}/${plat.arch} 용 URL 을 만들 수 없다 — 건너뛴다`)
      failed += 1
      continue
    }
    if (url.endsWith('.tar.xz') || url.endsWith('.tar.gz') || url.endsWith('.zip')) {
      // 압축 해제는 별도 도구가 필요하다. **반쯤 받아 두고 성공이라 하지 않는다.**
      io.stderr(`${m.id}: 압축 배포라 자동 설치를 지원하지 않는다 — ${url}`)
      failed += 1
      continue
    }
    try {
      const res = await fetch(url)
      if (!res.ok) {
        io.stderr(`${m.id}: 내려받지 못했다 (HTTP ${res.status})`)
        failed += 1
        continue
      }
      const target = join(cacheDir, m.id)
      await writeFile(target, Buffer.from(await res.arrayBuffer()))
      await chmod(target, 0o755)
      io.stdout(`${m.id} ${m.version} → ${target}`)
      ok += 1
    } catch (e) {
      io.stderr(`${m.id}: ${e instanceof Error ? e.message : String(e)}`)
      failed += 1
    }
  }

  io.stderr(`받음 ${ok}종${failed > 0 ? `, 실패 ${failed}종` : ''}`)
  // **하나라도 실패하면 0 을 돌려주지 않는다.** 스크립트가 성공으로 읽으면
  // 없는 툴을 있다고 가정하게 된다.
  return failed > 0 ? 1 : 0
}
