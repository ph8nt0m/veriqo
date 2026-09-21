import { readdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const root = dirname(fileURLToPath(import.meta.url))
const pkgDir = resolve(root, 'packages')

/**
 * 테스트는 dist가 아니라 소스를 본다. 빌드 없이 테스트해도 stale하지 않게.
 *
 * **서브패스 export 는 따로 적어야 한다.** vite 의 문자열 alias 는 접두
 * 매칭이라 `@veriqo/core/diff-view` 가 `.../src/index.ts/diff-view` 로 풀린다.
 * 배럴보다 **먼저** 와야 한다 — 뒤에 두면 배럴 규칙이 먼저 먹는다.
 */
const subpaths: Record<string, string> = {
  // 브라우저에서 쓰는 순수 모듈. 배럴은 node 내장을 끌고 온다.
  '@veriqo/core/diff-view': resolve(pkgDir, 'core', 'src/diff/view.ts'),
}

const alias = {
  ...subpaths,
  ...Object.fromEntries(
    readdirSync(pkgDir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => [`@veriqo/${e.name}`, resolve(pkgDir, e.name, 'src/index.ts')]),
  ),
}

export default defineConfig({
  resolve: { alias },
  test: {
    // 벤치마크 채점 로직도 테스트한다 — 기준선 수치 전부가 그 판정에 기댄다.
    // `.tsx` 도 본다 — 대시보드 컴포넌트를 `react-dom/server` 로 렌더해
    // 런타임 크래시를 브라우저 없이 잡는다.
    include: [
      'packages/*/src/**/*.test.ts',
      'packages/*/src/**/*.test.tsx',
      'benchmarks/**/*.test.ts',
    ],
    environment: 'node',
    /**
     * 기본 5초는 이 스위트에 맞지 않는다.
     *
     * 여기 테스트의 상당수는 **실제 프로세스를 띄운다** — 가짜 `claude`·`devin`·`gh`,
     * git 저장소, 데몬. 전체를 병렬로 돌리면 그 기동이 5초를 넘기고, 기능은 멀쩡한데
     * 시간 초과로 빨갛게 된다. 실제로 매 실행마다 다른 테스트가 무작위로 떨어졌고,
     * 그 소음이 **진짜 실패를 가렸다** (2026-09-21~22).
     *
     * 테스트가 오래 걸리는 것을 허용하는 것이 아니라, **부하에 흔들리지 않게** 한다.
     */
    testTimeout: 30_000,
    hookTimeout: 30_000,
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**/*.ts'],
      exclude: ['**/*.test.ts', '**/index.ts'],
    },
  },
})
