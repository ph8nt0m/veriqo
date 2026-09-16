/**
 * 단축키를 **진짜 브라우저에서 눌러 본다.**
 *
 * `keys.ts` 단위 테스트는 "키 → 명령 이름"까지만 본다. 명령이 화면을 실제로
 * 움직이는지는 아무 테스트도 보지 않았고, 그 결과 `J`/`K`/`L`/`H`/`f`/`d` 는
 * 팔레트에 적혀 있으면서 **눌러도 아무 일이 없는 채로** 오래 있었다.
 *
 * 그래서 여기서는 `Input.dispatchKeyEvent` 로 실제 키를 보내고 DOM 이
 * 달라졌는지 확인한다. jsdom 으로는 안 된다 — 리스너가 `window` 에 붙어 있고
 * `preventDefault`·포커스·`scrollIntoView` 가 전부 진짜 브라우저의 일이다.
 *
 * 사용: node tools/key-check.mjs <url>
 */
import { spawn } from 'node:child_process'

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const url = process.argv[2] ?? 'http://127.0.0.1:9920/'
const port = 9222 + (process.pid % 500)

const chrome = spawn(
  CHROME,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--no-first-run',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=/tmp/veriqo-keys-${port}`,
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
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
    errors.push(m.params.args.map((a) => a.value ?? a.description ?? a.type).join(' '))
  }
})

const { targetId } = await send(ws, 'Target.createTarget', { url: 'about:blank' })
const { sessionId } = await send(ws, 'Target.attachToTarget', { targetId, flatten: true })
await send(ws, 'Runtime.enable', {}, sessionId)
await send(ws, 'Page.enable', {}, sessionId)
await send(ws, 'Page.navigate', { url }, sessionId)
await sleep(4000)

/**
 * 키 하나를 보낸다.
 *
 * 대문자는 **`shift` 를 같이 보내야** 브라우저가 실제 타이핑과 같은 이벤트를
 * 만든다. `key: 'J'` 만 보내고 modifier 를 빼면 실제 키보드에서는 나오지 않는
 * 조합을 시험하는 셈이 된다.
 */
async function press(key) {
  const upper = key.length === 1 && key >= 'A' && key <= 'Z'
  const base = {
    key,
    code: `Key${key.toUpperCase()}`,
    windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0),
    modifiers: upper ? 8 : 0,
  }
  await send(ws, 'Input.dispatchKeyEvent', { type: 'keyDown', text: key, ...base }, sessionId)
  await send(ws, 'Input.dispatchKeyEvent', { type: 'keyUp', ...base }, sessionId)
  await sleep(350)
}

async function state() {
  const r = await send(
    ws,
    'Runtime.evaluate',
    {
      expression: `JSON.stringify({
        activeFile: document.querySelector('.file-item[aria-current="true"]')?.dataset.filePath ?? null,
        files: [...document.querySelectorAll('.file-item')].map(e => e.dataset.filePath),
        stackOpen: !!document.querySelector('.stack'),
        stackView: document.querySelector('.views [aria-selected="true"]')?.textContent ?? null,
        layer: document.querySelector('.layer-title-big')?.textContent?.trim() ?? null,
        readinessOpen: document.querySelector('.readiness-more')?.getAttribute('aria-expanded') ?? null,
        centerFiles: [...document.querySelectorAll('.file-path')].map(e => e.textContent),
      })`,
      returnByValue: true,
    },
    sessionId,
  )
  return JSON.parse(r.result.value)
}

const steps = []
async function step(label, keys) {
  for (const k of keys) await press(k)
  steps.push({ [label]: await state() })
}

await step('처음', [])
await step('H (전체 유지)', ['H'])
await step('L (다음 파일)', ['L'])
await step('L (다음 파일)2', ['L'])
await step('H (이전 파일)', ['H'])
await step('J (다음 레이어)', ['J'])
await step('J (다음 레이어)2', ['J'])
await step('K (이전 레이어)', ['K'])
await step('d (다이어그램)', ['d'])
await step('f (변경으로)', ['f'])
await step('H → 전체로 복귀', ['H'])

console.log(JSON.stringify({ steps, errors }, null, 2))
ws.close()
process.kill(-chrome.pid, 'SIGKILL')
process.exit(errors.length === 0 ? 0 : 1)
