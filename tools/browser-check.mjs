/**
 * 떠 있는 데몬의 대시보드를 진짜 브라우저로 열어 **마운트되는지** 확인한다.
 *
 * 단위 테스트가 덮지 못하는 것 하나가 남는다: 훅·이펙트·SSE 가 실제 브라우저에서
 * 도는가. 마운트에서 터지면 대시보드 전체가 쓸모없어지는데 어떤 테스트도 그것을
 * 잡지 못한다.
 *
 * `--screenshot` 플래그를 쓰지 않는 이유: SSE 스트림이 끝나지 않아 Chrome 이
 * load 완료를 기다리며 멈춘다. CDP 로 직접 붙어 시점을 우리가 정한다.
 *
 * 사용: node tools/browser-check.mjs <url> [출력.png]
 */
import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const url = process.argv[2] ?? 'http://127.0.0.1:7391/'
const out = process.argv[3]
const port = 9222 + (process.pid % 500)

const chrome = spawn(
  CHROME,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--no-first-run',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=/tmp/veriqo-cdp-${port}`,
    '--window-size=1680,1050',
    'about:blank',
  ],
  { stdio: 'ignore', detached: true },
)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function endpoint() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`)
      if (res.ok) return (await res.json()).webSocketDebuggerUrl
    } catch {
      // 아직 안 떴다
    }
    await sleep(250)
  }
  throw new Error('Chrome 디버깅 포트가 열리지 않았다')
}

let id = 0
const pending = new Map()
const errors = []
const logs = []

function send(ws, method, params = {}, sessionId) {
  id += 1
  const msg = { id, method, params, ...(sessionId ? { sessionId } : {}) }
  ws.send(JSON.stringify(msg))
  return new Promise((resolve, reject) => pending.set(msg.id, { resolve, reject }))
}

const ws = new WebSocket(await endpoint())
await new Promise((r) => ws.addEventListener('open', r, { once: true }))

ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data)
  if (m.id !== undefined) {
    const p = pending.get(m.id)
    pending.delete(m.id)
    if (m.error) p?.reject(new Error(JSON.stringify(m.error)))
    else p?.resolve(m.result)
    return
  }
  if (m.method === 'Runtime.exceptionThrown') {
    const d = m.params.exceptionDetails
    errors.push(d.exception?.description ?? d.text)
  }
  if (m.method === 'Runtime.consoleAPICalled') {
    const text = m.params.args.map((a) => a.value ?? a.description ?? a.type).join(' ')
    logs.push(`${m.params.type}: ${text}`)
    if (m.params.type === 'error') errors.push(text)
  }
})

const { targetId } = await send(ws, 'Target.createTarget', { url: 'about:blank' })
const { sessionId } = await send(ws, 'Target.attachToTarget', { targetId, flatten: true })
await send(ws, 'Runtime.enable', {}, sessionId)
await send(ws, 'Page.enable', {}, sessionId)
await send(ws, 'Page.navigate', { url }, sessionId)

// SSE 가 열려 있어 load 이벤트를 기다릴 수 없다. 고정 시간 뒤 상태를 읽는다.
await sleep(3500)

const probe = await send(
  ws,
  'Runtime.evaluate',
  {
    expression: `JSON.stringify({
      root: !!document.querySelector('.app'),
      runs: document.querySelectorAll('.run').length,
      sections: [...document.querySelectorAll('.section-name')].map(e => e.textContent),
      band: document.querySelector('.band')?.textContent ?? null,
      banner: document.querySelector('.banner-title')?.textContent ?? null,
      findings: document.querySelectorAll('.finding').length,
      chips: [...document.querySelectorAll('.chip')].map(e => e.textContent.trim()),
      conn: document.querySelector('.conn')?.textContent ?? null,
      hash: location.hash,
      detailOpen: !!document.querySelector('.detail'),
      emptyBanner: [...document.querySelectorAll('.banner-detail')].filter(e => e.textContent.trim() === '').length,
    })`,
    returnByValue: true,
  },
  sessionId,
)

if (out !== undefined) {
  const shot = await send(ws, 'Page.captureScreenshot', { format: 'png' }, sessionId)
  writeFileSync(out, Buffer.from(shot.data, 'base64'))
}

console.log(JSON.stringify({ probe: JSON.parse(probe.result.value), errors, logs }, null, 2))

ws.close()
process.kill(-chrome.pid, 'SIGKILL')
process.exit(errors.length === 0 ? 0 : 1)
