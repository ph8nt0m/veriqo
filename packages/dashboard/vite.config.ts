import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

/** 데몬 기본 주소. `veriqo daemon` 이 포트를 옮기면 여기도 맞춰야 한다 */
const DAEMON = 'http://127.0.0.1:7391'

/**
 * 대시보드 빌드 (ADR-0012).
 *
 * 데몬이 `dist/` 를 정적으로 서브한다. **해시 파일명을 쓰지만 sourcemap 은 남긴다** —
 * 로컬 단일 사용자 도구에서 번들 크기보다 디버깅 가능성이 값싸다.
 *
 * `base: './'` 인 이유: 데몬이 어느 경로에 마운트되어도 자산이 깨지지 않아야 한다.
 */
export default defineConfig({
  plugins: [react()],
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: true,
    // 로컬에서만 열리므로 최신 문법을 그대로 낸다. 트랜스파일 비용을 줄인다.
    target: 'es2022',
  },
  server: {
    port: 5173,
    // `pnpm dev:ui` 로 UI 를 고칠 때 API 는 떠 있는 데몬으로 넘긴다.
    // 포트는 `~/.config/veriqo/daemon.json` 의 기본값이다.
    proxy: {
      '/api': {
        target: DAEMON,
        changeOrigin: false,
        /**
         * **`Origin` 을 데몬의 것으로 바꿔 준다.**
         *
         * 브라우저는 same-origin POST 에도 `Origin: http://localhost:5173` 을
         * 붙이고, 데몬의 `checkOrigin` 은 자기 포트만 허용하므로 쓰기가 전부
         * 403 이 된다 — 읽기는 되고 쓰기만 죽어서 프록시 설정만 보면 드러나지
         * 않는다. 데몬 쪽 허용 목록을 넓히면 CSRF 방어가 헐거워지므로,
         * **개발 프록시에서만** 바꾼다.
         */
        configure: (proxy) => {
          proxy.on('proxyReq', (proxyReq) => {
            if (proxyReq.getHeader('origin') !== undefined) {
              proxyReq.setHeader('origin', DAEMON)
            }
          })
        },
      },
    },
  },
})
