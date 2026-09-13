import { readdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const root = dirname(fileURLToPath(import.meta.url))
const pkgDir = resolve(root, 'packages')

// 테스트는 dist가 아니라 소스를 본다. 빌드 없이 테스트해도 stale하지 않게.
const alias = Object.fromEntries(
  readdirSync(pkgDir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => [`@veriqo/${e.name}`, resolve(pkgDir, e.name, 'src/index.ts')]),
)

export default defineConfig({
  resolve: { alias },
  test: {
    // 벤치마크 채점 로직도 테스트한다 — 기준선 수치 전부가 그 판정에 기댄다.
    include: ['packages/*/src/**/*.test.ts', 'benchmarks/**/*.test.ts'],
    environment: 'node',
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**/*.ts'],
      exclude: ['**/*.test.ts', '**/index.ts'],
    },
  },
})
