import { randomUUID } from 'node:crypto'
import { signAccessToken } from '../auth/tokens.ts'
import { prisma } from '../prisma.ts'

/** A throwaway user for one integration test, with a bearer token minted
 *  directly (no Google OAuth round trip needed in tests) and a `cleanup()`
 *  that deletes it. Deleting a User cascades to Receipt/Transaction/Income/
 *  RefreshToken and, via Category, Budget — see the referential-behaviour
 *  table in backend/CLAUDE.md — so this is enough to leave no trace of
 *  whatever the test created off of it. Each call uses a unique email, so
 *  tests are safe to run concurrently. */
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
