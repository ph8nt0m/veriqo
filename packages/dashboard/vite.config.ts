import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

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
    // `pnpm dev` 로 UI 를 고칠 때 API 는 떠 있는 데몬으로 넘긴다.
    // 포트는 `~/.config/veriqo/daemon.json` 의 기본값이다.
    proxy: {
      '/api': { target: 'http://127.0.0.1:7391', changeOrigin: false },
    },
  },
})
