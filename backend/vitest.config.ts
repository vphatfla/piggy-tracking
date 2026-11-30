import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    setupFiles: ['./src/test/setupEnv.ts'],
    globalSetup: ['./src/test/globalSetup.ts'],
    // DB-backed specs are slower than pure unit tests; the default 5s timeout
    // is too tight once a few integration tests share one Postgres instance.
    testTimeout: 15_000,
  },
})
