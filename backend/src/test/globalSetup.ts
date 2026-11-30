import { execSync } from 'node:child_process'
import { config } from 'dotenv'
import { resolveTestDatabaseUrl } from './testDatabaseUrl.ts'

config({ path: ['.env', '../.env'], quiet: true })

// Runs once before the whole suite, in its own process — applies pending
// migrations to the test schema so a fresh schema (or one behind on
// migrations) doesn't fail every integration test with a confusing "table
// does not exist" instead of one clear message here.
export default function setup(): void {
  execSync('npx prisma migrate deploy', {
    env: { ...process.env, DATABASE_URL: resolveTestDatabaseUrl() },
    stdio: 'inherit',
  })
}
