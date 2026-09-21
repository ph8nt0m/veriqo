import { readMarker, renderFullWalkthrough, WALKTHROUGH_MARKER } from '@veriqo/core'
import { describe, expect, it } from 'vitest'
import {
  checkCacheKey,
  ownerRepoFrom,
  skippedCheck,
  statusTarget,
  unreviewedCheck,
  walkthroughKeyFor,
} from './post-command.js'

describe('리포 식별자에서 owner/repo 뽑기', () => {
  it('github.com/owner/repo 를 다룬다', () => {
    expect(ownerRepoFrom('github.com/acme/app')).toEqual({ owner: 'acme', repo: 'app' })
  })

  it('호스트가 달라도 마지막 두 조각을 쓴다', () => {
    expect(ownerRepoFrom('git.company.com/team/svc')).toEqual({ owner: 'team', repo: 'svc' })
  })

  it('중첩 그룹(GitLab)은 마지막 두 조각을 쓴다', () => {
    // GitHub 은 그룹 중첩이 없으므로 이 동작이 맞다. GitLab 어댑터는 별도다.
    expect(ownerRepoFrom('gitlab.com/org/team/svc')).toEqual({ owner: 'team', repo: 'svc' })
  })

  it('로컬 경로는 owner/repo 를 뽑을 수 없다', () => {
    // 원격이 없는 리포는 경로가 식별자다 — PR URL 을 직접 받아야 한다.
    expect(ownerRepoFrom('app')).toBeUndefined()
    expect(ownerRepoFrom('')).toBeUndefined()
  })

  it('빈 조각을 거부한다', () => {
    expect(ownerRepoFrom('github.com//app')).toBeUndefined()
    expect(ownerRepoFrom('github.com/acme/')).toBeUndefined()
  })
})

describe('상태 체크를 어느 커밋에 붙이나', () => {
  const A = 'a'.repeat(40)
  const B = 'b'.repeat(40)

  it('리뷰한 커밋이 현재 head 면 경고 없이 거기에 붙인다', () => {
    const t = statusTarget({ reviewed: A, metaHead: A, currentHead: A })
    expect(t).toEqual({ sha: A })
  })

  it('**푸시 직후 낡은 메타를 믿지 않는다** — 우리가 리뷰한 것은 로컬 HEAD 다', () => {
    // 실물에서 난 일: 새 코드를 리뷰했는데 GitHub 은 아직 옛 SHA 를 주고 있었다.
    // 그대로 붙였더니 success 가 옛 SHA 의 failure 를 덮고, 현재 head 는
    // 체크가 없어 계속 차단됐다.
    const t = statusTarget({ reviewed: B, metaHead: A, currentHead: B })
    expect(t.sha).toBe(B)
    expect(t.warning).toBeUndefined()
  })

  it('리뷰 중 새 커밋이 들어오면 **게이팅하지 못한다고 말한다**', () => {
    const t = statusTarget({ reviewed: A, metaHead: A, currentHead: B })
    expect(t.sha).toBe(A)
    expect(t.warning).toContain('게이팅하지 않는다')
    expect(t.warning).toContain(B.slice(0, 8))
  })

  it('git 을 못 읽으면 추측하지 않고 시작 시점 값을 쓴다', () => {
    const t = statusTarget({ reviewed: undefined, metaHead: A, currentHead: A })
    expect(t.sha).toBe(A)
  })
})

