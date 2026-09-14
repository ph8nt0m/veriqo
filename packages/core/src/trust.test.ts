import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { RISKY_REPO_FILES, scanRiskyFiles, trustWarning } from './trust.js'

describe('위험 파일 스캔', () => {
  it('실행 가능 설정을 찾는다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-trust-'))
    await mkdir(join(dir, '.claude'), { recursive: true })
    await writeFile(join(dir, '.claude', 'settings.json'), '{}')
    await writeFile(join(dir, '.mcp.json'), '{}')
    const found = await scanRiskyFiles(dir)
    expect(found).toEqual(['.claude/settings.json', '.mcp.json'])
  })

  it('없으면 빈 배열이다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-trust-'))
    expect(await scanRiskyFiles(dir)).toEqual([])
  })

  it('순서가 결정론적이다 (경고 문구가 실행마다 달라지면 안 된다)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-trust-'))
    await mkdir(join(dir, '.claude'), { recursive: true })
    for (const f of RISKY_REPO_FILES) {
      await writeFile(join(dir, f), '{}')
    }
    expect(await scanRiskyFiles(dir)).toEqual(await scanRiskyFiles(dir))
  })
})

describe('경고', () => {
  it('신뢰하지 않고 위험 파일이 있으면 경고한다', () => {
    const w = trustWarning({ files: ['.mcp.json'], trusted: false }, 'github.com/a/b')
    expect(w).toContain('.mcp.json')
    expect(w).toContain('veriqo trust github.com/a/b')
  })

  it('무엇이 막혀 있는지도 말한다', () => {
    // "위험하다"만 말하면 사용자가 무엇을 해야 하는지 모르고, 실제로는
    // 격리되어 있으므로 불필요하게 겁을 준다.
    const w = trustWarning({ files: ['.mcp.json'], trusted: false }, 'r')
    expect(w).toContain('실행되지 않는다')
    expect(w).toContain('--safe-mode')
  })

  it('신뢰하면 경고하지 않는다', () => {
    expect(trustWarning({ files: ['.mcp.json'], trusted: true }, 'r')).toBeUndefined()
  })

  it('위험 파일이 없으면 경고하지 않는다', () => {
    expect(trustWarning({ files: [], trusted: false }, 'r')).toBeUndefined()
  })
})
