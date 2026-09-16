import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { COMMANDS, commandPath, parseFrontmatter, pluginDir, readManifest } from './index.js'

const read = (cmd: (typeof COMMANDS)[number]) => readFileSync(commandPath(cmd), 'utf8')

describe('플러그인 매니페스트', () => {
  it('이름과 버전이 있다', () => {
    const m = readManifest()
    expect(m.name).toBe('veriqo')
    expect(m.version).toMatch(/^\d+\.\d+\.\d+$/)
  })

  it('디렉터리 경로를 만든다', () => {
    expect(pluginDir()).toContain('plugin')
  })
})

describe('슬래시 커맨드', () => {
  it('세 커맨드가 모두 파일로 있다 — 코드가 아니라 파일이 정본이다', () => {
    for (const c of COMMANDS) expect(() => read(c), c).not.toThrow()
  })

  it('전부 description 을 갖는다', () => {
    for (const c of COMMANDS) {
      expect(parseFrontmatter(read(c)).description, c).toBeTruthy()
    }
  })

  it('허용 툴이 veriqo 명령으로 한정된다 — 보안 표면을 고정한다', () => {
    for (const c of COMMANDS) {
      const allowed = parseFrontmatter(read(c))['allowed-tools'] ?? ''
      expect(allowed, c).toContain('veriqo')
      // 툴을 통째로 여는 표현이 있으면 안 된다.
      expect(allowed, c).not.toContain('Bash(*)')
      expect(allowed, c).not.toMatch(/\bWrite\b|\bEdit\b/)
    }
  })

  it('review 는 조용한 결과를 좋은 소식으로 읽지 말라고 적는다', () => {
    const s = read('review')
    expect(s).toContain('결함이 없는 것이 아니다')
    expect(s).toContain('rate_limited')
  })

  it('fix 는 관문을 우회하지 말라고 적는다', () => {
    const s = read('fix')
    expect(s).toContain('우회하려 하지 마라')
    expect(s).toContain('쓰기 세션')
  })

  it('fix 는 사용자 작업을 대신 stash 하지 말라고 적는다', () => {
    expect(read('fix')).toContain('git stash')
  })

  it('learn 은 질문과 규약을 구분하라고 적는다', () => {
    expect(read('learn')).toContain('질문')
  })

  it('review 는 설치를 시도하지 말라고 적는다', () => {
    expect(read('review')).toContain('설치를 시도하지 말고')
  })
})

describe('frontmatter 파싱', () => {
  it('키·값을 읽는다', () => {
    expect(parseFrontmatter('---\ndescription: 리뷰한다\n---\n본문')).toEqual({
      description: '리뷰한다',
    })
  })

  it('따옴표를 벗긴다', () => {
    expect(parseFrontmatter('---\nargument-hint: "[--base <ref>]"\n---')['argument-hint']).toBe(
      '[--base <ref>]',
    )
  })

  it('값에 콜론이 있어도 자르지 않는다', () => {
    expect(parseFrontmatter('---\nallowed-tools: Bash(veriqo:*)\n---')['allowed-tools']).toBe(
      'Bash(veriqo:*)',
    )
  })

  it('frontmatter 가 없으면 빈 객체다', () => {
    expect(parseFrontmatter('그냥 본문')).toEqual({})
  })
})
