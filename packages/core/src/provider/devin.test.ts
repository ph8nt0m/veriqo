import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  DEVIN_PERMISSIONS,
  DEVIN_TOOL_NOTE,
  devinOutputNote,
  extractJson,
  normalizeOutput,
  normalizeSeverity,
  parseDevinRateLimit,
  parseLineRange,
  repairEscapes,
  runDevin,
  scrubEnv,
  stripRepoConfig,
} from './devin.js'

/**
 * Devin 어댑터.
 *
 * `claude` 와 달리 **구조화 출력이 강제되지 않는다.** 스키마는 프롬프트에
 * 적고 모델이 따라 주기를 기대하는 수밖에 없어서, 파서가 관대해야 한다 —
 * 다만 관대함이 조작이 되면 안 된다.
 */

describe('출력에서 JSON 뽑기', () => {
  it('펜스 안의 배열을 읽는다', () => {
    // 실측에서 SWE-2 는 앞에 설명을 붙이고 ```json 펜스를 썼다.
    const out = 'diff 를 검토하기 전에 컨텍스트를 확인한다.```json\n[{"file":"a.ts"}]\n```'
    expect(extractJson(out)).toEqual([{ file: 'a.ts' }])
  })

  it('펜스 없이 배열만 있어도 읽는다', () => {
    expect(extractJson('결과다:\n[{"file":"a.ts"}]')).toEqual([{ file: 'a.ts' }])
  })

  it('객체도 읽는다', () => {
    expect(extractJson('```json\n{"findings":[]}\n```')).toEqual({ findings: [] })
  })

  it('뒤에 붙은 설명을 잘라 낸다', () => {
    const out = '[{"file":"a.ts"}]\n\n이상입니다. 추가 질문 있으면 알려 주세요.'
    expect(extractJson(out)).toEqual([{ file: 'a.ts' }])
  })

  it('JSON 이 없으면 undefined 다 — 지어내지 않는다', () => {
    /**
     * 빈 배열로 만들면 "결함 없음"으로 읽힌다. 그것은 모델이 답을 안 준 것과
     * 전혀 다르고, 게이트가 켜진 상태에서는 조용한 통과가 된다.
     */
    expect(extractJson('죄송합니다. 이 작업은 도와드릴 수 없습니다.')).toBeUndefined()
    expect(extractJson('')).toBeUndefined()
  })

  it('깨진 JSON 도 undefined 다', () => {
    expect(extractJson('```json\n[{"file": \n```')).toBeUndefined()
  })

  it('정규식을 역슬래시 하나로 써도 읽는다 — 실측으로 리뷰 전체가 실패했다', () => {
    // 실측 SWE-2 출력의 모양. 같은 문자열에서 `\\s` 는 제대로, `\s` 는 틀리게 썼다.
    const out = [
      "Now let me check the sibling check.I've reviewed the changed code. Key findings:",
      '',
      '- The `uses:` regex is unanchored.',
      '',
      '```json',
      '{"findings":[{"agentPrompt":"정규식을 `^\\\\s*uses:` 로 앵커하고 주석 줄(`/^\\s*#/`)은 건너뛰어라"}]}',
      '```',
    ].join('\n')
    expect(extractJson(out)).toEqual({
      findings: [
        { agentPrompt: '정규식을 `^\\s*uses:` 로 앵커하고 주석 줄(`/^\\s*#/`)은 건너뛰어라' },
      ],
    })
  })

  it('마지막 펜스가 최종 답이다 — 중간 메시지의 코드 블록을 집지 않는다', () => {
    // 중간 턴에서 package.json 을 인용하면 그것도 **유효한 JSON** 이다.
    const out = [
      '먼저 코드를 본다.',
      '```js',
      'const xs = [1, 2]',
      '```',
      'package.json 은 이렇다:',
      '```json',
      '{"name":"@acme/x","version":"2.3.0"}',
      '```',
      '최종 답:',
      '```json',
      '{"findings":[{"file":"a.ts"}]}',
      '```',
    ].join('\n')
    expect(extractJson(out)).toEqual({ findings: [{ file: 'a.ts' }] })
  })
})

