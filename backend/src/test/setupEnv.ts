import { config } from 'dotenv'
import { afterAll } from 'vitest'
import { resolveTestDatabaseUrl } from './testDatabaseUrl.ts'

// Same lookup as src/env.ts / prisma7.config.ts, so a TEST_DATABASE_URL set in
// .env is picked up the same way DATABASE_URL is for a normal run.
config({ path: ['.env', '../.env'], quiet: true })

// Runs before any test file's imports resolve, which is what lets this
// redirect the app's own `prisma` singleton (src/prisma.ts) and env.ts's
// module-level reads to the test schema with zero production code changes.
// dotenv's config() above never overrides an already-set process.env value,
// so these assignments win over whatever .env has for the real app.
process.env.DATABASE_URL = resolveTestDatabaseUrl()
process.env.GOOGLE_CLIENT_ID ??= '000000000000-test.apps.googleusercontent.com'
process.env.JWT_ACCESS_SECRET ??= 'test-only-access-secret'
process.env.JWT_REFRESH_SECRET ??= 'test-only-refresh-secret'
// pino-http's access-log line otherwise prints for every Supertest request.
// Also keeps test traffic out of backend/logs/ — pino writes to a file as well
// as stdout, and that file is what an agent greps. (logger.ts's retention sweep
// still runs on import, which can delete rotated logs older than
// LOG_RETENTION_DAYS; it is non-recursive, so fetched logs under
// backend/logs/remote/ are untouched.)
process.env.LOG_LEVEL ??= 'silent'

// Closes the pg pool this worker opened. Vitest tears workers down anyway, but
// an unclosed pool surfaces as slow teardown — or a hung CI job — once enough
// files each hold one. Registered here so every test file inherits it, since
// this is the `setupFiles` entry.
afterAll(async () => {
  const { prisma } = await import('../prisma.ts')
  await prisma.$disconnect()
})
