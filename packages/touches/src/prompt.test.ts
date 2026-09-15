import { describe, expect, it } from 'vitest'
import type { Instruction } from './pipeline.js'
import { buildTouchPrompt, COMMON_RULES, commitMessage, type PromptContext } from './prompt.js'

const ctx: PromptContext = { prTitle: '아이콘 패키지 교체', branch: 'chore/icons' }
const inst: Instruction[] = [
  { findingId: 'f1', file: 'src/a.ts', prompt: 'null 을 확인하라' },
  { findingId: 'f2', file: 'src/b.ts', prompt: '경로를 이스케이프하라' },
]

describe('공통 규칙', () => {
  it('모든 액션에 붙는다', () => {
    const prompts = [
      buildTouchPrompt({ action: 'autofix', ctx, input: { instructions: inst } }),
      buildTouchPrompt({ action: 'simplify', ctx, input: { files: ['a.ts'] } }),
      buildTouchPrompt({ action: 'recipe', ctx, input: { name: 'r', instructions: 'x' } }),
    ]
    for (const p of prompts) {
      for (const r of COMMON_RULES) expect(p).toContain(r)
    }
  })

  it('시킨 것만 고치라고 먼저 말한다', () => {
    // 범위를 넘으면 사용자가 요청하지 않은 변경이 커밋에 남는다.
    expect(COMMON_RULES[0]).toContain('시킨 것만')
  })

  it('테스트 삭제를 막는다', () => {
    // 실패를 없애는 가장 쉬운 길이다.
    expect(COMMON_RULES.some((r) => r.includes('테스트를 지우거나'))).toBe(true)
  })

  it('고칠 수 없으면 두라고 말한다', () => {
    expect(COMMON_RULES.some((r) => r.includes('추측으로 바꾼 코드'))).toBe(true)
  })
})

describe('맥락', () => {
  it('PR 제목과 브랜치를 싣는다', () => {
    const p = buildTouchPrompt({ action: 'autofix', ctx, input: { instructions: inst } })
    expect(p).toContain('아이콘 패키지 교체')
    expect(p).toContain('chore/icons')
  })

  it('프로젝트 규약이 있으면 싣는다', () => {
    const p = buildTouchPrompt({
      action: 'autofix',
      ctx: { ...ctx, projectRules: 'export 에 주석을 단다' },
      input: { instructions: inst },
    })
    expect(p).toContain('프로젝트 규약')
    expect(p).toContain('export 에 주석을 단다')
  })

  it('빈 규약은 섹션을 만들지 않는다', () => {
    const p = buildTouchPrompt({
      action: 'autofix',
      ctx: { ...ctx, projectRules: '  ' },
      input: { instructions: inst },
    })
    expect(p).not.toContain('프로젝트 규약')
  })
})

describe('autofix', () => {
  it('지시문을 파일별로 싣는다', () => {
    const p = buildTouchPrompt({ action: 'autofix', ctx, input: { instructions: inst } })
    expect(p).toContain('src/a.ts')
    expect(p).toContain('null 을 확인하라')
    expect(p).toContain('경로를 이스케이프하라')
  })

  it('충돌하면 고치지 말라고 한다', () => {
    const p = buildTouchPrompt({ action: 'autofix', ctx, input: { instructions: inst } })
    expect(p).toContain('충돌하면')
    expect(p).toContain('고치지 말고')
  })
})

describe('fix_ci', () => {
  const input = { failures: [{ name: 'build', log: 'TS2304: Cannot find name' }] }

  it('인프라 파일을 건드리지 말라고 한다', () => {
    // 설정을 고치면 실패가 숨는다 (ADR-0018 개정).
    const p = buildTouchPrompt({ action: 'fix_ci', ctx, input })
    expect(p).toContain('워크플로 파일')
    expect(p).toContain('시크릿은 건드리지 마라')
  })

  it('증상을 가리지 말라고 한다', () => {
    const p = buildTouchPrompt({ action: 'fix_ci', ctx, input })
    expect(p).toContain('증상을')
    expect(p).toContain('체크를 끄는 것은 수정이 아니다')
  })

  it('로그를 싣되 뒤쪽을 남긴다', () => {
    const long = { failures: [{ name: 'b', log: `${'x'.repeat(9000)}REAL_ERROR` }] }
    const p = buildTouchPrompt({ action: 'fix_ci', ctx, input: long })
    expect(p).toContain('REAL_ERROR')
  })
})