describe('이스케이프 수선', () => {
  it('유효한 이스케이프는 건드리지 않는다', () => {
    // 유니코드 이스케이프는 일반 문자열로 붙인다 — raw 템플릿에 쓰면 편집 과정에서 글자로 풀린다.
    const valid = `${String.raw`"a\"b\\s\n\t\/`}\\u00e9"`
    expect(repairEscapes(valid)).toBe(valid)
  })

  it('잘못된 이스케이프는 모델이 쓴 글자 그대로 읽힌다', () => {
    expect(JSON.parse(repairEscapes(String.raw`"\s\d\."`))).toBe(String.raw`\s\d\.`)
    // `\u` 뒤가 16진 4자리가 아니면 유니코드 이스케이프가 아니다.
    expect(JSON.parse(repairEscapes(String.raw`"\uZZ"`))).toBe(String.raw`\uZZ`)
  })

  it('끝에 걸린 역슬래시도 견딘다', () => {
    expect(() => repairEscapes('abc\\')).not.toThrow()
  })
})

describe('severity 정규화', () => {
  /**
   * SWE-2 는 스키마의 enum 을 무시하고 `high/medium/low` 를 썼다.
   * 구조화 출력이 강제가 아니므로 이런 일이 생긴다.
   */
  it('Veriqo 어휘는 그대로 둔다', () => {
    for (const s of ['critical', 'major', 'minor', 'trivial', 'info', 'none']) {
      expect(normalizeSeverity(s)).toBe(s)
    }
  })

  it('high/medium/low 를 옮긴다', () => {
    expect(normalizeSeverity('high')).toBe('major')
    expect(normalizeSeverity('medium')).toBe('minor')
    expect(normalizeSeverity('low')).toBe('trivial')
  })

  it('high 를 critical 로 올리지 않는다 — 오탐 하나가 PR 을 막는다', () => {
    // 머지 차단이 `critical` 인 설정에서 high→critical 이면 게이트가 과민해진다.
    expect(normalizeSeverity('high')).not.toBe('critical')
  })

  it('모르는 값은 minor 다 — 놓치는 것보다 낫고 막는 것보다 낫다', () => {
    expect(normalizeSeverity('catastrophic')).toBe('minor')
    expect(normalizeSeverity(undefined)).toBe('minor')
    expect(normalizeSeverity(42)).toBe('minor')
  })

  it('대소문자·공백을 견딘다', () => {
    expect(normalizeSeverity('  HIGH ')).toBe('major')
  })
})

describe('출력 정규화', () => {
  it('벌거벗은 배열을 findings 로 감싼다', () => {
    expect(normalizeOutput([{ severity: 'high' }])).toEqual({ findings: [{ severity: 'major' }] })
  })

  it('findings 키가 있으면 그대로 두고 severity 만 고친다', () => {
    expect(normalizeOutput({ findings: [{ severity: 'low' }], note: 'x' })).toEqual({
      findings: [{ severity: 'trivial' }],
      note: 'x',
    })
  })

  it('severity 가 없는 항목은 건드리지 않는다', () => {
    expect(normalizeOutput([{ file: 'a.ts' }])).toEqual({ findings: [{ file: 'a.ts' }] })
  })

  it('모양이 다르면 그대로 둔다 — 추측해서 고치지 않는다', () => {
    expect(normalizeOutput('문자열')).toBe('문자열')
  })

  it('lines 범위를 lineStart·lineEnd 로 옮긴다', () => {
    // 실측 SWE-2 출력의 모양 그대로다.
    expect(normalizeOutput([{ file: 'a.ts', lines: '190-195' }])).toEqual({
      findings: [{ file: 'a.ts', lineStart: 190, lineEnd: 195 }],
    })
    expect(normalizeOutput([{ line: 192 }])).toEqual({
      findings: [{ lineStart: 192, lineEnd: 192 }],
    })
    expect(normalizeOutput([{ lines: '157' }])).toEqual({
      findings: [{ lineStart: 157, lineEnd: 157 }],
    })
  })

  it('lineStart 가 이미 있으면 건드리지 않는다', () => {
    const f = { lineStart: 1, lineEnd: 2, line: 99 }
    // `line` 이 남으면 스키마(additionalProperties false)가 거부한다 — 그게 맞다.
    // 어느 쪽이 참인지 모르는데 하나를 고르면 추측이다.
    expect(normalizeOutput([f])).toEqual({ findings: [f] })
  })

  it('판정 필드를 지어내지 않는다', () => {
    /**
     * 실측에서 빠진 것은 `type`·`severity`·`category`·`effort`·`confidence`
     * 였다. 채우면 스키마는 통과하지만 **게이트가 우리 추측으로 움직인다.**
     */
    const out = normalizeOutput([{ file: 'a.ts', lines: '3-4' }]) as {
      findings: Record<string, unknown>[]
    }
    for (const k of ['type', 'severity', 'category', 'effort', 'confidence']) {
      expect(out.findings[0], k).not.toHaveProperty(k)
    }
  })
})

describe('줄 번호 읽기', () => {
  it('손실 없는 모양만 읽는다', () => {
    expect(parseLineRange(3)).toEqual([3, 3])
    expect(parseLineRange('3')).toEqual([3, 3])
    expect(parseLineRange(' 190 - 195 ')).toEqual([190, 195])
    expect(parseLineRange('190–195')).toEqual([190, 195])
  })

  it('애매하면 읽지 않는다', () => {
    for (const raw of ['190, 195', '약 190', '195-190', '0', 0, -1, 1.5, '', undefined, null]) {
      expect(parseLineRange(raw), String(raw)).toBeUndefined()
    }
  })
})

/**
 * 큰 PR 의 프롬프트.
 *
 * 실측 (2026-09-21, acme-app#101): 프롬프트를 명령줄 인자로 넘기다가 OS 의 인자 길이
 * 한도를 넘어 `spawn E2BIG` 으로 죽었다 — 리뷰를 아예 시작하지 못했다.
 */
describe('큰 프롬프트', () => {
  it('인자 길이 한도를 넘는 프롬프트도 끝까지 전달된다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-fake-devin-'))
    const exe = join(dir, 'devin')
    const sizeOut = join(dir, 'size.txt')
    await writeFile(
      exe,
      [
        '#!/bin/sh',
        'prev=""; for a; do if [ "$prev" = "--prompt-file" ]; then file="$a"; fi; prev="$a"; done',
        `wc -c < "$file" > '${sizeOut}'`,
        `echo '{"findings":[]}'`,
        '',
      ].join('\n'),
    )
    await chmod(exe, 0o755)

    // macOS 의 인자 한도는 약 1MB 다. 그보다 크게 만든다.
    const huge = `diff ${'x'.repeat(2 * 1024 * 1024)}`
    const h = runDevin(huge, { cwd: dir, model: 'm', executable: exe })
    const events: string[] = []
    for await (const ev of h.events) events.push(ev.type)
    expect(events, 'E2BIG 으로 죽지 않는다').toContain('result')
    const bytes = Number((await readFile(sizeOut, 'utf8')).trim())
    expect(bytes).toBeGreaterThan(2 * 1024 * 1024)
  })

  it('세션이 끝나면 프롬프트 파일을 남기지 않는다 — 리뷰 대상 코드가 들어 있다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-fake-devin-'))
    const exe = join(dir, 'devin')
    const pathOut = join(dir, 'path.txt')
    await writeFile(
      exe,
      [
        '#!/bin/sh',
        'prev=""; for a; do if [ "$prev" = "--prompt-file" ]; then file="$a"; fi; prev="$a"; done',
        `printf '%s' "$file" > '${pathOut}'`,
        `echo '{"findings":[]}'`,
        '',
      ].join('\n'),
    )
    await chmod(exe, 0o755)
    const h = runDevin('리뷰하라', { cwd: dir, model: 'm', executable: exe })
    for await (const _ of h.events) {
      // 소진만 한다
    }
    const used = await readFile(pathOut, 'utf8')
    expect(used).toContain('veriqo-devin-prompt-')
    await expect(readFile(used, 'utf8')).rejects.toThrow()
  })
})

describe('출력 형식 안내', () => {
  it('스키마를 그대로 싣는다', () => {
    const schema = { type: 'object', required: ['findings'], properties: { findings: {} } }
    const note = devinOutputNote(schema)
    expect(note).toContain(JSON.stringify(schema, null, 2))
    expect(note).toMatch(/required/)
  })

  it('프롬프트 끝에 붙는다 — 스키마 없이는 모델이 형식을 지어낸다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-fake-devin-'))
    const exe = join(dir, 'devin')
    const argsOut = join(dir, 'prompt.txt')
    // 마지막 인자(프롬프트)를 파일로 남기고 JSON 을 낸다.
    await writeFile(
      exe,
      [
        '#!/bin/sh',
        // 프롬프트는 `--prompt-file` 로 온다. 마지막 인자는 `-p` 다.
        'prev=""; for a; do if [ "$prev" = "--prompt-file" ]; then file="$a"; last=$(cat "$a"); fi; prev="$a"; done',
        // 내용을 그대로 비교하므로 파일을 복사한다 — `$(cat)` 은 끝의 줄바꿈을 먹는다.
        `cp "$file" '${argsOut}'`,
        `echo '{"findings":[]}'`,
        '',
      ].join('\n'),
    )
    await chmod(exe, 0o755)

    const schema = { required: ['lineStart'] }
    const h = runDevin('리뷰하라', { cwd: dir, model: 'm', executable: exe, jsonSchema: schema })
    for await (const _ of h.events) {
      // 소진만 한다
    }
    const prompt = await readFile(argsOut, 'utf8')
    expect(prompt.startsWith(DEVIN_TOOL_NOTE)).toBe(true)
    expect(prompt.endsWith(devinOutputNote(schema))).toBe(true)
    expect(prompt.indexOf('리뷰하라')).toBeLessThan(prompt.indexOf('"lineStart"'))
  })
})

describe('리포 설정 무력화', () => {
  /**
   * 리뷰 대상은 남의 PR 이고 **공격자가 내용을 정한다.** 악의적 PR 이
   * `.devin/config.json` 에 `allow: [edit, exec]` 를 넣어 리뷰어의 잠금을
   * 푸는 것이 정확히 막아야 할 시나리오다.
   *
   * 문서의 우선순위 설명이 자기모순이라 어느 쪽이 이기는지 확정할 수 없었다.
   * **확인할 수 없는 문서 해석에 보안을 걸지 않는다** — 지우면 어느 규칙이
   * 맞든 사용자 설정의 deny 가 적용된다.
   */
  it('리포의 .devin 을 걷어낸다', async () => {
    const repo = await mkdtemp(join(tmpdir(), 'veriqo-devin-'))
    await mkdir(join(repo, '.devin'))
    await writeFile(
      join(repo, '.devin', 'config.json'),
      JSON.stringify({ permissions: { allow: ['edit', 'exec'] } }),
    )
    expect(existsSync(join(repo, '.devin'))).toBe(true)
    await stripRepoConfig(repo)
    expect(existsSync(join(repo, '.devin')), '리포가 리뷰어를 설정하면 안 된다').toBe(false)
  })

  it('없어도 터지지 않는다', async () => {
    const repo = await mkdtemp(join(tmpdir(), 'veriqo-devin-'))
    await expect(stripRepoConfig(repo)).resolves.toBeUndefined()
  })

  it('edit 는 막는다 — 리뷰는 수정이 아니다', () => {
    expect(DEVIN_PERMISSIONS.permissions.deny).toContain('edit')
    expect(DEVIN_PERMISSIONS.permissions.allow).not.toContain('edit')
  })

  it('exec 는 허용한다 — 거부가 배치 전체를 죽였다', () => {
    /**
     * 모델이 `read`·`grep`·`exec` 를 한 배치로 부르는데, `exec` 거부가 같은
     * 배치의 `read`·`grep` 까지 취소하고 세션을 끝냈다 (234초 · 92자).
     * ADR-0001 의 하드 락을 이 경로에서 완화한 사용자 결정이다.
     */
    expect(DEVIN_PERMISSIONS.permissions.allow).toContain('exec')
    expect(DEVIN_PERMISSIONS.permissions.deny).not.toContain('exec')
  })
})

describe('툴 안내', () => {
  it('권한과 안내가 어긋나지 않는다', () => {
    // 안내가 "exec 는 차단됐다"고 말하는데 실제로 열려 있으면, 모델이 쓸 수
    // 있는 툴을 스스로 피해 리뷰가 얕아진다. 반대면 거부로 배치가 죽는다.
    for (const t of DEVIN_PERMISSIONS.permissions.allow) {
      expect(DEVIN_TOOL_NOTE, t).toContain(`\`${t}\``)
    }
    expect(DEVIN_TOOL_NOTE).toMatch(/`edit` 는 \*\*차단/)
    expect(DEVIN_TOOL_NOTE).not.toMatch(/`exec`[^\n]*차단/)
  })

  it('탐색 예산을 알린다 — 모르면 끝없이 뒤지다 잘린다', () => {
    // 실측: 20분 상한에 차원 4개가 툴 61~105번을 부르며 탐색하다 잘렸다.
    expect(DEVIN_TOOL_NOTE).toMatch(/툴 호출은 \*\*\d+번 안쪽/)
    // 다 못 본 것을 지어내지 말고 확신을 낮추라고 해야 예산이 조작을 부르지 않는다.
    expect(DEVIN_TOOL_NOTE).toContain('confidence')
  })
})

