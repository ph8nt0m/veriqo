import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import './styles.css'

/**
 * 엔트리.
 *
 * `StrictMode` 를 켜 둔다 — effect 를 두 번 돌려 구독 누수를 개발 중에 드러낸다.
 * SSE 구독이 정리되지 않으면 데몬에 좌비 구독자가 쌓인다.
 */
const el = document.getElementById('root')
if (el === null) throw new Error('#root 엘리먼트가 없다 — index.html 이 깨졌다')

createRoot(el).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
