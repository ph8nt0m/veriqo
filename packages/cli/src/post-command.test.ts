import { describe, expect, it } from 'vitest'
import { ownerRepoFrom } from './post-command.js'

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