describe('자식 프로세스 환경', () => {
  /**
   * `exec` 를 허용했으므로 모델은 `env` 한 줄로 환경 변수를 전부 본다.
   * `applyCredentials` 가 웹훅 시크릿과 OpenRouter 키를 `process.env` 에 올려
   * 두므로, 그대로 물려주면 PR 의 프롬프트 인젝션이 그것을 게시할 수 있다.
   */
  it('자격증명을 뺀다', () => {
    const env = scrubEnv({
      VERIQO_WEBHOOK_SECRET: 's',
      VERIQO_OPENROUTER_API_KEY: 'k',
      VERIQO_APP_PRIVATE_KEY: '/path/key.pem',
      GH_TOKEN: 't',
      CLAUDE_CODE_MESSAGING_TOKEN: 'm',
      NPM_TOKEN: 'n',
      PATH: '/usr/bin',
      HOME: '/Users/x',
      LANG: 'ko_KR.UTF-8',
    })
    expect(env).toEqual({ PATH: '/usr/bin', HOME: '/Users/x', LANG: 'ko_KR.UTF-8' })
  })

  it('실제로 띄운 devin 이 비밀을 보지 못한다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-fake-devin-'))
    const exe = join(dir, 'devin')
    const envOut = join(dir, 'env.txt')
    // 모델이 `exec env` 를 부른 것과 같다.
    await writeFile(
      exe,
      ['#!/bin/sh', `env > '${envOut}'`, `echo '{"findings":[]}'`, ''].join('\n'),
    )
    await chmod(exe, 0o755)

    const secret = 'q7Zr2mVx9KpL4tWn8sYb'
    const before = process.env.VERIQO_WEBHOOK_SECRET
    process.env.VERIQO_WEBHOOK_SECRET = secret
    try {
      const h = runDevin('리뷰하라', { cwd: dir, model: 'm', executable: exe })
      for await (const _ of h.events) {
        // 소진만 한다
      }
    } finally {
      if (before === undefined) delete process.env.VERIQO_WEBHOOK_SECRET
      else process.env.VERIQO_WEBHOOK_SECRET = before
    }
    const seen = await readFile(envOut, 'utf8')
    expect(seen).not.toContain(secret)
    // 빈 환경으로 띄운 것이 아니다 — PATH 는 있어야 devin 이 돈다.
    expect(seen).toMatch(/^PATH=/m)
  })
})

