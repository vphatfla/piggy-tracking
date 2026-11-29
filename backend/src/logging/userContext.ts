import { prisma } from '../prisma.ts'
import { currentLogContext } from './context.ts'

// There is no route that edits a user's email today, so a forever-cache needs
// no invalidation. Warms up after each user's first request of the process's
// lifetime — at this app's scale (one household) that's effectively instant.
const emailByUserId = new Map<number, string>()

/** Called by requireAuth once a token is verified, so every subsequent log
 *  line for this request carries who made it. Left outside requireAuth's
 *  token-verification try/catch — a DB hiccup here must surface as a 500,
 *  not get reported to the client as "invalid token". */
export async function attachUserToLogContext(userId: number): Promise<void> {
  let email = emailByUserId.get(userId)
  if (email === undefined) {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } })
    email = user?.email ?? 'unknown'
    emailByUserId.set(userId, email)
  }
  const ctx = currentLogContext()
  if (ctx) {
    ctx.userId = userId
    ctx.email = email
  }
}
