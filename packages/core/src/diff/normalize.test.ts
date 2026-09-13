import { describe, expect, it } from 'vitest'
import { normalizeDiff, patchId, reviewKey, stableHash } from './normalize.js'
import { type FileDiff, parseUnifiedDiff } from './parse.js'

const diff = (body: string): FileDiff[] => parseUnifiedDiff(body)

const SIMPLE = [
  'diff --git a/a.ts b/a.ts',
  'index 1111111..2222222 100644',
  '--- a/a.ts',
  '+++ b/a.ts',
  '@@ -1,3 +1,3 @@',
  ' const x = 1',
  '-const y = 2',
  '+const y = 3',
  '',
].join('\n')

describe('정규화가 버리는 것', () => {
  it('blob SHA 를 버린다 (rebase·amend 로 바뀐다)', () => {
    const other = SIMPLE.replace('index 1111111..2222222', 'index aaaaaaa..bbbbbbb')
    expect(patchId(diff(other))).toBe(patchId(diff(SIMPLE)))
  })

  it('hunk 헤더의 라인 번호를 버린다 (base 가 움직이면 바뀐다)', () => {
    const shifted = SIMPLE.replace('@@ -1,3 +1,3 @@', '@@ -120,3 +120,3 @@')
    expect(patchId(diff(shifted))).toBe(patchId(diff(SIMPLE)))
  })

  it('hunk 헤더의 함수 컨텍스트 힌트를 버린다 (git 버전에 따라 달라진다)', () => {
    const hinted = SIMPLE.replace('@@ -1,3 +1,3 @@', '@@ -1,3 +1,3 @@ function f() {')
    expect(patchId(diff(hinted))).toBe(patchId(diff(SIMPLE)))
  })

  it('파일 순서를 버린다 (스코프에 따라 순서가 달라진다)', () => {
    const a = [
      'diff --git a/a.ts b/a.ts',
      '--- a/a.ts',
      '+++ b/a.ts',
      '@@ -1 +1 @@',
      '-a',
      '+A',
      '',
    ].join('\n')
    const b = [
      'diff --git a/b.ts b/b.ts',
      '--- a/b.ts',
      '+++ b/b.ts',
      '@@ -1 +1 @@',
      '-b',
      '+B',
      '',
    ].join('\n')
    expect(patchId(diff(a + b))).toBe(patchId(diff(b + a)))
  })
})

describe('정규화가 남기는 것', () => {
  it('파일 경로', () => {
    const moved = SIMPLE.replaceAll('a.ts', 'moved.ts')
    expect(patchId(diff(moved))).not.toBe(patchId(diff(SIMPLE)))
  })

  it('변경 내용', () => {
    const changed = SIMPLE.replace('+const y = 3', '+const y = 4')
    expect(patchId(diff(changed))).not.toBe(patchId(diff(SIMPLE)))
  })

  it('컨텍스트 라인 (주변 맥락이 다르면 다른 변경)', () => {
    const ctx = SIMPLE.replace(' const x = 1', ' const x = 99')
    expect(patchId(diff(ctx))).not.toBe(patchId(diff(SIMPLE)))
  })

  it('ignoreContext 면 컨텍스트를 버린다', () => {
    const ctx = SIMPLE.replace(' const x = 1', ' const x = 99')
    expect(patchId(diff(ctx), { ignoreContext: true })).toBe(
      patchId(diff(SIMPLE), { ignoreContext: true }),
    )
  })

  it('추가·삭제의 순서', () => {
    const swapped = SIMPLE.replace('-const y = 2\n+const y = 3', '+const y = 3\n-const y = 2')
    expect(patchId(diff(swapped))).not.toBe(patchId(diff(SIMPLE)))
  })

  it('hunk 경계 (인접 hunk 내용이 섞이지 않는다)', () => {
    const oneHunk = [
      'diff --git a/a.ts b/a.ts',
      '--- a/a.ts',
      '+++ b/a.ts',
      '@@ -1,2 +1,2 @@',
      '-x',
      '+X',
      '-y',
      '+Y',
      '',
    ].join('\n')
    const twoHunks = [
      'diff --git a/a.ts b/a.ts',
      '--- a/a.ts',
      '+++ b/a.ts',
      '@@ -1,1 +1,1 @@',
      '-x',
      '+X',
      '@@ -9,1 +9,1 @@',
      '-y',
      '+Y',
      '',
    ].join('\n')
    expect(patchId(diff(twoHunks))).not.toBe(patchId(diff(oneHunk)))
  })
})

