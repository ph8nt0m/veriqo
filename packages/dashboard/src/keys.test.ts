import { describe, expect, it } from 'vitest'
import { COMMANDS, contextualize, filterPalette, resolveKey } from './keys'

describe('키 해석', () => {
  it('소문자와 대문자가 다른 명령이다 — 접으면 둘이 섞인다', () => {
    expect(resolveKey({ key: 'j' })).toBe('next')
    expect(resolveKey({ key: 'J' })).toBe('nextLayer')
    expect(resolveKey({ key: 'k' })).toBe('prev')
    expect(resolveKey({ key: 'K' })).toBe('prevLayer')
  })

  it('문서화된 키를 전부 받는다', () => {
    const map: Array<[string, string]> = [
      ['L', 'nextFile'],
      ['H', 'prevFile'],
      ['c', 'comment'],
      ['f', 'filesTab'],
      ['d', 'diagramsTab'],
      ['u', 'toggleUnified'],
      ['[', 'toggleLeftRail'],
      [']', 'toggleRightPanel'],
      ['z', 'focusMode'],
      ['o', 'openProvider'],
      ['/', 'search'],
      ['?', 'palette'],
    ]
    for (const [key, cmd] of map) expect(resolveKey({ key }), key).toBe(cmd)
  })

  it('⌘R 을 가로채지 않는다 — 브라우저를 다시 로드할 수 없게 된다', () => {
    expect(resolveKey({ key: 'r', metaKey: true })).toBeUndefined()
    expect(resolveKey({ key: 'r', ctrlKey: true })).toBeUndefined()
  })

  it('⌘K 만 수정 키를 허용한다', () => {
    expect(resolveKey({ key: 'k', metaKey: true })).toBe('palette')
    expect(resolveKey({ key: 'K', ctrlKey: true })).toBe('palette')
  })

  it('입력 중에는 단축키가 안 먹는다', () => {
    expect(resolveKey({ key: 'j', inEditable: true })).toBeUndefined()
    expect(resolveKey({ key: 'z', inEditable: true })).toBeUndefined()
  })

  it('입력 중에도 Escape 는 산다 — 팔레트를 닫을 방법이 필요하다', () => {
    expect(resolveKey({ key: 'Escape', inEditable: true })).toBe('close')
  })

  it('입력 중에도 ⌘K 는 산다', () => {
    expect(resolveKey({ key: 'k', metaKey: true, inEditable: true })).toBe('palette')
  })

  it('화살표를 j/k 와 같게 다룬다', () => {
    expect(resolveKey({ key: 'ArrowDown' })).toBe('next')
    expect(resolveKey({ key: 'ArrowUp' })).toBe('prev')
  })

  it('모르는 키는 undefined 다', () => {
    expect(resolveKey({ key: 'q' })).toBeUndefined()
    expect(resolveKey({ key: 'F5' })).toBeUndefined()
  })
})

describe('컨텍스트 패널', () => {
  it('패널이 닫혀 있으면 ⇧J 는 레이어 이동이다', () => {
    expect(contextualize('nextLayer', false)).toBe('nextLayer')
  })

  it('패널이 열려 있으면 컨텍스트 순회로 바뀐다', () => {
    expect(contextualize('nextLayer', true)).toBe('nextContext')
    expect(contextualize('prevLayer', true)).toBe('prevContext')
  })

  it('다른 명령은 바뀌지 않는다', () => {
    expect(contextualize('focusMode', true)).toBe('focusMode')
  })
})

describe('팔레트', () => {
  it('빈 질의면 팔레트 항목을 전부 낸다', () => {
    const all = filterPalette('')
    expect(all.length).toBe(COMMANDS.filter((c) => c.inPalette).length)
  })

  it('이동 키는 팔레트에 안 나온다 — 너무 저수준이라 읽기 어려워진다', () => {
    expect(filterPalette('').some((i) => i.id === 'next')).toBe(false)
  })

  it('팔레트 자신은 팔레트에 안 나온다', () => {
    expect(filterPalette('').some((i) => i.id === 'palette')).toBe(false)
  })

  it('라벨로 거른다', () => {
    const r = filterPalette('포커스')
    expect(r).toHaveLength(1)
    expect(r[0]?.id).toBe('focusMode')
  })

  it('키로도 찾는다', () => {
    expect(filterPalette('z')[0]?.id).toBe('focusMode')
  })

  it('맞는 것이 없으면 빈 배열이다', () => {
    expect(filterPalette('없는명령')).toEqual([])
  })

  it('순서가 결정론적이다 — 흔들리면 근육 기억이 깨진다', () => {
    expect(filterPalette('')).toEqual(filterPalette(''))
  })

  it('모든 항목이 실행 키를 갖는다 — 팔레트가 레퍼런스를 겸한다', () => {
    for (const i of filterPalette('')) expect(i.keys, i.id).not.toBe('')
  })
})

describe('명령 목록', () => {
  it('id 가 중복되지 않는다', () => {
    expect(new Set(COMMANDS.map((c) => c.id)).size).toBe(COMMANDS.length)
  })

  it('primary view 전환 명령이 없다 — 좌측 레일의 역할이다', () => {
    const ids = COMMANDS.map((c) => c.id as string)
    for (const v of ['overview', 'layer', 'blastRadius', 'architecture']) {
      expect(ids).not.toContain(v)
    }
  })
})
