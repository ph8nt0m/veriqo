import { describe, expect, it } from 'vitest'
import {
  autoApproveAt,
  isApplicable,
  type Learning,
  MAX_APPROVAL_DELAY_DAYS,
  matchesFilePattern,
  normalizeFilePattern,
  resolveLearningScope,
  sanitizeLearningText,
} from './record.js'

const NOW = 1_700_000_000
const DAY = 86_400

const learning = (over: Partial<Learning> = {}): Learning => ({
  id: 1,
  repoId: 'github.com/acme/app',
  text: '에러는 삼키지 말고 올린다',
  scope: 'auto',
  status: 'approved',
  source: 'chat',
  prScoped: false,
  evidenceCount: 1,
  usageCount: 0,
  createdAt: NOW - DAY,
  updatedAt: NOW - DAY,
  ...over,
})

const apply = (l: Learning, over: Record<string, unknown> = {}) =>
  isApplicable({ learning: l, now: NOW, approvalDelayDays: 0, ...over })

describe('스코프 해석', () => {
  it('명시한 스코프는 그대로 쓴다', () => {
    expect(resolveLearningScope('local', { repoPrivate: true }).scope).toBe('local')
    expect(resolveLearningScope('global', { repoPrivate: false }).scope).toBe('global')
  })

  it('auto — 공개 리포는 local, 비공개는 global', () => {
    expect(resolveLearningScope('auto', { repoPrivate: false }).scope).toBe('local')
    expect(resolveLearningScope('auto', { repoPrivate: true }).scope).toBe('global')
  })

  it('모르면 좁은 쪽이다 — 전역으로 새면 관계없는 리포가 바뀐다', () => {
    const r = resolveLearningScope('auto', { repoPrivate: undefined })
    expect(r.scope).toBe('local')
    expect(r.why).toContain('몰라')
  })
})

describe('파일 패턴 정규화', () => {
  it('`./` 접두어를 지운다', () => {
    expect(normalizeFilePattern('./src/a.ts')).toBe('src/a.ts')
  })

  it('앞 슬래시를 지운다', () => {
    expect(normalizeFilePattern('/src/a.ts')).toBe('src/a.ts')
  })

  it('Windows 구분자를 바꾼다', () => {
    expect(normalizeFilePattern('src\\auth\\a.ts')).toBe('src/auth/a.ts')
  })

  it('닷파일을 지우지 않는다 — `.env` 는 이름이지 접두어가 아니다', () => {
    expect(normalizeFilePattern('.env')).toBe('.env')
    expect(normalizeFilePattern('./.github/workflows/ci.yml')).toBe('.github/workflows/ci.yml')
  })
})

describe('파일 패턴 매칭', () => {
  it('정확히 같은 경로', () => {
    expect(matchesFilePattern('src/a.ts', './src/a.ts')).toBe(true)
  })

  it('확장자 패턴', () => {
    expect(matchesFilePattern('*.ts', 'src/deep/a.ts')).toBe(true)
    expect(matchesFilePattern('**/*.ts', 'src/a.ts')).toBe(true)
    expect(matchesFilePattern('*.ts', 'src/a.js')).toBe(false)
  })

  it('디렉터리 접두어', () => {
    expect(matchesFilePattern('src/auth', 'src/auth/session.ts')).toBe(true)
    expect(matchesFilePattern('src/auth/', 'src/auth/session.ts')).toBe(true)
    expect(matchesFilePattern('src/auth', 'src/authz/session.ts')).toBe(false)
  })

  it('파일 이름만 적어도 걸린다', () => {
    expect(matchesFilePattern('session.ts', 'src/auth/session.ts')).toBe(true)
    expect(matchesFilePattern('session.ts', 'src/auth/mysession.ts')).toBe(false)
  })

  it('빈 패턴은 아무것도 맞지 않는다 — 전부 맞으면 사고다', () => {
    expect(matchesFilePattern('', 'a.ts')).toBe(false)
    expect(matchesFilePattern('   ', 'a.ts')).toBe(false)
  })
})