describe('ignoreWhitespace', () => {
  it('들여쓰기만 다른 변경을 같게 본다', () => {
    const indented = SIMPLE.replace('+const y = 3', '+    const y = 3')
    expect(patchId(diff(indented), { ignoreWhitespace: true })).toBe(
      patchId(diff(SIMPLE), { ignoreWhitespace: true }),
    )
  })

  it('공백만 있는 라인의 추가는 무시한다', () => {
    const blankAdded = [
      'diff --git a/a.ts b/a.ts',
      '--- a/a.ts',
      '+++ b/a.ts',
      '@@ -1,1 +1,2 @@',
      ' const x = 1',
      '+   ',
      '',
    ].join('\n')
    // 실질 변경이 없으므로 정규화 결과가 빈 문자열이다
    expect(normalizeDiff(diff(blankAdded), { ignoreWhitespace: true })).toBe('')
  })

  it('내용이 실제로 다르면 여전히 구분한다', () => {
    const real = SIMPLE.replace('+const y = 3', '+const y = 4')
    expect(patchId(diff(real), { ignoreWhitespace: true })).not.toBe(
      patchId(diff(SIMPLE), { ignoreWhitespace: true }),
    )
  })
})

describe('빈 변경', () => {
  it('변경이 없으면 안정적인 해시를 낸다', () => {
    expect(patchId([])).toBe(patchId([]))
    expect(normalizeDiff([])).toBe('')
  })
})

describe('reviewKey', () => {
  const base = {
    repoId: 'github.com/acme/app',
    patchId: 'abc123',
    configHash: 'cfg1',
    rulesHash: 'rules1',
    engineVersion: '0.1.0',
  }

  it('모든 부분이 키에 들어간다', () => {
    expect(reviewKey(base)).toBe('github.com/acme/app:abc123:cfg1:rules1:0.1.0')
  })

  it('설정이 바뀌면 키가 바뀐다 (룰을 고쳤는데 재리뷰가 안 되는 버그 방지)', () => {
    expect(reviewKey({ ...base, configHash: 'cfg2' })).not.toBe(reviewKey(base))
  })

  it('룰이 바뀌면 키가 바뀐다', () => {
    expect(reviewKey({ ...base, rulesHash: 'rules2' })).not.toBe(reviewKey(base))
  })

  it('엔진 버전이 바뀌면 키가 바뀐다 (프롬프트 변경 시)', () => {
    expect(reviewKey({ ...base, engineVersion: '0.2.0' })).not.toBe(reviewKey(base))
  })
})

describe('stableHash', () => {
  it('키 순서에 무관하다', () => {
    expect(stableHash({ a: 1, b: 2 })).toBe(stableHash({ b: 2, a: 1 }))
  })

  it('중첩 객체에서도 키 순서에 무관하다', () => {
    expect(stableHash({ x: { p: 1, q: 2 } })).toBe(stableHash({ x: { q: 2, p: 1 } }))
  })

  it('배열 순서는 유지한다 (path_instructions 순서가 의미를 가진다)', () => {
    expect(stableHash([1, 2])).not.toBe(stableHash([2, 1]))
  })

  it('undefined 값을 무시한다', () => {
    expect(stableHash({ a: 1, b: undefined })).toBe(stableHash({ a: 1 }))
  })

  it('값이 다르면 다르다', () => {
    expect(stableHash({ a: 1 })).not.toBe(stableHash({ a: 2 }))
  })
})
