import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeAll, describe, expect, it } from 'vitest'
import { parse as parseYaml } from 'yaml'
import { CONFIG_FILENAMES, formatWithProvenance, LAYER_NAMES, loadConfig } from './load.js'
import { validateConfig } from './schema.js'

const FIXTURES = resolve(dirname(fileURLToPath(import.meta.url)), '__fixtures__')

async function tmpRepo(files: Record<string, string> = {}): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'veriqo-cfg-'))
  for (const [name, body] of Object.entries(files)) {
    const path = join(dir, name)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, body)
  }
  return dir
}

// P1 완료 판정: CodeRabbit 공식 샘플 설정이 수정 없이 파싱된다.
describe('공식 샘플 설정 (docs.coderabbit.ai/configuration/example)', () => {
  const samples = ['django', 'expo', 'mintlify'] as const
  const loaded: Record<string, string> = {}

  beforeAll(async () => {
    for (const s of samples) {
      loaded[s] = await readFile(join(FIXTURES, `${s}.coderabbit.yaml`), 'utf8')
    }
  })

  for (const s of samples) {
    it(`${s}: 스키마 검증을 통과한다`, () => {
      const source = loaded[s]
      if (source === undefined) throw new Error(`fixture 누락: ${s}`)
      const r = validateConfig(parseYaml(source), source)
      if (!r.ok) {
        // 실패 시 어디가 문제인지 즉시 보이게
        throw new Error(
          `${s} 검증 실패:\n${r.issues.map((i) => `  ${i.line ?? '?'}: ${i.path} — ${i.message}`).join('\n')}`,
        )
      }
      expect(r.ok).toBe(true)
    })

    it(`${s}: 리포에 두면 로드된다`, async () => {
      const source = loaded[s]
      if (source === undefined) throw new Error(`fixture 누락: ${s}`)
      const repoRoot = await tmpRepo({ '.coderabbit.yaml': source })
      const r = await loadConfig({ repoRoot, userConfigDir: join(repoRoot, '.no-user-config') })
      expect(r.issues).toEqual([])
      expect(r.files.map((f) => f.path.split('/').pop())).toEqual(['.coderabbit.yaml'])
      expect(r.layers).toContain(LAYER_NAMES.repo)
    })
  }
})

describe('설정 파일 탐색', () => {
  it('.veriqo.yaml 이 .coderabbit.yaml 보다 우선한다', async () => {
    const repoRoot = await tmpRepo({
      '.veriqo.yaml': 'reviews:\n  profile: assertive\n',
      '.coderabbit.yaml': 'reviews:\n  profile: quiet\n',
    })
    const r = await loadConfig({ repoRoot, userConfigDir: join(repoRoot, 'none') })
    expect(r.config.reviews?.profile).toBe('assertive')
    expect(r.files).toHaveLength(1)
  })

  it('네 가지 파일명을 순서대로 찾는다', () => {
    expect([...CONFIG_FILENAMES]).toEqual([
      '.veriqo.yaml',
      '.veriqo.yml',
      '.coderabbit.yaml',
      '.coderabbit.yml',
    ])
  })

  it('설정 파일이 없으면 스키마 기본값만으로 동작한다', async () => {
    const repoRoot = await tmpRepo()
    const r = await loadConfig({ repoRoot, userConfigDir: join(repoRoot, 'none') })
    expect(r.issues).toEqual([])
    expect(r.files).toEqual([])
    expect(r.layers).toEqual([LAYER_NAMES.defaults])
    expect(r.config.reviews?.profile).toBe('chill')
    expect(r.config.reviews?.poem).toBe(false)
  })

  it('내용을 넘기면 워킹 트리 대신 그것을 리포 레이어로 쓴다', async () => {
    // 클론 없이 판정할 때다. 워킹 트리의 파일은 다른 커밋의 것일 수 있다.
    const repoRoot = await tmpRepo({ '.coderabbit.yaml': 'reviews:\n  profile: quiet\n' })
    const r = await loadConfig({
      repoRoot,
      userConfigDir: join(repoRoot, 'none'),
      repoFile: { name: '.veriqo.yaml', source: 'reviews:\n  profile: assertive\n' },
    })
    expect(r.config.reviews?.profile).toBe('assertive')
    expect(r.files.map((f) => f.path)).toEqual(['.veriqo.yaml'])
    expect(r.provenance.get('reviews.profile')).toBe(LAYER_NAMES.repo)
  })

  it('null 이면 리포 설정이 없는 것이다 — 워킹 트리를 읽지 않는다', async () => {
    const repoRoot = await tmpRepo({ '.coderabbit.yaml': 'reviews:\n  profile: assertive\n' })
    const r = await loadConfig({ repoRoot, userConfigDir: join(repoRoot, 'none'), repoFile: null })
    expect(r.files).toEqual([])
    expect(r.config.reviews?.profile).toBe('chill')
  })
})

