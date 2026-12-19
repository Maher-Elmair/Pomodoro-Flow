import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
    // Fails any test that produces console.warn or console.error it did not claim.
    setupFiles: ['tests/setup/console-guard.ts'],
    // Keep file isolation on. Many suites replace module-level singletons (Zustand stores,
    // vi.mock of the Supabase client, a fake localStorage); with `isolate: false` those leak
    // between files and dozens of tests fail.
    isolate: true,
  },
})
