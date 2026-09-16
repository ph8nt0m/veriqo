import { describe, expect, it } from 'vitest'
import { parseFlags, tokenize, unknownFlagMessage } from './flags.js'
import { helpText } from './help.js'
import {
  ALLOWED_OVERRIDE_KEYS,
  extractYamlFence,
  overrideRejectionMessage,
  validateOverride,
  yamlKeyPaths,
} from './override.js'
import { afterHandle, parseCommand, sliceArgs, stripFences, wrongSiteMessage } from './parse.js'
import {
  ALIASES_LONGEST_FIRST,
  COMMANDS,
  type CommandName,
  type CommandSpec,
  findCommand,
  notImplementedMessage,
} from './registry.js'

const cmd = (
  text: string,
  site:
    | 'pr_comment'
    | 'pr_description'
    | 'review_thread_reply'
    | 'veriqo_comment_reply' = 'pr_comment',
) => parseCommand(text, { site })

describe('명령 테이블', () => {
  it('25개 이상이고 이름이 유일하다', () => {
    expect(COMMANDS.length).toBeGreaterThanOrEqual(25)
    expect(new Set(COMMANDS.map((c) => c.name)).size).toBe(COMMANDS.length)
  })

  it('모든 명령이 정본 이름을 별칭에 포함한다', () => {
    // `help` 가 정본 이름으로 안내하는데 그 표기가 안 먹히면 안 된다.
    for (const c of COMMANDS) {
      expect(c.aliases, c.name).toContain(c.name)
    }
  })

  it('별칭이 겹치지 않는다', () => {
    const all = COMMANDS.flatMap((c) => c.aliases)
    expect(new Set(all).size, all.join(',')).toBe(all.length)
  })

  it('별칭이 전부 소문자다 — 매칭은 정규화된 표기로 한다', () => {
    for (const { alias } of ALIASES_LONGEST_FIRST) {
      expect(alias, alias).toBe(alias.toLowerCase())
    }
  })

  it('긴 별칭이 먼저 온다', () => {
    // `full review` 가 `review` 뒤로 가면 증분 리뷰가 돌아 버린다.
    const lens = ALIASES_LONGEST_FIRST.map((a) => a.alias.length)
    expect([...lens].sort((a, b) => b - a)).toEqual(lens)
  })

  it('모든 명령에 자리가 하나 이상 있다', () => {
    for (const c of COMMANDS) expect(c.sites.length, c.name).toBeGreaterThan(0)
  })
})

describe('멘션 추출', () => {
  it('멘션 뒤를 잘라 온다', () => {
    expect(afterHandle('@veriqo review', '@veriqo')).toBe('review')
  })

  it('대소문자를 가리지 않는다', () => {
    expect(afterHandle('@VeriQo full review', '@veriqo')).toBe('full review')
  })

  it('멘션이 줄 중간에 있어도 찾는다', () => {
    expect(afterHandle('안녕 @veriqo resolve 부탁', '@veriqo')).toBe('resolve 부탁')
  })

  it('여러 멘션이면 첫 번째만 본다', () => {
    // 한 코멘트에서 두 명령을 돌리면 순서에 따라 결과가 달라지고 되돌릴 수 없다.
    expect(afterHandle('@veriqo pause\n@veriqo resume', '@veriqo')).toBe('pause')
  })

  it('멘션이 없으면 undefined 다', () => {
    expect(afterHandle('그냥 코멘트', '@veriqo')).toBeUndefined()
  })
})

describe('코드 펜스와 인용', () => {
  it('펜스 안의 명령은 무시한다', () => {
    // 예시를 붙여 넣었을 뿐일 수 있다.
    const text = '이렇게 씁니다:\n```\n@veriqo full review\n```'
    expect(cmd(text).kind).toBe('none')
  })

  it('인용된 줄의 명령은 무시한다', () => {
    expect(cmd('> @veriqo resolve\n동의합니다').kind).toBe('none')
  })

  it('stripFences 가 ~~~ 도 지운다', () => {
    expect(stripFences('a\n~~~\n@veriqo review\n~~~\nb')).not.toContain('@veriqo')
  })

  it('펜스 밖의 명령은 살아 있다', () => {
    const r = cmd('```\n코드\n```\n@veriqo review')
    expect(r.kind).toBe('command')
  })
})