describe('레이어 병합', () => {
  it('리포 설정이 사용자 전역을 이긴다', async () => {
    const repoRoot = await tmpRepo({ '.coderabbit.yaml': 'reviews:\n  profile: assertive\n' })
    const userConfigDir = await tmpRepo({ '.veriqo.yaml': 'reviews:\n  profile: quiet\n' })
    const r = await loadConfig({ repoRoot, userConfigDir })
    expect(r.config.reviews?.profile).toBe('assertive')
    expect(r.provenance.get('reviews.profile')).toBe(LAYER_NAMES.repo)
  })

  it('inheritance 없으면 사용자 전역 레이어가 체인에서 끊긴다', async () => {
    const repoRoot = await tmpRepo({ '.coderabbit.yaml': 'reviews:\n  profile: assertive\n' })
    const userConfigDir = await tmpRepo({ '.veriqo.yaml': 'language: ko-KR\n' })
    const r = await loadConfig({ repoRoot, userConfigDir })
    // 리포에 inheritance:true 가 없으므로 사용자 전역의 language가 전파되지 않는다
    expect(r.layers).toEqual([LAYER_NAMES.repo, LAYER_NAMES.defaults])
    expect(r.config.language).toBe('en-US')
  })

  it('inheritance:true 면 사용자 전역 값이 전파된다', async () => {
    const repoRoot = await tmpRepo({
      '.coderabbit.yaml': 'inheritance: true\nreviews:\n  profile: assertive\n',
    })
    const userConfigDir = await tmpRepo({ '.veriqo.yaml': 'language: ko-KR\n' })
    const r = await loadConfig({ repoRoot, userConfigDir })
    expect(r.layers).toContain(LAYER_NAMES.userGlobal)
    expect(r.config.language).toBe('ko-KR')
    expect(r.config.reviews?.profile).toBe('assertive')
  })

  it('글로벌 오버라이드가 리포 설정을 이긴다', async () => {
    const repoRoot = await tmpRepo({ '.coderabbit.yaml': 'reviews:\n  profile: assertive\n' })
    const r = await loadConfig({
      repoRoot,
      userConfigDir: join(repoRoot, 'none'),
      overrides: { organization: { reviews: { profile: 'quiet' } } },
    })
    expect(r.config.reviews?.profile).toBe('quiet')
    expect(r.provenance.get('reviews.profile')).toBe(LAYER_NAMES.orgOverride)
  })

  it('오버라이드의 inheritance:true 는 리포의 opt-out 을 무시한다', async () => {
    const repoRoot = await tmpRepo({ '.coderabbit.yaml': 'inheritance: false\nlanguage: en-GB\n' })
    const userConfigDir = await tmpRepo({ '.veriqo.yaml': 'tone_instructions: 간결하게\n' })
    const r = await loadConfig({
      repoRoot,
      userConfigDir,
      overrides: { organization: { inheritance: true } },
    })
    expect(r.layers).toContain(LAYER_NAMES.userGlobal)
    expect(r.config.tone_instructions).toBe('간결하게')
    expect(r.config.language).toBe('en-GB')
  })

  it('central 설정은 리포 아래, 사용자 전역 위에 온다', async () => {
    const repoRoot = await tmpRepo({ '.coderabbit.yaml': 'inheritance: true\n' })
    const centralDir = await tmpRepo({ 'central.yaml': 'inheritance: true\nlanguage: ja-JP\n' })
    const userConfigDir = await tmpRepo({ '.veriqo.yaml': 'language: ko-KR\n' })
    const r = await loadConfig({
      repoRoot,
      centralConfigPath: join(centralDir, 'central.yaml'),
      userConfigDir,
    })
    expect(r.config.language).toBe('ja-JP')
    expect(r.provenance.get('language')).toBe(LAYER_NAMES.central)
  })
})

describe('오류 보고', () => {
  it('파일 경로와 라인 번호를 붙인다', async () => {
    const repoRoot = await tmpRepo({ '.coderabbit.yaml': 'reviews:\n  profile: nope\n' })
    const r = await loadConfig({ repoRoot, userConfigDir: join(repoRoot, 'none') })
    expect(r.issues).toHaveLength(1)
    expect(r.issues[0]?.message).toContain('.coderabbit.yaml')
    expect(r.issues[0]?.line).toBe(2)
    expect(r.issues[0]?.expected).toContain('"chill"')
  })

  it('검증 실패해도 로드는 계속된다 (부분 설정으로 진행)', async () => {
    const repoRoot = await tmpRepo({
      '.coderabbit.yaml': 'reviews:\n  profile: nope\n  poem: true\n',
    })
    const r = await loadConfig({ repoRoot, userConfigDir: join(repoRoot, 'none') })
    expect(r.issues.length).toBeGreaterThan(0)
    expect(r.config.reviews?.poem).toBe(true)
  })

  it('병합으로만 생기는 오류는 보고한다 (배열 append로 maxItems 초과)', async () => {
    const act = (n: number, tag: string) =>
      Array.from({ length: n }, (_, i) => `    - name: ${tag}${i}\n      prompt: x`).join('\n')
    // post_merge_actions 는 maxItems 5. 각 레이어는 3개씩이라 개별로는 유효하다.
    const repoRoot = await tmpRepo({
      '.coderabbit.yaml': `inheritance: true\nreviews:\n  post_merge_actions:\n${act(3, 'r')}\n`,
    })
    const userConfigDir = await tmpRepo({
      '.veriqo.yaml': `reviews:\n  post_merge_actions:\n${act(3, 'u')}\n`,
    })
    const r = await loadConfig({ repoRoot, userConfigDir })
    expect(r.config.reviews?.post_merge_actions).toHaveLength(6)
    const merged = r.issues.filter((i) => i.message.startsWith('병합 결과:'))
    expect(merged).toHaveLength(1)
    expect(merged[0]?.expected).toBe('최대 항목 수 5')
  })
})

describe('formatWithProvenance', () => {
  it('값 옆에 출처를 주석으로 붙인다', async () => {
    const repoRoot = await tmpRepo({ '.coderabbit.yaml': 'reviews:\n  profile: assertive\n' })
    const r = await loadConfig({ repoRoot, userConfigDir: join(repoRoot, 'none') })
    const out = formatWithProvenance(r.config, r.provenance)
    expect(out).toContain(`profile: "assertive"  # ${LAYER_NAMES.repo}`)
    expect(out).toContain(`poem: false  # ${LAYER_NAMES.defaults}`)
  })
})