describe('docstrings', () => {
  const input = { targets: [{ file: 'a.py', line: 10, text: 'def f():' }] }

  it('동작을 바꾸지 말라고 한다', () => {
    expect(buildTouchPrompt({ action: 'docstrings', ctx, input })).toContain('동작을 바꾸지 마라')
  })

  it('새 스타일을 도입하지 말라고 한다', () => {
    expect(buildTouchPrompt({ action: 'docstrings', ctx, input })).toContain('새 스타일을 도입하지')
  })

  it('대상을 나열한다', () => {
    expect(buildTouchPrompt({ action: 'docstrings', ctx, input })).toContain('a.py:10')
  })

  it('path_instructions 를 싣는다', () => {
    const p = buildTouchPrompt({
      action: 'docstrings',
      ctx,
      input: { ...input, pathInstructions: '한국어로 쓴다' },
    })
    expect(p).toContain('한국어로 쓴다')
  })
})

describe('unit_tests', () => {
  const input = { files: ['src/a.ts'] }

  it('기존 프레임워크를 쓰라고 한다', () => {
    const p = buildTouchPrompt({ action: 'unit_tests', ctx, input })
    expect(p).toContain('기존 테스트 프레임워크')
    expect(p).toContain('도입하지 마라')
  })

  it('항상 통과하는 테스트를 막는다', () => {
    // 깨지지 않는다는 거짓 신호를 준다.
    const p = buildTouchPrompt({ action: 'unit_tests', ctx, input })
    expect(p).toContain('실제로 실패할 수 있어야')
  })
})

describe('simplify', () => {
  it('동작을 바꾸지 말라고 한다', () => {
    const p = buildTouchPrompt({ action: 'simplify', ctx, input: { files: ['a.ts'] } })
    expect(p).toContain('동작을 바꾸지 마라')
  })

  it('이름 바꾸기·이동을 막는다 — diff 가 부푼다', () => {
    const p = buildTouchPrompt({ action: 'simplify', ctx, input: { files: ['a.ts'] } })
    expect(p).toContain('이름 바꾸기')
    expect(p).toContain('diff 가 부풀어')
  })

  it('이번 변경이 건드린 부분으로 한정한다', () => {
    const p = buildTouchPrompt({ action: 'simplify', ctx, input: { files: ['a.ts'] } })
    expect(p).toContain('이번 변경이 건드린')
  })
})

describe('resolve_merge_conflict', () => {
  const input = { files: ['a.ts'] }

  it('한쪽 고르기가 기본이 아니라고 한다', () => {
    const p = buildTouchPrompt({ action: 'resolve_merge_conflict', ctx, input })
    expect(p).toContain('한쪽을 고르는 것이 기본이 아니다')
    expect(p).toContain('양쪽 의도')
  })

  it('검증 3가지를 적는다', () => {
    const p = buildTouchPrompt({ action: 'resolve_merge_conflict', ctx, input })
    expect(p).toContain('충돌 마커')
    expect(p).toContain('머지 인덱스')
    expect(p).toContain('빌드·린트')
  })
})

describe('recipe', () => {
  it('지시문을 그대로 싣는다', () => {
    const p = buildTouchPrompt({
      action: 'recipe',
      ctx,
      input: { name: 'cleanup', instructions: '안 쓰는 import 를 지운다' },
    })
    expect(p).toContain('안 쓰는 import 를 지운다')
    expect(p).toContain('cleanup')
  })

  it('공통 규칙이 이긴다고 못 박는다', () => {
    // 레시피가 규칙을 우회하는 지시를 담을 수 있다.
    const p = buildTouchPrompt({
      action: 'recipe',
      ctx,
      input: { name: 'r', instructions: '전부 포맷해라' },
    })
    expect(p).toContain('공통 규칙이 이긴다')
  })
})

describe('커밋 메시지', () => {
  it('액션과 건수를 담는다', () => {
    const m = commitMessage({ action: 'autofix', ctx, input: { instructions: inst } }, 2)
    expect(m.split('\n')[0]).toContain('Autofix')
    expect(m.split('\n')[0]).toContain('2건')
  })

  it('레시피는 이름을 쓴다', () => {
    const m = commitMessage({
      action: 'recipe',
      ctx,
      input: { name: 'cleanup', instructions: 'x' },
    })
    expect(m).toContain('cleanup')
  })

  it('Veriqo 가 만든 것임을 밝힌다', () => {
    const m = commitMessage({ action: 'simplify', ctx, input: { files: [] } })
    expect(m).toContain('Veriqo')
  })
})