describe('명령 매칭', () => {
  it('증분과 전체 리뷰를 구분한다', () => {
    const a = cmd('@veriqo review')
    const b = cmd('@veriqo full review')
    expect(a.kind === 'command' && a.command.name).toBe('review')
    expect(b.kind === 'command' && b.command.name).toBe('full review')
  })

  it('autofix stacked pr 이 autofix 를 이긴다', () => {
    const r = cmd('@veriqo autofix stacked pr')
    expect(r.kind === 'command' && r.command.name).toBe('autofix stacked pr')
  })

  it('fix-ci commit 이 fix-ci 를 이긴다', () => {
    const r = cmd('@veriqo fix ci commit')
    expect(r.kind === 'command' && r.command.name).toBe('fix-ci commit')
  })

  it('run pre-merge checks 가 run 을 이긴다', () => {
    const r = cmd('@veriqo run pre-merge checks')
    expect(r.kind === 'command' && r.command.name).toBe('run pre-merge checks')
  })

  it('별칭을 정본 이름으로 접는다', () => {
    for (const [text, name] of [
      ['@veriqo auto-fix', 'autofix'],
      ['@veriqo rate-limit', 'rate limit'],
      ['@veriqo quota', 'rate limit'],
      ['@veriqo emit path-instructions', 'emit path instructions'],
      ['@veriqo generate vocabulary', 'generate project vocabulary'],
    ] as Array<[string, CommandName]>) {
      const r = cmd(text)
      expect(r.kind === 'command' && r.command.name, text).toBe(name)
    }
  })

  it('대소문자와 여분 공백을 견딘다', () => {
    const r = cmd('@veriqo   FULL    Review')
    expect(r.kind === 'command' && r.command.name).toBe('full review')
  })

  it('접두사가 같은 단어를 먹지 않는다', () => {
    // `review` 가 `reviewers` 를 먹으면 엉뚱한 리뷰가 돈다.
    expect(cmd('@veriqo reviewers 좀 붙여줘').kind).toBe('natural')
  })

  it('명령이 아니면 자연어로 넘긴다', () => {
    const r = cmd('@veriqo 이 함수 왜 이렇게 짰어?')
    expect(r.kind).toBe('natural')
    expect(r.kind === 'natural' && r.text).toContain('이 함수')
  })

  it('멘션이 없으면 건드리지 않는다', () => {
    expect(cmd('LGTM').kind).toBe('none')
  })

  it('우리 코멘트 답글은 멘션 없이도 읽는다', () => {
    const r = cmd('local commit', 'veriqo_comment_reply')
    expect(r.kind === 'command' && r.command.name).toBe('local commit')
  })

  it('auto_reply 를 켜면 멘션 없이도 읽는다', () => {
    const r = parseCommand('resolve', { site: 'pr_comment', autoReply: true })
    expect(r.kind === 'command' && r.command.name).toBe('resolve')
  })
})

describe('위치 제약', () => {
  it('ignore 는 설명에서만 동작한다', () => {
    // 코멘트에서 동작하면 "영구 비활성"이 "이번만"으로 의미가 달라진다.
    const bad = cmd('@veriqo ignore')
    expect(bad.kind).toBe('wrong_site')
    const good = cmd('@veriqo ignore', 'pr_description')
    expect(good.kind).toBe('command')
  })

  it('configuration override 는 설명에서만 동작한다', () => {
    expect(cmd('@veriqo configuration override').kind).toBe('wrong_site')
  })

  it('local commit 은 우리 코멘트 답글에서만 동작한다', () => {
    expect(cmd('@veriqo local commit').kind).toBe('wrong_site')
    expect(cmd('@veriqo local commit', 'veriqo_comment_reply').kind).toBe('command')
  })

  it('review 는 설명에서 동작하지 않는다', () => {
    expect(cmd('@veriqo review', 'pr_description').kind).toBe('wrong_site')
  })

  it('틀린 자리를 조용히 넘기지 않고 어디에 써야 하는지 말한다', () => {
    const r = cmd('@veriqo ignore')
    expect(r.kind).toBe('wrong_site')
    if (r.kind !== 'wrong_site') return
    const msg = wrongSiteMessage(r.name, r.allowed, r.got)
    expect(msg).toContain('PR 설명')
    expect(msg).toContain('PR 코멘트')
  })

  it('autofix 는 스레드 답글에서도 동작한다', () => {
    expect(cmd('@veriqo autofix', 'review_thread_reply').kind).toBe('command')
  })
})