describe('승인 지연', () => {
  it('0 이 기본이고 즉시다', () => {
    expect(autoApproveAt(NOW, 0)).toBe(NOW)
  })

  it('일 단위로 더한다', () => {
    expect(autoApproveAt(NOW, 3)).toBe(NOW + 3 * DAY)
  })

  it('30일을 넘기지 않는다', () => {
    expect(autoApproveAt(NOW, 999)).toBe(NOW + MAX_APPROVAL_DELAY_DAYS * DAY)
  })

  it('음수를 0 으로 본다', () => {
    expect(autoApproveAt(NOW, -5)).toBe(NOW)
  })

  it('대기 중이면 쓰지 않고 남은 날을 말한다', () => {
    const r = apply(learning({ status: 'pending', createdAt: NOW - DAY }), {
      approvalDelayDays: 7,
    })
    expect(r.apply).toBe(false)
    expect(r.apply === false && r.reason).toContain('6일 남았다')
  })

  it('대기가 끝나면 자동 승인된 것으로 본다', () => {
    const r = apply(learning({ status: 'pending', createdAt: NOW - 8 * DAY }), {
      approvalDelayDays: 7,
    })
    expect(r.apply).toBe(true)
  })

  it('거부된 것은 대기가 끝나도 쓰지 않는다', () => {
    const r = apply(learning({ status: 'rejected', createdAt: NOW - 99 * DAY }))
    expect(r.apply).toBe(false)
    expect(r.apply === false && r.reason).toContain('거부')
  })
})

describe('소스 PR 스코핑', () => {
  it('같은 PR 에서는 쓴다', () => {
    const l = learning({ prScoped: true, sourcePrNumber: 7 })
    expect(apply(l, { prNumber: 7 }).apply).toBe(true)
  })

  it('다른 PR 에서는 쓰지 않는다 — 임시 규약이 전역 규칙이 되면 안 된다', () => {
    const l = learning({ prScoped: true, sourcePrNumber: 7 })
    const r = apply(l, { prNumber: 9 })
    expect(r.apply).toBe(false)
    expect(r.apply === false && r.reason).toContain('#7')
  })

  it('PR 맥락이 없으면 쓰지 않는다', () => {
    expect(apply(learning({ prScoped: true, sourcePrNumber: 7 })).apply).toBe(false)
  })

  it('머지되면 어디서나 쓴다 — 출처는 남는다', () => {
    const l = learning({ prScoped: false, sourcePrNumber: 7 })
    expect(apply(l, { prNumber: 9 }).apply).toBe(true)
    expect(l.sourcePrNumber).toBe(7)
  })
})

describe('파일 한정', () => {
  it('맞는 파일이 있으면 쓴다', () => {
    const l = learning({ filePattern: 'src/auth' })
    expect(apply(l, { files: ['src/auth/session.ts', 'README.md'] }).apply).toBe(true)
  })

  it('맞는 파일이 없으면 쓰지 않는다', () => {
    const l = learning({ filePattern: 'src/auth' })
    const r = apply(l, { files: ['README.md'] })
    expect(r.apply).toBe(false)
    expect(r.apply === false && r.reason).toContain('src/auth')
  })

  it('대상 파일을 모르면 쓰지 않는다 — 관계없는 곳에 적용된다', () => {
    const r = apply(learning({ filePattern: 'src/auth' }))
    expect(r.apply).toBe(false)
    expect(r.apply === false && r.reason).toContain('모른다')
  })

  it('패턴이 비어 있으면 리포 전체다', () => {
    expect(apply(learning({ filePattern: '  ' }), { files: ['a.ts'] }).apply).toBe(true)
  })
})

describe('자격증명 마스킹', () => {
  it('타입 마커로 치환한다', () => {
    const r = sanitizeLearningText('배포 토큰은 ghp_abcdefghijklmnopqrstuvwxyz0123456789 를 쓴다')
    expect(r.text).toContain('***REDACTED_GITHUB_TOKEN***')
    expect(r.text).not.toContain('ghp_abcdef')
    expect(r.masked).toContain('GITHUB_TOKEN')
  })

  it('URI 는 비밀번호만 지운다 — 호스트·경로는 리뷰에 필요하다', () => {
    const r = sanitizeLearningText('DB 는 postgres://app:s3cr3tpassword@db.internal:5432/main 이다')
    expect(r.text).toContain('postgres://app:')
    expect(r.text).toContain('@db.internal:5432/main')
    expect(r.text).toContain('***REDACTED_URI_PASSWORD***')
  })

  it('일반 가이던스는 건드리지 않는다 — 인증을 논한다고 시크릿이 아니다', () => {
    const line = '인증 토큰은 Authorization 헤더로만 보내고 쿼리스트링에 넣지 마라'
    expect(sanitizeLearningText(line).text).toBe(line)
    expect(sanitizeLearningText(line).masked).toEqual([])
  })

  it('따옴표 없는 산문을 시크릿으로 보지 않는다', () => {
    const line = 'api key 는 환경변수에서 읽는다'
    expect(sanitizeLearningText(line).text).toBe(line)
  })

  it('앞뒤 공백을 정리한다', () => {
    expect(sanitizeLearningText('  규칙  ').text).toBe('규칙')
  })
})
