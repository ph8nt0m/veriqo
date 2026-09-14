import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { git } from './git/run.js'

/**
 * `pre-push` 훅 설치 (P11).
 *
 * **기본은 비차단이다.** 훅이 푸시를 막으면 사람들이 `--no-verify` 를 습관처럼
 * 쓰게 되고, 그러면 훅이 있으나 없으나 같아진다. 리뷰 결과를 보여주고 푸시는
 * 통과시킨다. 막고 싶으면 `--blocking` 으로 설치한다.
 *
 * **기존 훅을 덮어쓰지 않는다.** 이미 있으면 우리 블록을 그 안에 추가하거나,
 * 우리 블록이 이미 있으면 교체한다. 남의 훅을 지우는 것은 되돌리기 어렵다.
 */

const BEGIN = '# >>> veriqo pre-push >>>'
const END = '# <<< veriqo pre-push <<<'

export type HookOptions = {
  /** 리뷰 결과가 나쁘면 푸시를 막는다. 기본 false */
  blocking?: boolean
  /** `veriqo` 실행 경로. 기본은 PATH 에서 찾는다 */
  command?: string
  /** 차단 모드에서 이 severity 이상이면 막는다 */
  failOn?: 'critical' | 'major' | 'minor'
}

/** 훅 본문의 우리 블록 */
export function hookBlock(opts: HookOptions = {}): string {
  const cmd = opts.command ?? 'veriqo'
  const failOn = opts.failOn ?? 'critical'
  const lines = [
    BEGIN,
    '# Veriqo 가 관리하는 구간이다. 직접 고치면 다음 install-hook 에서 교체된다.',
    `if command -v ${cmd} >/dev/null 2>&1; then`,
    // 커밋된 변경만 본다 — 푸시하는 것이 그것이다.
    `  ${cmd} review --committed${opts.blocking === true ? ` --fail-on ${failOn}` : ''}`,
    '  veriqo_status=$?',
    opts.blocking === true
      ? [
          '  if [ $veriqo_status -ne 0 ]; then',
          '    echo "veriqo: 리뷰가 푸시를 막았다. 우회하려면 git push --no-verify" >&2',
          '    exit $veriqo_status',
          '  fi',
        ].join('\n')
      : [
          '  # 비차단: 결과를 보여주고 푸시는 통과시킨다.',
          '  # 훅이 푸시를 막으면 --no-verify 가 습관이 되고 훅이 무의미해진다.',
          '  if [ $veriqo_status -ne 0 ]; then',
          '    echo "veriqo: 리뷰에서 문제를 찾았다 (푸시는 계속한다)" >&2',
          '  fi',
        ].join('\n'),
    'fi',
    END,
  ]
  return lines.join('\n')
}

export type InstallResult = {
  path: string
  /** 'created' 새 훅 · 'updated' 우리 블록 교체 · 'appended' 기존 훅에 추가 */
  action: 'created' | 'updated' | 'appended'
}

/** `.git/hooks` 경로를 찾는다. 워크트리·서브모듈에서도 맞게 나온다 */
export async function hooksDir(repoRoot: string): Promise<string> {
  // `--git-path hooks` 가 core.hooksPath 설정과 워크트리를 모두 반영한다.
  const out = (await git(['rev-parse', '--git-path', 'hooks'], { cwd: repoRoot })).trim()
  return out.startsWith('/') ? out : join(repoRoot, out)
}

export async function installPrePushHook(
  repoRoot: string,
  opts: HookOptions = {},
): Promise<InstallResult> {
  const dir = await hooksDir(repoRoot)
  const path = join(dir, 'pre-push')
  const block = hookBlock(opts)

  let existing: string | undefined
  try {
    existing = await readFile(path, 'utf8')
  } catch {
    existing = undefined
  }

  await mkdir(dirname(path), { recursive: true })

  if (existing === undefined || existing.trim() === '') {
    await writeFile(path, `#!/bin/sh\n${block}\n`)
    await chmod(path, 0o755)
    return { path, action: 'created' }
  }

  const begin = existing.indexOf(BEGIN)
  const end = existing.indexOf(END)
  if (begin !== -1 && end !== -1 && end > begin) {
    // 우리 블록만 교체한다. 사용자가 쓴 나머지는 건드리지 않는다.
    const next = existing.slice(0, begin) + block + existing.slice(end + END.length)
    await writeFile(path, next)
    await chmod(path, 0o755)
    return { path, action: 'updated' }
  }

  // 남의 훅을 덮어쓰지 않고 뒤에 붙인다.
  const next = `${existing.replace(/\n*$/, '')}\n\n${block}\n`
  await writeFile(path, next)
  await chmod(path, 0o755)
  return { path, action: 'appended' }
}

/** 우리 블록만 제거한다. 훅 파일 자체는 남긴다 */
export async function uninstallPrePushHook(
  repoRoot: string,
): Promise<{ path: string; removed: boolean }> {
  const path = join(await hooksDir(repoRoot), 'pre-push')
  let existing: string
  try {
    existing = await readFile(path, 'utf8')
  } catch {
    return { path, removed: false }
  }
  const begin = existing.indexOf(BEGIN)
  const end = existing.indexOf(END)
  if (begin === -1 || end === -1 || end < begin) return { path, removed: false }
  const next = (existing.slice(0, begin) + existing.slice(end + END.length)).replace(
    /\n{3,}/g,
    '\n\n',
  )
  await writeFile(path, next)
  return { path, removed: true }
}

/** 우리 블록이 설치되어 있나 */
export async function isHookInstalled(repoRoot: string): Promise<boolean> {
  try {
    const body = await readFile(join(await hooksDir(repoRoot), 'pre-push'), 'utf8')
    return body.includes(BEGIN)
  } catch {
    return false
  }
}
