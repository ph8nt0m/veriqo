import { spawn } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import {
  beginShutdown,
  interruptAllChildren,
  isShuttingDown,
  liveChildCount,
  trackChild,
  waitForChildren,
} from './children.js'

/**
 * 모델 세션은 자기 프로세스 그룹으로 떠서 부모가 죽어도 살아남는다.
 * 실측으로 데몬 재시작 뒤 Devin 세션 4개가 ppid 1 로 남아 클론 안에서 계속 돌았다.
 */
describe('띄운 세션 정리', () => {
  it('종료할 때 그룹 전체를 SIGINT 로 끊는다', async () => {
    // 세션처럼 자식을 거느린 그룹을 만든다 — 부모만 죽이면 손자가 남는다.
    const child = spawn('sh', ['-c', 'sleep 30 & sleep 30; wait'], {
      detached: true,
      stdio: 'ignore',
    })
    const untrack = trackChild(child.pid)
    child.once('exit', untrack)
    const exited = new Promise<NodeJS.Signals | null>((r) => child.once('exit', (_c, s) => r(s)))

    expect(liveChildCount()).toBe(1)
    expect(interruptAllChildren()).toBe(1)
    expect(await exited).toBe('SIGINT')
    expect(await waitForChildren(2000)).toBe(true)
    expect(liveChildCount()).toBe(0)
    // 그룹의 손자도 죽었다 — 음수 pid 로 그룹에 신호를 보낼 수 없어야 한다.
    await new Promise((r) => setTimeout(r, 100))
    expect(() => process.kill(-(child.pid as number), 0)).toThrow()
  })

  it('pid 가 없으면 기록하지 않는다 — spawn 이 실패한 경우다', () => {
    const untrack = trackChild(undefined)
    expect(liveChildCount()).toBe(0)
    expect(untrack).not.toThrow()
  })

  it('이미 사라진 그룹은 세지 않는다', () => {
    trackChild(2_147_483_000)
    expect(interruptAllChildren()).toBe(0)
    expect(liveChildCount()).toBe(0)
  })

  it('종료를 표시한다 — 끊긴 리뷰를 실패로 기록하지 않게', () => {
    expect(isShuttingDown()).toBe(false)
    beginShutdown()
    expect(isShuttingDown()).toBe(true)
  })
})
