import { describe, expect, it } from 'vitest'
import { ownerRepoFrom, statusTarget } from './post-command.js'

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
