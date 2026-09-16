import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parseUnifiedDiff } from '../diff/parse.js'
import { git } from '../git/run.js'
import type { LinkResolution } from './linked.js'
import { changedSymbols, MAX_SYMBOLS, renderUsages, scanUsages } from './linked-usage.js'

const diffOf = (body: string) => parseUnifiedDiff(body)

describe('바뀐 공개 심볼 추출', () => {
  it('TS 의 export 선언을 잡는다', () => {
    const d = diffOf(`diff --git a/src/api.ts b/src/api.ts
--- a/src/api.ts
+++ b/src/api.ts
@@ -1,2 +1,3 @@
 const x = 1
+export function createOrder(id: string) {}
+export type OrderDraft = { id: string }
`)
    expect(changedSymbols(d)).toEqual(['OrderDraft', 'createOrder'])
  })

  it('**삭제된 선언도 잡는다** — 없어진 이름이 남의 리포를 깨뜨린다', () => {
    const d = diffOf(`diff --git a/src/api.ts b/src/api.ts
--- a/src/api.ts
+++ b/src/api.ts
@@ -1,2 +1,1 @@
-export function legacyCheckout() {}
 const x = 1
`)
    expect(changedSymbols(d)).toEqual(['legacyCheckout'])
  })

  it('Go 는 대문자 시작만 공개다', () => {
    const d = diffOf(`diff --git a/h.go b/h.go
--- a/h.go
+++ b/h.go
@@ -1,1 +1,3 @@
 package main
+func HandleOrder() {}
+func internalHelper() {}
`)
    expect(changedSymbols(d)).toEqual(['HandleOrder'])
  })

  it('Python 최상위 def·class 를 잡는다', () => {
    const d = diffOf(`diff --git a/a.py b/a.py
--- a/a.py
+++ b/a.py
@@ -1,1 +1,3 @@
 import os
+def process_orders():
+    pass
`)
    expect(changedSymbols(d)).toEqual(['process_orders'])
  })

  it('Rust 의 pub 선언을 잡는다', () => {
    const d = diffOf(`diff --git a/l.rs b/l.rs
--- a/l.rs
+++ b/l.rs
@@ -1,1 +1,2 @@
 mod x;
+pub fn build_invoice() {}
`)
    expect(changedSymbols(d)).toEqual(['build_invoice'])
  })

  it('**짧은 이름은 묻지 않는다** — `id`·`get` 은 어디에나 있다', () => {
    const d = diffOf(`diff --git a/a.ts b/a.ts
--- a/a.ts
+++ b/a.ts
@@ -1,1 +1,3 @@
 const z = 1
+export const id = 1
+export const get = 2
`)
    expect(changedSymbols(d)).toEqual([])
  })

  it('컨텍스트 줄은 세지 않는다 — 안 바뀐 것이다', () => {
    const d = diffOf(`diff --git a/a.ts b/a.ts
--- a/a.ts
+++ b/a.ts
@@ -1,2 +1,3 @@
 export function untouched() {}
+const y = 1
`)
    expect(changedSymbols(d)).toEqual([])
  })

  it('상한을 지킨다', () => {
    const adds = Array.from({ length: 60 }, (_, i) => `+export const symbolName${i} = ${i}`)
    const d = diffOf(
      `diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1,1 +1,61 @@\n const z = 1\n${adds.join('\n')}\n`,
    )
    expect(changedSymbols(d)).toHaveLength(MAX_SYMBOLS)
  })
})

describe('사용처 스캔', () => {
  let dir: string
  const link = (over: Partial<LinkResolution> = {}): LinkResolution => ({
    repository: 'acme/backend',
    source: 'manual',
    path: dir,
    ref: { kind: 'branch', branch: 'main' },
    ...over,
  })

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'veriqo-usage-'))
    await git(['init', '-q', '-b', 'main', '.'], { cwd: dir })
    await writeFile(
      join(dir, 'client.ts'),
      "import { createOrder } from 'shared'\ncreateOrder('x')\nconst createOrderDraft = 1\n",
    )
    await writeFile(join(dir, 'other.ts'), 'const unrelated = 1\n')
    await git(['add', '.'], { cwd: dir })
    await git(['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init'], { cwd: dir })
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('심볼 사용처를 찾는다', async () => {
    const s = await scanUsages(link(), ['createOrder'])
    expect(s?.usages.map((u) => `${u.file}:${u.line}`)).toEqual(['client.ts:1', 'client.ts:2'])
  })

  it('**부분 일치에 걸리지 않는다** — `createOrderDraft` 는 다른 심볼이다', async () => {
    const s = await scanUsages(link(), ['createOrder'])
    expect(s?.usages.every((u) => !u.text.includes('createOrderDraft'))).toBe(true)
  })

  it('없으면 빈 목록이다 — git grep 의 exit 1 은 실패가 아니다', async () => {
    const s = await scanUsages(link(), ['nowhereToBeFound'])
    expect(s?.usages).toEqual([])
    expect(s?.failed).toBeUndefined()
  })

  it('없는 ref 면 **실패라고 말한다** — "사용처 없음"과 다르다', async () => {
    const s = await scanUsages(link({ ref: { kind: 'branch', branch: 'no-such-branch' } }), [
      'createOrder',
    ])
    expect(s?.failed).toContain('사용처 없음')
  })

  it('체크아웃이 없으면 스캔하지 않는다', async () => {
    const noPath: LinkResolution = { repository: 'acme/backend', source: 'manual' }
    expect(await scanUsages(noPath, ['createOrder'])).toBeUndefined()
  })

  it('심볼이 없으면 스캔하지 않는다', async () => {
    expect(await scanUsages(link(), [])).toBeUndefined()
  })

  it('`git grep <ref>` 라 체크아웃하지 않아도 다른 브랜치를 읽는다', async () => {
    await git(['checkout', '-q', '-b', 'feat/x'], { cwd: dir })
    await writeFile(join(dir, 'client.ts'), "import { createOrder } from 'shared'\n")
    await git(['add', '.'], { cwd: dir })
    await git(['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'two'], { cwd: dir })
    await git(['checkout', '-q', 'main'], { cwd: dir })
    // main 을 체크아웃한 상태에서 feat/x 를 읽는다.
    const s = await scanUsages(link({ ref: { kind: 'branch', branch: 'feat/x' } }), ['createOrder'])
    expect(s?.usages).toHaveLength(1)
  })
})

describe('렌더링', () => {
  it('영향이 아니라 후보임을 말한다', () => {
    const out = renderUsages([
      {
        repository: 'acme/backend',
        asked: 1,
        usages: [
          { repository: 'acme/backend', symbol: 'createOrder', file: 'a.ts', line: 3, text: 'x' },
        ],
      },
    ])
    expect(out).toContain('이름이 같은 곳')
    expect(out).toContain('단정하지 마라')
    expect(out).toContain('a.ts:3')
  })

  it('실패를 "없음"으로 보여 주지 않는다', () => {
    const out = renderUsages([
      { repository: 'acme/backend', asked: 2, usages: [], failed: 'git grep 이 실패했다' },
    ])
    expect(out).toContain('실패')
  })

  it('찾은 것도 실패도 없으면 아무것도 쓰지 않는다', () => {
    expect(renderUsages([{ repository: 'acme/backend', asked: 3, usages: [] }])).toBe('')
  })
})