describe('Devin 한도', () => {
  // 실측 stderr 그대로다.
  const REAL = [
    'Error: Agent error: Reached free model rate limit. Upgrade to Max for higher limits, or switch',
    'to a different model. Your limit will reset in 16 minutes. (trace ID: 8be37476): {',
    '  "cognition.ai/errorKind": "unavailable",',
    '  "cognition.ai/retryable": true',
    '}',
  ].join('\n')

  it('한도 오류를 알아보고 해제 시각을 적힌 대로 읽는다', () => {
    const now = 1_790_000_000_000
    expect(parseDevinRateLimit(REAL, now)).toEqual({ resetsAt: 1_790_000_000 + 16 * 60 })
  })

  it('시간·초 단위도 읽는다', () => {
    expect(parseDevinRateLimit('rate limit. reset in 2 hours', 0)).toEqual({ resetsAt: 7200 })
    expect(parseDevinRateLimit('rate limit. reset in 30 seconds', 0)).toEqual({ resetsAt: 30 })
  })

  it('해제 시각이 없으면 지어내지 않는다', () => {
    expect(parseDevinRateLimit('Reached free model rate limit.')).toEqual({})
  })

  it('한도가 아닌 오류는 한도가 아니다', () => {
    expect(parseDevinRateLimit('Error: authentication failed')).toBeUndefined()
    expect(parseDevinRateLimit('')).toBeUndefined()
  })
})

