import { readdirSync, readFileSync, statSync } from 'node:fs'
import { chmod, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { collectResult } from './claude.js'
import { lightProvider, runModel } from './model.js'
import { providerFromEnv } from './openrouter.js'

/**
 * 부가 기능(pre-merge 체크·Change Stack·학습·용어집·계획)이 `runClaude` 를
 * 직접 불러, 리뷰를 SWE-2 로 옮긴 뒤에도 PR 마다 Claude 한도를 썼다.
 */
describe('설정된 프로바이더로 부른다', () => {
  it('devin 이면 devin 을 띄우고 스키마를 프롬프트에 싣는다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-fake-devin-'))
    const argsOut = join(dir, 'prompt.txt')
    await writeFile(
      join(dir, 'devin'),
      [
        '#!/bin/sh',
        // 프롬프트는 `--prompt-file` 로 온다. 마지막 인자는 `-p` 다.
        'prev=""; for a; do if [ "$prev" = "--prompt-file" ]; then file="$a"; last=$(cat "$a"); fi; prev="$a"; done',
        `printf '%s' "$last" > '${argsOut}'`,
        `echo '{"status":"passed"}'`,
        '',
      ].join('\n'),
    )
    await chmod(join(dir, 'devin'), 0o755)

    const path = process.env.PATH
    process.env.PATH = `${dir}:${path ?? ''}`
    try {
      const result = await collectResult(
        runModel(
          '제목을 판정하라',
          { cwd: dir, jsonSchema: { required: ['status'] } },
          { kind: 'devin', model: 'swe-2-max' },
        ),
      )
      expect(result?.structuredOutput).toEqual({ status: 'passed' })
    } finally {
      process.env.PATH = path
    }
    const prompt = await readFile(argsOut, 'utf8')
    expect(prompt).toContain('제목을 판정하라')
    expect(prompt).toContain('"status"')
  })

  it('실행 파일을 주면 언제나 claude 다 — 테스트가 환경에 흔들리면 안 된다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-fake-claude-'))
    const exe = join(dir, 'claude')
    const result = JSON.stringify({
      type: 'result',
      subtype: 'success',
      is_error: false,
      num_turns: 1,
      usage: { input_tokens: 1, output_tokens: 1 },
      structured_output: { via: 'claude' },
    })
    await writeFile(exe, ['#!/bin/sh', `echo '${result}'`, ''].join('\n'))
    await chmod(exe, 0o755)

    const out = await collectResult(
      runModel('x', { cwd: dir, executable: exe }, { kind: 'devin', model: 'swe-2-max' }),
    )
    expect(out?.structuredOutput).toEqual({ via: 'claude' })
  })
})

describe('claude 를 직접 부르는 곳', () => {
  /**
   * **새 기능이 같은 누수를 만들지 않게 한다.** 모델 호출은 `runModel` 을
   * 거쳐야 설정된 프로바이더로 간다.
   *
   * 예외는 이유가 있는 것만 둔다:
   * - `provider/claude.ts` · `provider/model.ts` — 정의하는 곳
   * - `review/run.ts` — 리뷰 본체. 요청으로 프로바이더를 받아 스스로 고른다
   * - `touches/src/execute.ts` — 코드를 **고치는** 세션. Devin 은 `edit` 가 막혀 있다
   */
  const ALLOWED = [
    'core/src/provider/claude.ts',
    'core/src/provider/model.ts',
    'core/src/review/run.ts',
    'touches/src/execute.ts',
  ]

  it('허용된 곳 밖에서 runClaude 를 부르지 않는다', () => {
    const packages = join(__dirname, '..', '..', '..')
    const offenders: string[] = []
    const walk = (d: string): void => {
      for (const name of readdirSync(d)) {
        if (name === 'node_modules' || name === 'dist') continue
        const p = join(d, name)
        if (statSync(p).isDirectory()) walk(p)
        else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) {
          const rel = relative(packages, p)
          if (ALLOWED.includes(rel)) continue
          if (/\brunClaude\(/.test(readFileSync(p, 'utf8'))) offenders.push(rel)
        }
      }
    }
    for (const pkg of readdirSync(packages)) {
      const src = join(packages, pkg, 'src')
      try {
        if (statSync(src).isDirectory()) walk(src)
      } catch {
        // src 가 없는 패키지
      }
    }
    expect(offenders).toEqual([])
  })
})

