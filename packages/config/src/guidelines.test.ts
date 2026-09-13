import { describe, expect, it } from 'vitest'
import {
  DEFAULT_GUIDELINE_PATTERNS,
  detectGuidelineMisuse,
  detectGuidelines,
  guidelinesFor,
  isCrossRepoRef,
} from './guidelines.js'

const REPO = [
  'CLAUDE.md',
  'AGENTS.md',
  'src/frontend/CLAUDE.md',
  'src/backend/.cursorrules',
  '.github/copilot-instructions.md',
  '.github/instructions/api.instructions.md',
  '.cursor/rules/style.mdc',
  '.clinerules/general',
  '.rules/team',
  'claude.md', // 소문자 — 매칭되지 않아야 한다
  'docs/CODING_STANDARDS.md',
  'src/index.ts',
]

describe('기본 감지 패턴', () => {
  it('11종을 갖는다', () => {
    expect(DEFAULT_GUIDELINE_PATTERNS).toHaveLength(11)
  })

  it('알려진 에이전트 설정 파일을 감지한다', () => {
    const docs = detectGuidelines(REPO)
    const paths = docs.map((d) => d.path).sort()
    expect(paths).toEqual(
      [
        '.clinerules/general',
        '.cursor/rules/style.mdc',
        '.github/copilot-instructions.md',
        '.github/instructions/api.instructions.md',
        '.rules/team',
        'AGENTS.md',
        'CLAUDE.md',
        'src/backend/.cursorrules',
        'src/frontend/CLAUDE.md',
      ].sort(),
    )
  })

  it('대소문자를 구분한다 — claude.md는 감지하지 않는다', () => {
    const docs = detectGuidelines(REPO)
    expect(docs.some((d) => d.path === 'claude.md')).toBe(false)
  })

  it('기본 감지는 커스텀 패턴 없이도 동작한다', () => {
    expect(detectGuidelines(REPO).every((d) => d.source === 'default')).toBe(true)
  })
})

describe('디렉터리 스코핑', () => {
  const docs = detectGuidelines(REPO)

  it('루트 문서는 모든 파일에 적용된다', () => {
    const applied = guidelinesFor('src/backend/api.ts', docs).map((d) => d.path)
    expect(applied).toContain('CLAUDE.md')
    expect(applied).toContain('AGENTS.md')
  })

  it('하위 디렉터리 문서는 그 아래에만 적용된다', () => {
    expect(guidelinesFor('src/frontend/App.tsx', docs).map((d) => d.path)).toContain(
      'src/frontend/CLAUDE.md',
    )
    expect(guidelinesFor('src/backend/api.ts', docs).map((d) => d.path)).not.toContain(
      'src/frontend/CLAUDE.md',
    )
  })

  it('.github 아래 문서는 .github 밖 소스에 적용되지 않는다', () => {
    // 디렉터리 스코핑의 귀결: 문서·툴링 디렉터리의 가이드라인은
    // applyTo 없이는 코드 리뷰에 영향을 주지 않는다 (ADR-0006의 경고)
    const applied = guidelinesFor('src/index.ts', docs).map((d) => d.path)
    expect(applied).not.toContain('.github/copilot-instructions.md')
  })

  it('자기 디렉터리의 형제 파일에도 적용된다', () => {
    expect(guidelinesFor('src/backend/db.ts', docs).map((d) => d.path)).toContain(
      'src/backend/.cursorrules',
    )
  })
})

describe('커스텀 패턴', () => {
  it('기본값에 추가되며 교체하지 않는다', () => {
    const docs = detectGuidelines(REPO, ['**/CODING_STANDARDS.md'])
    expect(docs.some((d) => d.path === 'CLAUDE.md' && d.source === 'default')).toBe(true)
    expect(docs.some((d) => d.path === 'docs/CODING_STANDARDS.md' && d.source === 'user')).toBe(
      true,
    )
  })

  it('applyTo 객체형은 문서를 임의 소스 글로브에 매핑한다', () => {
    const docs = detectGuidelines(REPO, [
      { files: 'docs/CODING_STANDARDS.md', applyTo: 'src/**/*.ts' },
    ])
    const doc = docs.find((d) => d.path === 'docs/CODING_STANDARDS.md')
    expect(doc?.scope).toEqual({ kind: 'applyTo', glob: 'src/**/*.ts' })

    // docs/ 에 있는데도 src/ 의 파일에 적용된다 — 디렉터리 스코핑을 넘어선다
    expect(guidelinesFor('src/index.ts', docs).map((d) => d.path)).toContain(
      'docs/CODING_STANDARDS.md',
    )
    expect(guidelinesFor('scripts/build.ts', docs).map((d) => d.path)).not.toContain(
      'docs/CODING_STANDARDS.md',
    )
  })

  it('크로스 리포 참조는 로컬 감지에서 건너뛴다', () => {
    const docs = detectGuidelines(REPO, [
      'engineering-standards:frontend/react.md',
      'acme/standards:python/**.md',
      { files: 'shared:api.md', applyTo: '**/*.ts' },
    ])
    expect(docs.every((d) => d.source === 'default')).toBe(true)
  })
})

describe('isCrossRepoRef', () => {
  it('repo:path 와 owner/repo:path 를 인식한다', () => {
    expect(isCrossRepoRef('engineering-standards:frontend/react.md')).toBe(true)
    expect(isCrossRepoRef('acme/standards:python/style.md')).toBe(true)
  })

  it('일반 글로브는 아니다', () => {
    for (const p of ['**/CLAUDE.md', 'docs/guide.md', '.github/copilot-instructions.md']) {
      expect(isCrossRepoRef(p), p).toBe(false)
    }
  })

  it('Windows 드라이브 문자와 URL은 제외한다', () => {
    expect(isCrossRepoRef('C:/repo/CLAUDE.md')).toBe(false)
    expect(isCrossRepoRef('https://example.com/x.md')).toBe(false)
  })
})

describe('가이드라인 오용 감지', () => {
  it('path_instructions에 들어간 가이드라인 파일명을 잡는다', () => {
    const misuse = detectGuidelineMisuse([
      { path: 'src/**' },
      { path: '**/CLAUDE.md' },
      { path: 'packages/*/AGENTS.md' },
    ])
    expect(misuse).toEqual(['**/CLAUDE.md', 'packages/*/AGENTS.md'])
  })

  it('정상 설정에서는 아무것도 보고하지 않는다', () => {
    expect(detectGuidelineMisuse([{ path: 'src/**' }, { path: '**/*.test.ts' }])).toEqual([])
  })
})