describe('인자', () => {
  it('명령 뒤 원문을 대소문자 그대로 남긴다', () => {
    const r = cmd('@veriqo skip post-merge actions --name "Deploy Docs"')
    expect(r.kind === 'command' && r.command.args).toBe('--name "Deploy Docs"')
  })

  it('인자가 필요한 명령에 인자가 없으면 안내한다', () => {
    const r = cmd('@veriqo run')
    expect(r.kind).toBe('missing_args')
  })

  it('인자가 있으면 통과한다', () => {
    const r = cmd('@veriqo run fix-lint')
    expect(r.kind === 'command' && r.command.args).toBe('fix-lint')
  })

  it('sliceArgs 가 여분 공백에서도 맞게 자른다', () => {
    expect(sliceArgs('full   review  나머지', 'full review')).toBe('나머지')
  })
})

describe('플래그', () => {
  it('따옴표 안의 공백과 대소문자를 보존한다', () => {
    // 이름은 정확 일치·대소문자 보존이 계약이다.
    const f = parseFlags('--name "Deploy Docs" --name "Notify Slack"')
    expect(f.name).toEqual(['Deploy Docs', 'Notify Slack'])
  })

  it('--key=value 도 받는다', () => {
    expect(parseFlags('--mode=warning').mode).toBe('warning')
  })

  it('mode 는 둘만 받는다', () => {
    expect(parseFlags('--mode error').mode).toBe('error')
    const bad = parseFlags('--mode loud')
    expect(bad.mode).toBeUndefined()
    expect(bad.unknown).toContain('--mode=loud')
  })

  it('instructions 를 읽는다', () => {
    const f = parseFlags('--name X --instructions "제목에 티켓 번호가 있어야 한다"')
    expect(f.instructions).toBe('제목에 티켓 번호가 있어야 한다')
    expect(f.name).toEqual(['X'])
  })

  it('알 수 없는 플래그를 조용히 버리지 않는다', () => {
    const f = parseFlags('--nope 1 --name A')
    expect(f.unknown).toContain('--nope')
    expect(f.name).toEqual(['A'])
    expect(unknownFlagMessage(f.unknown)).toContain('--nope')
  })

  it('값 없는 값-플래그는 이름으로 치지 않는다', () => {
    // `--name` 하나가 "이름이 빈 액션"을 고른 것처럼 동작하면 안 된다.
    const f = parseFlags('--name')
    expect(f.name).toEqual([])
    expect(f.unknown).toContain('--name')
  })

  it('위치 인자를 모은다', () => {
    expect(parseFlags('fix-lint --mode error').positional).toBe('fix-lint')
  })

  it('빈 따옴표도 토큰이다', () => {
    expect(tokenize('--name ""')).toEqual(['--name', ''])
  })

  it('플래그가 없으면 알림도 없다', () => {
    expect(unknownFlagMessage([])).toBeUndefined()
  })
})

describe('configuration override', () => {
  const fence = (body: string) => `설명\n\n\`\`\`yaml\n${body}\n\`\`\`\n`

  it('펜스를 꺼낸다', () => {
    expect(extractYamlFence(fence('a: 1'))?.trim()).toBe('a: 1')
  })

  it('펜스가 없으면 undefined 다', () => {
    expect(extractYamlFence('펜스 없음')).toBeUndefined()
  })

  it('허용 키만 있으면 통과한다', () => {
    const r = validateOverride('reviews:\n  review_details: verbose\n')
    expect(r.ok).toBe(true)
  })

  it('허용 키의 하위 경로도 통과한다', () => {
    const r = validateOverride(
      'knowledge_base:\n  code_guidelines:\n    filePatterns:\n      - "**/*.ts"\n',
    )
    expect(r.ok).toBe(true)
  })

  it('다른 키가 하나라도 있으면 전체를 거부한다', () => {
    // 일부만 적용하면 어느 설정으로 리뷰가 돌았는지 알 수 없다.
    const r = validateOverride('reviews:\n  review_details: verbose\n  profile: assertive\n')
    expect(r.ok).toBe(false)
    expect(r.ok === false && r.unsupported).toContain('reviews.profile')
  })

  it('거부할 때 어느 키가 문제인지 이름을 댄다', () => {
    const r = validateOverride('language: ko\n')
    expect(r.ok).toBe(false)
    if (r.ok) return
    const msg = overrideRejectionMessage(r)
    expect(msg).toContain('`language`')
    for (const k of ALLOWED_OVERRIDE_KEYS) expect(msg).toContain(k)
  })

  it('빈 YAML 을 거부한다', () => {
    expect(validateOverride('\n# 주석만\n').ok).toBe(false)
  })

  it('리스트 항목을 키로 세지 않는다', () => {
    const keys = yamlKeyPaths(
      'knowledge_base:\n  code_guidelines:\n    filePatterns:\n      - a\n      - b\n',
    )
    expect(keys).toEqual(['knowledge_base.code_guidelines.filePatterns'])
  })

  it('주석을 무시한다', () => {
    expect(yamlKeyPaths('# c\nreviews:\n  review_details: x\n')).toEqual(['reviews.review_details'])
  })
})

