import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  applyCredentials,
  CredentialsError,
  defaultCredentialsPath,
  loadCredentialsFile,
} from './credentials-file.js'

function write(content: string, mode = 0o600): string {
  const dir = mkdtempSync(join(tmpdir(), 'veriqo-creds-'))
  const path = join(dir, 'credentials.json')
  writeFileSync(path, content)
  chmodSync(path, mode)
  return path
}

describe('자격증명 파일 읽기', () => {
  it('없으면 undefined 다 — 설정하지 않은 것은 오류가 아니다', () => {
    expect(loadCredentialsFile('/nonexistent/veriqo/credentials.json')).toBeUndefined()
  })

  it('네 값을 읽는다', () => {
    const p = write(
      JSON.stringify({
        webhookSecret: 'abc',
        appId: '123',
        installationId: '456',
        privateKeyPath: '/tmp/k.pem',
      }),
    )
    expect(loadCredentialsFile(p)).toEqual({
      webhookSecret: 'abc',
      appId: '123',
      installationId: '456',
      privateKeyPath: '/tmp/k.pem',
    })
  })

  it('숫자로 적힌 appId 를 받아 준다 — JSON 에서 따옴표를 빠뜨리기 쉽다', () => {
    const p = write(JSON.stringify({ appId: 4974267, installationId: 162392851 }))
    expect(loadCredentialsFile(p)).toEqual({ appId: '4974267', installationId: '162392851' })
  })

  it('다른 사용자가 읽을 수 있으면 거부한다', () => {
    // 웹훅 시크릿이 새면 공개 인터넷에서 리뷰를 실행시킬 수 있다.
    const p = write(JSON.stringify({ webhookSecret: 'abc' }), 0o644)
    expect(() => loadCredentialsFile(p)).toThrow(CredentialsError)
  })

  it('그룹 읽기만 열려 있어도 거부한다', () => {
    const p = write(JSON.stringify({ webhookSecret: 'abc' }), 0o640)
    expect(() => loadCredentialsFile(p)).toThrow(/권한이 640/)
  })

  it('깨진 JSON 은 조용히 무시하지 않는다', () => {
    // 무시하면 "설정했는데 왜 안 되지"를 디버깅할 수 없고, 그 데몬은
    // 사용자 명의로 리뷰를 올린다.
    const p = write('{ this is not json')
    expect(() => loadCredentialsFile(p)).toThrow(CredentialsError)
  })

  it('오류에 파일 내용을 싣지 않는다 — 조각에 시크릿이 있을 수 있다', () => {
    const p = write('{ "webhookSecret": "s3cret-do-not-leak" ')
    expect(() => loadCredentialsFile(p)).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining('s3cret') }),
    )
  })

  it('객체가 아니면 거부한다', () => {
    expect(() => loadCredentialsFile(write('[1,2]'))).toThrow(CredentialsError)
    expect(() => loadCredentialsFile(write('"hi"'))).toThrow(CredentialsError)
  })

  it('빈 문자열은 설정하지 않은 것으로 친다', () => {
    expect(loadCredentialsFile(write(JSON.stringify({ appId: '  ' })))).toEqual({})
  })

  it('경로는 XDG 관례를 따른다', () => {
    expect(defaultCredentialsPath('/home/x')).toBe('/home/x/.config/veriqo/credentials.json')
  })
})

describe('env 에 채우기', () => {
  it('비어 있는 것만 채운다', () => {
    const env: Record<string, string | undefined> = {}
    const filled = applyCredentials(env, { appId: '1', webhookSecret: 's' })
    expect(env.VERIQO_APP_ID).toBe('1')
    expect(env.VERIQO_WEBHOOK_SECRET).toBe('s')
    expect(filled).toEqual(['VERIQO_WEBHOOK_SECRET', 'VERIQO_APP_ID'])
  })

  it('env 가 이긴다 — 한 번만 다르게 띄워 보는 것이 가능해야 한다', () => {
    const env: Record<string, string | undefined> = { VERIQO_APP_ID: 'from-env' }
    applyCredentials(env, { appId: 'from-file' })
    expect(env.VERIQO_APP_ID).toBe('from-env')
  })

  it('빈 env 값은 "없음"으로 친다', () => {
    const env: Record<string, string | undefined> = { VERIQO_APP_ID: '   ' }
    applyCredentials(env, { appId: 'from-file' })
    expect(env.VERIQO_APP_ID).toBe('from-file')
  })

  it('채운 것의 이름만 돌려준다 — 값은 로그에 넣지 않는다', () => {
    const filled = applyCredentials({}, { webhookSecret: 'super-secret' })
    expect(filled.join(' ')).not.toContain('super-secret')
  })

  it('파일이 없으면 아무것도 안 한다', () => {
    const env: Record<string, string | undefined> = {}
    expect(applyCredentials(env, undefined)).toEqual([])
    expect(Object.keys(env)).toEqual([])
  })
})