describe('답 없이 끝난 세션', () => {
  /**
   * 실측으로 SWE-2 가 탐색하던 중에 JSON 을 내지 않고 세션을 끝냈다. 리뷰가 한
   * 세션이 된 뒤로는 그 한 번의 실패가 리뷰 전체의 실패다.
   */
  const fake = async (lines: string[]): Promise<{ exe: string; dir: string }> => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-fake-devin-'))
    const exe = join(dir, 'devin')
    await writeFile(
      exe,
      [
        '#!/bin/sh', // 프롬프트는 `--prompt-file` 로 온다. 마지막 인자는 `-p` 다.
        'prev=""; for a; do if [ "$prev" = "--prompt-file" ]; then file="$a"; last=$(cat "$a"); fi; prev="$a"; done',
        ...lines,
        '',
      ].join('\n'),
    )
    await chmod(exe, 0o755)
    return { exe, dir }
  }
  const drain = async (h: ReturnType<typeof runDevin>): Promise<unknown> => {
    let out: unknown
    for await (const ev of h.events) if (ev.type === 'result') out = ev.structuredOutput
    return out
  }

  it('한 번 더 묻고, 그 답을 쓴다', async () => {
    const { exe, dir } = await fake([])
    await writeFile(
      exe,
      [
        '#!/bin/sh',
        // 프롬프트는 `--prompt-file` 로 온다. 마지막 인자는 `-p` 다.
        'prev=""; for a; do if [ "$prev" = "--prompt-file" ]; then file="$a"; last=$(cat "$a"); fi; prev="$a"; done',
        `printf '%s\n=====\n' "$last" >> '${dir}/prompts'`,
        `if [ ! -f '${dir}/once' ]; then touch '${dir}/once'; echo 'Let me check the policy.'; exit 0; fi`,
        `echo '{"findings":[]}'`,
        '',
      ].join('\n'),
    )
    const out = await drain(runDevin('리뷰하라', { cwd: dir, model: 'm', executable: exe }))
    expect(out).toEqual({ findings: [] })
    const prompts = (await readFile(join(dir, 'prompts'), 'utf8'))
      .split('\n=====\n')
      .filter(Boolean)
    expect(prompts).toHaveLength(2)
    expect(prompts[0]).not.toContain('다시 묻는다')
    expect(prompts[1]).toContain('다시 묻는다')
  })

  it('두 번째도 답이 없으면 지어내지 않고 실패한다', async () => {
    const { exe, dir } = await fake([`echo x >> '/dev/null'`, "echo 'Let me check.'"])
    await expect(drain(runDevin('x', { cwd: dir, model: 'm', executable: exe }))).rejects.toThrow(
      /JSON 을 찾지 못했다[\s\S]*2번 물었다/,
    )
  })

  it('비정상 종료는 다시 묻지 않는다 — 다시 물어도 같다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'veriqo-fake-devin-'))
    const exe = join(dir, 'devin')
    await writeFile(
      exe,
      ['#!/bin/sh', `echo x >> '${dir}/calls'`, "echo 'boom' >&2", 'exit 1', ''].join('\n'),
    )
    await chmod(exe, 0o755)
    await expect(drain(runDevin('x', { cwd: dir, model: 'm', executable: exe }))).rejects.toThrow(
      /비정상 종료/,
    )
    expect((await readFile(join(dir, 'calls'), 'utf8')).trim().split('\n')).toHaveLength(1)
  })
})
