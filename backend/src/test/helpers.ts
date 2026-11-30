import { randomUUID } from 'node:crypto'
import { afterEach } from 'vitest'
import { signAccessToken } from '../auth/tokens.ts'
import { prisma } from '../prisma.ts'

/** A throwaway user for one integration test, with a bearer token minted
 *  directly (no Google OAuth round trip needed in tests) and a `cleanup()`
 *  that deletes it. Deleting a User cascades to Receipt/Transaction/Income/
 *  RecurringTransaction/RefreshToken and, via Category, Budget — see the
 *  referential-behaviour table in backend/CLAUDE.md — so this is enough to
 *  leave no trace of whatever the test created off of it. Each call uses a
 *  unique email, so tests are safe to run concurrently.
 *
 *  **This user has no categories.** A real sign-up creates the seven
 *  DEFAULT_CATEGORIES (src/routes/auth.ts), but that happens in
 *  `POST /api/auth/google`, which this deliberately bypasses — a test that
 *  wants categories creates exactly the ones it asserts on. Tests counting
 *  `GET /api/categories` depend on that, so moving starter categories into
 *  the User create (or a DB default) would break them. */
export async function createTestUser() {
  const user = await prisma.user.create({
    data: {
      firstName: 'Test',
      lastName: 'User',
      email: `test-${randomUUID()}@example.com`,
      googleId: randomUUID(),
    },
  })
  const accessToken = signAccessToken(user.id)
  const cleanup = () => prisma.user.delete({ where: { id: user.id } })
  return { user, accessToken, cleanup }
}

/** Per-test user factory with automatic teardown. Call once at the top of a
 *  `describe`; every user `newUser()` hands out is deleted after each test.
 *
 *  `allSettled` rather than `all`, and the reset in a `finally`: one failed
 *  delete must not strand the rest of the list, because a stale entry carried
 *  into the next test deletes an already-gone user and turns one real failure
 *  into a misleading cascade of P2025s. */
export function useTestUsers() {
  const cleanups: Array<() => Promise<unknown>> = []

  afterEach(async () => {
    try {
      await Promise.allSettled(cleanups.map((cleanup) => cleanup()))
    } finally {
      cleanups.length = 0
    }
  })

  return async function newUser() {
    const { user, accessToken, cleanup } = await createTestUser()
    cleanups.push(cleanup)
    return { user, accessToken, auth: `Bearer ${accessToken}` }
  }
}