describe('건너뛴 리뷰의 게시', () => {
  /**
   * 문서만 바뀐 PR 은 리뷰를 건너뛰고 `reviewKey` 가 빈 채로 돌아온다. 그 빈
   * 키로 워크스루를 올리려다 마커 검증에 걸려 **PR 이 "리뷰 실패"로 막혔다**
   * (실측: auth-api#76 · infra#66, 둘 다 `docs:` PR).
   */
  it('빈 키로는 마커가 성립하지 않는다 — 고치기 전의 사고', () => {
    const body = renderFullWalkthrough({ reviewKey: '', findings: [], files: ['README.md'] })
    expect(readMarker(body, WALKTHROUGH_MARKER)).toBeUndefined()
  })

  it('건너뛴 리뷰도 마커가 읽히는 키를 쓴다', () => {
    const key = walkthroughKeyFor({ reviewKey: '', patchId: 'abc123' }, 'github.com/o/r')
    expect(key).not.toBe('')
    const body = renderFullWalkthrough({
      reviewKey: key,
      findings: [],
      files: ['README.md'],
      skipped: '문서만 바뀌었다',
    })
    expect(readMarker(body, WALKTHROUGH_MARKER)).toBe(key)
    // 본 것이 없다는 것을 숨기지 않는다.
    expect(body).toContain('리뷰를 건너뛰었다 — 문서만 바뀌었다')
  })

  it('리뷰가 돌았으면 그 reviewKey 를 그대로 쓴다', () => {
    expect(walkthroughKeyFor({ reviewKey: 'k1', patchId: 'p' }, 'r')).toBe('k1')
  })

  it('같은 변경이면 같은 키다 — 다음 폴링이 같은 코멘트를 갱신한다', () => {
    const a = walkthroughKeyFor({ reviewKey: '', patchId: 'p1' }, 'r')
    expect(walkthroughKeyFor({ reviewKey: '', patchId: 'p1' }, 'r')).toBe(a)
  })

  it('상태 체크는 "결함 없음"이 아니라 "건너뜀"이다', () => {
    expect(skippedCheck('문서만 바뀌었다', 0)).toEqual({
      state: 'success',
      description: '리뷰 건너뜀 — 문서만 바뀌었다',
    })
  })

  it('이어받은 지적이 살아 있으면 그것으로 판정한다', () => {
    expect(skippedCheck('문서만 바뀌었다', 2)).toBeUndefined()
    expect(skippedCheck(undefined, 0)).toBeUndefined()
  })
})

describe('pre-merge 체크 캐시 키', () => {
  const input = {
    config: { title: { mode: 'warning' } },
    title: 'feat: 로그인',
    description: '본문',
    linkedIssues: [{ ref: '#1', title: 'i', body: 'b' }],
    patchId: 'p1',
    trusted: false,
    model: 'devin:swe-2-high',
  }

  it('입력이 같으면 같다 — 같은 head 를 다시 처리해도 체크 세션을 띄우지 않는다', () => {
    expect(checkCacheKey(input)).toBe(checkCacheKey({ ...input }))
  })

  it('판정에 들어가는 것이 하나라도 바뀌면 달라진다', () => {
    const base = checkCacheKey(input)
    const variants = [
      { title: 'feat: 로그인 고침' },
      { description: '본문 수정' },
      { linkedIssues: [] },
      { patchId: 'p2' },
      { trusted: true },
      { model: 'devin:swe-2-max' },
      { config: { title: { mode: 'error' } } },
    ]
    for (const v of variants) {
      expect(checkCacheKey({ ...input, ...v }), JSON.stringify(v)).not.toBe(base)
    }
  })
})

/**
 * 리뷰하지 못했을 때의 상태 체크.
 *
 * 엔진 오류가 예전에는 `failure` 였다. 실측으로 남의 조직 PR 에 빨간 X 가 올라갔고
 * (rocket-console#468: 26분 돌고 두 번 다 JSON 을 내지 않았다), 작성자가 고칠 수 있는
 * 것이 아니었다.
 */
describe('리뷰하지 못했을 때', () => {
  it('엔진 오류는 통과시키고 코멘트를 보라고 적는다 — 코드의 결함이 아니다', () => {
    const c = unreviewedCheck({ limited: false })
    expect(c.state).toBe('success')
    expect(c.description).toContain('엔진 오류')
    expect(c.description).toContain('코멘트')
  })

  it('한도는 해제 시각을 적는다', () => {
    const c = unreviewedCheck({ limited: true, retryAt: 1_790_000_000 })
    expect(c.state).toBe('success')
    expect(c.description).toContain('한도 초과')
    expect(c.description).toContain('해제')
  })

  it('볼 것이 없었으면 그 이유를 적는다 — 막으면 아무도 풀 수 없다', () => {
    const c = unreviewedCheck({ limited: false, benignReason: '리뷰할 변경이 없다' })
    expect(c.state).toBe('success')
    expect(c.description).toBe('리뷰할 변경이 없다')
  })

  it('설명이 GitHub 상한(140자) 안에 들어간다', () => {
    const long = 'x'.repeat(400)
    expect(
      unreviewedCheck({ limited: false, benignReason: long }).description.length,
    ).toBeLessThanOrEqual(140)
  })
})