describe('리뷰를 부르는 곳', () => {
  /**
   * 데몬의 `/api/review` 가 `provider` 를 넘기지 않아, CLI 가 위임한 리뷰가
   * 기본값 `claude` 로 돌았다 — 리뷰를 SWE-2 로 옮긴 뒤에도 Claude 한도를 썼다.
   * `runReview` 를 부르는 곳은 **전부** 프로바이더를 정해야 한다.
   */
  it('runReview 호출은 provider 를 넘긴다', () => {
    const packages = join(__dirname, '..', '..', '..')
    const offenders: string[] = []
    const walk = (d: string): void => {
      for (const name of readdirSync(d)) {
        if (name === 'node_modules' || name === 'dist') continue
        const p = join(d, name)
        if (statSync(p).isDirectory()) {
          walk(p)
          continue
        }
        if (!/\.tsx?$/.test(name) || /\.test\.tsx?$/.test(name)) continue
        const text = readFileSync(p, 'utf8')
        // 코어의 `runReview(db, req)` 호출만 본다 — 대시보드의 API 메서드는 이름만 같다.
        for (const m of text.matchAll(/\brunReview\((?=db\b)/g)) {
          // 정의(`function runReview(db: …`)는 호출이 아니다.
          if (/function\s+$/.test(text.slice(Math.max(0, m.index - 12), m.index))) continue
          // 여는 괄호부터 짝이 맞는 닫는 괄호까지가 인자다.
          let depth = 0
          let end = m.index + 'runReview'.length
          for (; end < text.length; end++) {
            if (text[end] === '(') depth++
            else if (text[end] === ')' && --depth === 0) break
          }
          const args = text.slice(m.index, end)
          if (!/\bprovider\b/.test(args)) offenders.push(relative(packages, p))
        }
      }
    }
    for (const pkg of readdirSync(packages)) {
      const src = join(packages, pkg, 'src')
      try {
        if (statSync(src).isDirectory()) walk(src)
      } catch {
        // src 가 없는 패키지
      }
    }
    expect(offenders).toEqual([])
  })
})

/**
 * 쉬운 일(워크스루·pre-merge 체크)은 가벼운 모델로 돈다.
 *
 * 시간은 모델이 생성하는 토큰에 비례하고, SWE-2 Max 의 토큰은 대부분 추론이다.
 */
describe('가벼운 모델', () => {
  const env = { VERIQO_PROVIDER: 'devin', VERIQO_DEVIN_MODEL: 'swe-2-max' }

  it('Max 면 쉬운 일은 한 단계 아래(High)로 돈다', () => {
    const p = providerFromEnv(env)
    expect(p).toEqual({ kind: 'devin', model: 'swe-2-max', lightModel: 'swe-2-high' })
    expect(lightProvider(p)).toMatchObject({ kind: 'devin', model: 'swe-2-high' })
  })

  it('설정으로 바꿀 수 있다', () => {
    const p = providerFromEnv({ ...env, VERIQO_DEVIN_LIGHT_MODEL: 'swe-2-medium' })
    expect(lightProvider(p)).toMatchObject({ model: 'swe-2-medium' })
  })

  it('Max 가 아니면 그대로 둔다 — 더 무겁거나 유료인 모델을 조용히 섞지 않는다', () => {
    for (const model of ['swe-2-medium', 'claude-opus-5-high']) {
      const p = providerFromEnv({ ...env, VERIQO_DEVIN_MODEL: model })
      expect(p, model).toEqual({ kind: 'devin', model })
      expect(lightProvider(p), model).toEqual(p)
    }
  })

  it('다른 프로바이더는 건드리지 않는다', () => {
    expect(lightProvider({ kind: 'claude' })).toEqual({ kind: 'claude' })
  })
})
