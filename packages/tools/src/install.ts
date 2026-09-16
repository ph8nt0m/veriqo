import { execFile } from 'node:child_process'
import type { Dirent } from 'node:fs'
import { chmod, copyFile, mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { type ResolvedAsset, resolveAsset, type ToolManifest } from './provision.js'

const run = promisify(execFile)

/**
 * 바이너리 내려받기 · 압축 풀기 (ADR-0005).
 *
 * **여기가 하는 일은 사용자가 `--yes` 를 쳤을 때만 일어난다.** 이 모듈을
 * 리뷰 경로에서 부르지 않는다.
 *
 * ## 신뢰 경계
 *
 * 받는 곳은 매니페스트에 **고정된 태그**의 GitHub 릴리스 URL 이다. HTTPS 와
 * 그 태그가 신뢰의 전부다 — 우리는 서명을 검증하지 않고, **검증한다고 말하지도
 * 않는다.** 릴리스 자체가 오염되면 우리는 그것을 알아채지 못한다.
 *
 * 우리가 실제로 막는 것은 좁다: **압축 안의 경로 탈출**. tar·zip 멤버가
 * 절대경로거나 `..` 를 포함하면 풀기 전에 거부한다. 이건 tar 구현마다 동작이
 * 달라서 (GNU tar 는 건너뛰고 경고, bsdtar 는 조용히 잘라낸다) 우리가 직접 본다.
 */

export type InstallOutcome =
  | { ok: true; id: string; path: string }
  | { ok: false; id: string; reason: string }

export type Platform = { os: string; arch: string }

/**
 * 압축 멤버 이름이 안전한가.
 *
 * **의심스러우면 거부한다.** 압축을 풀어 놓고 나중에 고르는 것보다, 풀기 전에
 * 막는 쪽이 낫다 — 푸는 순간 이미 파일이 생기기 때문이다.
 */
export function unsafeMembers(names: readonly string[]): string[] {
  return names.filter((n) => {
    const t = n.trim()
    if (t === '') return false
    if (t.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(t)) return true
    return t.split(/[\\/]/).includes('..')
  })
}

async function listMembers(archive: string, kind: string): Promise<string[]> {
  if (kind === 'zip') {
    const { stdout } = await run('unzip', ['-Z1', archive], { maxBuffer: 16 * 1024 * 1024 })
    return stdout.split('\n')
  }
  const { stdout } = await run('tar', ['-tf', archive], { maxBuffer: 16 * 1024 * 1024 })
  return stdout.split('\n')
}

async function extract(archive: string, kind: string, into: string): Promise<void> {
  if (kind === 'zip') {
    // `-q` 조용히, `-o` 덮어쓰기 (방금 만든 빈 디렉터리라 덮을 것이 없다)
    await run('unzip', ['-q', '-o', archive, '-d', into], { maxBuffer: 16 * 1024 * 1024 })
    return
  }
  // 압축 형식은 tar 가 알아서 감지한다 (`-x` 만으로 gz·xz 둘 다 된다).
  await run('tar', ['-xf', archive, '-C', into], { maxBuffer: 16 * 1024 * 1024 })
}

/**
 * 푼 디렉터리에서 실행파일을 찾는다.
 *
 * **압축 안의 경로를 매니페스트에 적지 않는다.** 릴리스마다 루트에 바로 두거나
 * (`trivy`), 버전 디렉터리 안에 두거나 (`shellcheck-v0.11.0/shellcheck`),
 * 타깃 트리플 디렉터리를 쓴다. 그것까지 적으면 버전을 올릴 때 확인할 것이
 * 하나 더 늘고, 틀리면 또 조용히 실패한다. 이름으로 찾는 편이 견고하다.
 *
 * **얕은 것을 먼저 고른다.** 배포물 안에 완성된 실행파일과 중간 산출물이
 * 같이 있을 때, 루트에 가까운 쪽이 쓰라고 둔 것이다.
 */
export async function findExecutable(root: string, name: string): Promise<string | undefined> {
  let level = [root]
  // 깊이 6이면 어떤 릴리스 배포물이든 닿는다. 무한 순회를 막는 상한이다.
  for (let depth = 0; depth < 6 && level.length > 0; depth += 1) {
    const next: string[] = []
    // 같은 깊이 안에서는 이름순으로 본다 — 결정론을 지킨다.
    for (const dir of [...level].sort()) {
      let entries: Dirent[]
      try {
        entries = await readdir(dir, { withFileTypes: true })
      } catch {
        continue
      }
      for (const e of [...entries].sort((a, b) => (a.name < b.name ? -1 : 1))) {
        const full = join(dir, e.name)
        if (e.isDirectory()) {
          next.push(full)
          continue
        }
        if (!e.isFile()) continue
        if (e.name !== name) continue
        return full
      }
    }
    level = next
  }
  return undefined
}

/**
 * 툴 하나를 캐시 디렉터리에 설치한다.
 *
 * **실패를 성공으로 만들지 않는다.** 반쯤 받은 파일을 두고 0 을 돌려주면
 * 다음 리뷰가 그 툴이 있다고 믿고 실행했다가 깨진다.
 */
export async function installBinary(
  m: ToolManifest,
  plat: Platform,
  cacheDir: string,
): Promise<InstallOutcome> {
  const asset: ResolvedAsset | undefined = resolveAsset(m, plat)
  if (asset === undefined) {
    return { ok: false, id: m.id, reason: `${plat.os}/${plat.arch} 용 자산이 매니페스트에 없다` }
  }

  const work = await mkdtemp(join(tmpdir(), `veriqo-tool-${m.id}-`))
  try {
    const res = await fetch(asset.url)
    if (!res.ok) {
      return { ok: false, id: m.id, reason: `내려받지 못했다 (HTTP ${res.status}) — ${asset.url}` }
    }
    const body = Buffer.from(await res.arrayBuffer())
    await mkdir(cacheDir, { recursive: true })
    const target = join(cacheDir, m.id)

    if (asset.archive === undefined) {
      // 단일 실행파일. 받은 것이 곧 그것이다.
      await writeFile(target, body)
      await chmod(target, 0o755)
      return { ok: true, id: m.id, path: target }
    }

    const archivePath = join(work, `asset.${asset.archive}`)
    await writeFile(archivePath, body)

    const members = await listMembers(archivePath, asset.archive)
    const bad = unsafeMembers(members)
    if (bad.length > 0) {
      // **풀지 않는다.** 하나라도 탈출을 시도하면 배포물 전체를 믿지 않는다.
      return {
        ok: false,
        id: m.id,
        reason: `압축 안에 경로를 벗어나는 항목이 있다 — 풀지 않았다 (${bad.slice(0, 3).join(', ')})`,
      }
    }

    await extract(archivePath, asset.archive, work)
    const found = await findExecutable(work, asset.binaryName)
    if (found === undefined) {
      return {
        ok: false,
        id: m.id,
        reason: `압축 안에서 \`${asset.binaryName}\` 을 찾지 못했다 — 자산이 바뀌었을 수 있다`,
      }
    }
    const info = await stat(found)
    if (!info.isFile() || info.size === 0) {
      return { ok: false, id: m.id, reason: `\`${asset.binaryName}\` 이 빈 파일이다` }
    }

    // **rename 이 아니라 copy 다.** 임시 디렉터리가 다른 파일시스템이면
    // rename 은 EXDEV 로 실패한다 (리눅스에서 /tmp 가 tmpfs 인 흔한 경우).
    await copyFile(found, target)
    await chmod(target, 0o755)
    return { ok: true, id: m.id, path: target }
  } catch (e) {
    return { ok: false, id: m.id, reason: e instanceof Error ? e.message : String(e) }
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}
