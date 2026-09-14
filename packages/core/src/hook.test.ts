import { chmod, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { git } from './git/run.js'
import {
  hookBlock,
  hooksDir,
  installPrePushHook,
  isHookInstalled,
  uninstallPrePushHook,
} from './hook.js'

async function repo(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'veriqo-hook-'))
  await git(['init', '-q', '.'], { cwd: dir })
  return dir
}

describe('훅 본문', () => {
  it('기본은 비차단이다', () => {
    // 훅이 푸시를 막으면 --no-verify 가 습관이 되고 훅이 무의미해진다.
    const b = hookBlock()
    expect(b).not.toContain('exit $veriqo_status')
    expect(b).toContain('푸시는 계속한다')
  })

  it('차단 모드는 종료 코드를 전파한다', () => {
    const b = hookBlock({ blocking: true })
    expect(b).toContain('exit $veriqo_status')
    expect(b).toContain('--fail-on critical')
    expect(b).toContain('--no-verify')
  })

  it('fail-on 을 바꿀 수 있다', () => {
    expect(hookBlock({ blocking: true, failOn: 'major' })).toContain('--fail-on major')
  })

  it('veriqo 가 없으면 조용히 지나간다', () => {
    // 훅이 설치된 리포를 다른 머신에서 클론했을 때 푸시가 깨지면 안 된다.
    expect(hookBlock()).toContain('command -v veriqo >/dev/null 2>&1')
  })

  it('커밋된 변경만 본다 (푸시하는 것이 그것이다)', () => {
    expect(hookBlock()).toContain('review --committed')
  })

  it('실행 경로를 바꿀 수 있다', () => {
    expect(hookBlock({ command: '/usr/local/bin/veriqo' })).toContain('/usr/local/bin/veriqo')
  })
})

describe('설치', () => {
  it('훅이 없으면 새로 만들고 실행 권한을 준다', async () => {
    const dir = await repo()
    const r = await installPrePushHook(dir)
    expect(r.action).toBe('created')
    const body = await readFile(r.path, 'utf8')
    expect(body.startsWith('#!/bin/sh')).toBe(true)
    const { access, constants } = await import('node:fs/promises')
    await expect(access(r.path, constants.X_OK)).resolves.toBeUndefined()
  })

  it('설치 여부를 확인할 수 있다', async () => {
    const dir = await repo()
    expect(await isHookInstalled(dir)).toBe(false)
    await installPrePushHook(dir)
    expect(await isHookInstalled(dir)).toBe(true)
  })

  it('남의 훅을 덮어쓰지 않고 뒤에 붙인다', async () => {
    const dir = await repo()
    const path = join(await hooksDir(dir), 'pre-push')
    await writeFile(path, '#!/bin/sh\necho "내 기존 훅"\n')
    await chmod(path, 0o755)

    const r = await installPrePushHook(dir)
    expect(r.action).toBe('appended')
    const body = await readFile(path, 'utf8')
    expect(body).toContain('내 기존 훅')
    expect(body).toContain('veriqo review --committed')
  })

  it('재설치는 우리 블록만 교체한다', async () => {
    const dir = await repo()
    const path = join(await hooksDir(dir), 'pre-push')
    await writeFile(path, '#!/bin/sh\necho "앞"\n')
    await installPrePushHook(dir)
    await writeFile(path, `${await readFile(path, 'utf8')}\necho "뒤"\n`)

    const r = await installPrePushHook(dir, { blocking: true })
    expect(r.action).toBe('updated')
    const body = await readFile(path, 'utf8')
    // 사용자가 쓴 앞뒤가 남아 있다
    expect(body).toContain('echo "앞"')
    expect(body).toContain('echo "뒤"')
    // 우리 블록은 차단 모드로 바뀌었다
    expect(body).toContain('exit $veriqo_status')
    // 블록이 하나만 있다
    expect(body.split('>>> veriqo pre-push >>>')).toHaveLength(2)
  })

  it('여러 번 설치해도 블록이 늘어나지 않는다', async () => {
    const dir = await repo()
    for (let i = 0; i < 4; i += 1) await installPrePushHook(dir)
    const body = await readFile(join(await hooksDir(dir), 'pre-push'), 'utf8')
    expect(body.split('>>> veriqo pre-push >>>')).toHaveLength(2)
  })

  it('빈 훅 파일은 새로 만든 것으로 본다', async () => {
    const dir = await repo()
    await writeFile(join(await hooksDir(dir), 'pre-push'), '   \n')
    expect((await installPrePushHook(dir)).action).toBe('created')
  })
})

describe('제거', () => {
  it('우리 블록만 지우고 훅 파일은 남긴다', async () => {
    const dir = await repo()
    const path = join(await hooksDir(dir), 'pre-push')
    await writeFile(path, '#!/bin/sh\necho "내 훅"\n')
    await installPrePushHook(dir)

    const r = await uninstallPrePushHook(dir)
    expect(r.removed).toBe(true)
    const body = await readFile(path, 'utf8')
    expect(body).toContain('내 훅')
    expect(body).not.toContain('veriqo')
  })

  it('설치되어 있지 않으면 아무것도 하지 않는다', async () => {
    const dir = await repo()
    expect((await uninstallPrePushHook(dir)).removed).toBe(false)
  })

  it('훅 파일이 없어도 안전하다', async () => {
    const dir = await repo()
    await expect(uninstallPrePushHook(dir)).resolves.toMatchObject({ removed: false })
  })
})

describe('훅 디렉터리 해석', () => {
  it('core.hooksPath 설정을 반영한다', async () => {
    const dir = await repo()
    await git(['config', 'core.hooksPath', '.githooks'], { cwd: dir })
    expect(await hooksDir(dir)).toContain('.githooks')
  })
})
