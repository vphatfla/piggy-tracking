// Shared by setupEnv.ts (redirects the app's own `prisma` singleton) and
// globalSetup.ts (migrates this same URL before the suite runs). A separate
// schema on the dev Postgres instance, not a separate service — see
// backend/CLAUDE.md's Testing section.
export const DEFAULT_TEST_DATABASE_URL =
  'postgresql://piggy:piggy_dev_password@localhost:5432/piggy?schema=test'

export function resolveTestDatabaseUrl(): string {
  return process.env.TEST_DATABASE_URL ?? DEFAULT_TEST_DATABASE_URL
}