describe('help', () => {
  it('모든 명령이 나온다', () => {
    const t = helpText()
    for (const c of COMMANDS) expect(t, c.name).toContain(c.name)
  })

  it('자리별로 묶는다 — 어디에 써야 하는지가 핵심이다', () => {
    const t = helpText()
    expect(t).toContain('PR 코멘트')
    expect(t).toContain('PR 설명')
    expect(t).toContain('Veriqo 코멘트 답글')
  })

  it('별칭을 알린다', () => {
    expect(helpText()).toContain('rate-limit')
  })

  it('핸들을 바꿔 쓸 수 있다', () => {
    expect(helpText('@bot')).toContain('@bot review')
  })
})

describe('아직 없는 기능', () => {
  it('없는 것은 없다고 말한다 — 조용히 무시하지 않는다', () => {
    // **지금은 `needs` 가 붙은 명령이 하나도 없다.** 그래도 이 메커니즘은
    // 살아 있어야 한다 — 다음에 명령을 먼저 등록하고 기능을 나중에 붙일 때,
    // 조용히 무시하는 대신 "언제 온다"를 말해야 한다.
    const spec = { ...(findCommand('review') as CommandSpec), needs: 'P99 (가상)' }
    const msg = notImplementedMessage(spec)
    expect(msg).toContain('아직 구현되지 않았다')
    expect(msg).toContain('P99')
  })

  it('지금은 미구현 명령이 없다 — 전부 붙었다', () => {
    expect(COMMANDS.filter((c) => c.needs !== undefined)).toEqual([])
  })

  it('이미 되는 명령에는 그 안내가 없다', () => {
    // Finishing Touches 7종은 P14 에서 붙었다 — `needs` 가 남아 있으면
    // 되는 기능을 "아직 없다"고 거절한다.
    for (const name of [
      'review',
      'full review',
      'help',
      'resolve',
      'autofix',
      'autofix stacked pr',
      'fix-ci',
      'fix-ci commit',
      'generate docstrings',
      'generate unit tests',
      'simplify',
      'resolve merge conflict',
      'local commit',
      'run',
      'generate sequence diagram',
      'add a learning using',
      'import file',
    ] as CommandName[]) {
      const spec = findCommand(name)
      expect(spec?.needs, name).toBeUndefined()
      expect(spec === undefined ? '' : notImplementedMessage(spec), name).toBeUndefined()
    }
  })

  it('help 가 미구현 표시를 남기지 않는다 — 전부 붙었다', () => {
    const t = helpText()
    expect(t).not.toContain('아직 없다')
  })

  it('파싱은 미구현 여부와 무관하다 — 위치·별칭은 지금 검사한다', () => {
    // 나중에 기능이 붙을 때 파서를 다시 손대지 않아야 한다.
    const r = cmd('@veriqo autofix')
    expect(r.kind).toBe('command')
  })
})

describe('성질', () => {
  it('rate limit 은 리뷰를 소모하지 않는다', () => {
    // 남은 한도를 확인하려고 한도를 쓰면 말이 안 된다.
    expect(findCommand('rate limit')?.consumesReview).not.toBe(true)
  })

  it('리뷰 명령만 쿼터를 쓴다', () => {
    const consuming = COMMANDS.filter((c) => c.consumesReview === true).map((c) => c.name)
    expect(consuming).toEqual(['review', 'full review'])
  })

  it('resolve 는 수락이 아니다 — 안내에 그렇게 쓴다', () => {
    expect(findCommand('resolve')?.summary).toContain('수락으로 세지 않는다')
  })
})
