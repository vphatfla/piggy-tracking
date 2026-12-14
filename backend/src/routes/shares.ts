import { Router } from 'express'
import { Prisma } from '../generated/prisma/client.ts'
import { badRequest, HttpError, parseIdParam, requiredCode } from '../http.ts'
import { applyMerge, planMerge, splitHousehold, summariseMerge } from '../household.ts'
import { invalidInvite } from '../invites.ts'
import { authedUserId, requireAuth } from '../middleware/auth.ts'
import { rateLimit } from '../middleware/rateLimit.ts'
import { prisma } from '../prisma.ts'
import { activeShareWhere } from '../sharing.ts'

export const sharesRouter = Router()

sharesRouter.use(requireAuth)

const memberSelect = { id: true, firstName: true, lastName: true, email: true } as const

type Member = { id: number; firstName: string; lastName: string; email: string }

/** Shapes a Share row for a specific caller — `partner` is always *the other
 *  member*, resolved per request rather than read off a fixed column. It has to
 *  be: the pair is stored normalized, so which column a given caller occupies
 *  depends only on which of the two user ids is smaller. */
function serializeShare(
  share: { id: number; userLoId: number },
  callerId: number,
  members: { userLo: Member; userHi: Member },
) {
  return {
    id: share.id,
    partner: share.userLoId === callerId ? members.userHi : members.userLo,
  }
}

const shareMembers = { userLo: { select: memberSelect }, userHi: { select: memberSelect } } as const

// GET /api/shares/me
//
// The caller's share, or null. Backs the Share settings page: no share means
// "show the invite option", a share means "show who it's with".
sharesRouter.get('/me', async (req, res, next) => {
  try {
    const userId = authedUserId(req)
    const share = await prisma.share.findFirst({
      where: activeShareWhere([userId]),
      include: shareMembers,
    })
    res.json(share ? serializeShare(share, userId, share) : null)
  } catch (err) {
    next(err)
  }
})

const HOUR_MS = 60 * 60 * 1000

// Five tries is generous for an 8-digit code a human was just handed, and the
// global cap is about an order of magnitude above any plausible real use of
// this app. Unlike every other limit here, this one is load-bearing: see
// docs/sharing.md and src/middleware/rateLimit.ts.
const redeemLimiter = rateLimit({ perUser: 5, global: 30, windowMs: HOUR_MS })

const alreadyShared = () => new HttpError(409, 'One of you is already sharing with someone else')

/** Finds the live invite a caller is about to preview or redeem, or throws the
 *  same opaque 404 for every reason it might not be usable. Shared by both
 *  routes so neither can drift into a more specific answer: the code space is
 *  only 10^8 wide, and a response that distinguished "unknown" from "expired"
 *  would narrow it. */
async function liveInviteForRedeemer(code: string, userId: number) {
  const invite = await prisma.invite.findFirst({
    where: { code, expiresAt: { gt: new Date() } },
    select: { id: true, creatorId: true },
  })
  if (!invite) throw invalidInvite()
  // Safe to be specific: the caller necessarily holds their own live code, so
  // there is nothing left for them to probe.
  if (invite.creatorId === userId) throw badRequest('That is your own invite code')
  return invite
}

const categoryFields = { id: true, userId: true, name: true, preTax: true } as const

/** Both sides of a prospective household, as `planMerge` and `summariseMerge`
 *  want them. The sender is the winner of every collision. */
async function householdSides(senderId: number, joinerId: number) {
  const [senderCategories, joinerCategories, budgets] = await Promise.all([
    prisma.category.findMany({ where: { userId: senderId }, select: categoryFields }),
    prisma.category.findMany({ where: { userId: joinerId }, select: categoryFields }),
    prisma.budget.findMany({
      where: { userId: { in: [senderId, joinerId] } },
      select: { categoryId: true, month: true, amount: true, userId: true },
    }),
  ])
  const asMergeable = (userId: number) =>
    budgets
      .filter((b) => b.userId === userId)
      .map((b) => ({ categoryId: b.categoryId, month: b.month, amount: b.amount.toFixed(2) }))

  return {
    senderCategories,
    joinerCategories,
    senderBudgets: asMergeable(senderId),
    joinerBudgets: asMergeable(joinerId),
  }
}

// POST /api/shares/preview  { code }
//
// What redeeming this code would do, without doing it. Joining now rewrites
// data — same-named categories are merged into the sender's and the joiner's
// limits on them are discarded — so the joiner is shown that first and
// confirms. Nothing here writes, and in particular **the invite is not
// consumed**: previewing twice, or previewing and then deciding against it,
// must leave the code exactly as it was.
//
// **Mounted on the same limiter instance as redeeming, deliberately.** A
// separate `rateLimit()` call would give this route its own independent
// budget, doubling the attempts available against an 8-digit code and breaking
// the arithmetic docs/sharing.md relies on. It answers with the identical
// opaque 404 for the same reason.
sharesRouter.post('/preview', redeemLimiter, async (req, res, next) => {
  try {
    const userId = authedUserId(req)
    const code = requiredCode(req.body, 'code')
    if (await prisma.share.findFirst({ where: activeShareWhere([userId]) })) throw alreadyShared()

    const invite = await liveInviteForRedeemer(code, userId)
    const sender = await prisma.user.findUniqueOrThrow({
      where: { id: invite.creatorId },
      select: memberSelect,
    })
    const sides = await householdSides(invite.creatorId, userId)
    const plan = planMerge(sides.senderCategories, sides.joinerCategories)

    res.json({
      partner: sender,
      ...summariseMerge(plan, sides.senderBudgets, sides.joinerBudgets),
    })
  } catch (err) {
    next(err)
  }
})

// POST /api/shares  { code }
//
// Redeems a household invite code and makes the share live. **This is the only
// way a Share is ever created.** It replaced a `{ partnerEmail }` form that
// created one immediately — no consent from the other person at all, and a 404
// on an unknown address that made it an email-enumeration oracle. Both of those
// are why it is gone, and being the sole creation path is what lets the claim
// below actually enforce one-active-share-per-user.
//
// Rate-limited, and that limiter is a security control rather than a courtesy:
// an 8-digit code is only 10^8 wide.
sharesRouter.post('/', redeemLimiter, async (req, res, next) => {
  try {
    const userId = authedUserId(req)
    const code = requiredCode(req.body, 'code')

    // Before the code is even looked at, for two reasons. A caller who is
    // already sharing gets a specific message instead of the opaque 404, since
    // their own state leaks nothing about anyone else's code — and a wrong
    // guess from such a caller never touches, let alone consumes, a real
    // invite. The claim inside the transaction is what makes it race-free;
    // this copy is purely about which error comes back.
    if (await prisma.share.findFirst({ where: activeShareWhere([userId]) })) throw alreadyShared()

    const invite = await liveInviteForRedeemer(code, userId)
    // Read before the transaction opens: these are the rows `planMerge` needs,
    // and holding the plan's inputs outside keeps the write transaction short.
    // A category created by either member in the gap is simply not merged —
    // it lands as an ordinary duplicate the household can rename, which is a
    // far better failure than a long-running transaction.
    const sides = await householdSides(invite.creatorId, userId)
    const plan = planMerge(sides.senderCategories, sides.joinerCategories)

    const share = await prisma.$transaction(async (tx) => {
      // Single-use, as an atomic conditional delete rather than a
      // read-then-write — the same shape as consuming a refresh token, for the
      // same reason: the same code submitted twice at the same instant loses
      // the race here instead of producing two shares.
      const { count } = await tx.invite.deleteMany({ where: { id: invite.id } })
      if (count === 0) throw invalidInvite()

      // Normalized on the way in, which is what makes @@unique([userLoId,
      // userHiId]) mean "these two share at most once" rather than catching
      // only one of the two orderings. Which member sent the code survives
      // only in the merge below, where the sender's categories win every
      // collision; the row itself keeps no trace of who started it.
      const [userLoId, userHiId] = [invite.creatorId, userId].sort((a, b) => a - b)
      const created = await tx.share.create({
        data: { userLoId, userHiId },
        include: shareMembers,
      })

      // The claim, and the whole reason this route no longer takes an advisory
      // lock. One-active-share-per-user spans two Share columns, so no unique
      // index expresses it and the check has to be a read — but a read over
      // Share rows that do not exist yet matches nothing and therefore locks
      // nothing under READ COMMITTED, which is what Prisma opens an interactive
      // transaction with. Two concurrent redemptions both saw "no conflict".
      //
      // Both User rows, by contrast, always exist. A second redemption blocks
      // on the row lock here, re-evaluates `activeShareId: null` against the
      // newly committed row, stops matching, comes back with count < 2, and
      // rolls the whole thing back. Same updateMany-with-count idiom as every
      // other scoped write in this codebase.
      const claimed = await tx.user.updateMany({
        where: { id: { in: [invite.creatorId, userId] }, activeShareId: null },
        data: { activeShareId: created.id },
      })
      if (claimed.count !== 2) throw alreadyShared()

      // Inside the same transaction as the claim, so a household is never left
      // half-merged: either both people are sharing one set of categories or
      // neither is sharing at all. This is the step that makes "same name is
      // the same category" true, and the joiner has already seen exactly what
      // it does via POST /preview.
      await applyMerge(tx, plan)

      return created
    })

    res.status(201).json(serializeShare(share, userId, share))
  } catch (err) {
    // A P2002 here is @@unique([userLoId, userHiId]) firing, i.e. the same pair
    // raced. Say what happened: app.ts's conflictingField() would otherwise
    // derive a message from the index name and answer with "A record with that
    // userLoId_userHiId already exists".
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      next(alreadyShared())
      return
    }
    next(err)
  }
})

// DELETE /api/shares/:id
//
// Either member may end it. A real delete, not a soft revoke — deliberately
// unlike RefreshToken, whose `revokedAt` is load-bearing for replay detection.
// Nothing ever read an ended share, and keeping the rows would have forced the
// pair constraint to be a partial index that Prisma cannot declare.
//
// **Ending a share now migrates data**, which earlier versions of this route
// did not have to. While shared there is one set of categories, so a member's
// transactions may be filed under a category the *other* member created. Once
// `visibleUserIds` narrows back to one id those rows would point at a category
// outside the owner's scope — in the database, absent from every read, and
// their money missing from the month. `splitHousehold` gives each member their
// own copy of the whole set, limits included, and re-points their own spending
// onto it. Both people keep every transaction either of them entered.
//
// Deleting the row still releases both members' claims by itself, because
// User.activeShareId is ON DELETE SET NULL — no second write to keep in step.
sharesRouter.delete('/:id', async (req, res, next) => {
  try {
    const userId = authedUserId(req)
    const id = parseIdParam(req.params.id)

    // Read first, because the split needs both member ids and the delete
    // itself reports only a count. The scope is still in the WHERE clause of
    // both statements, so an id alone never reaches somebody else's share.
    const share = await prisma.share.findFirst({ where: { id, ...activeShareWhere([userId]) } })
    if (!share) throw new HttpError(404, `No active share with id ${id}`)

    await prisma.$transaction(async (tx) => {
      await splitHousehold(tx, [share.userLoId, share.userHiId])

      // deleteMany, not delete: the caller's membership belongs in the WHERE
      // clause, or an id alone would let anyone end anyone's share. A count of
      // zero here means it was ended concurrently — roll the split back rather
      // than duplicating a set for a household that is already separated.
      const { count } = await tx.share.deleteMany({
        where: { id, ...activeShareWhere([userId]) },
      })
      if (count === 0) throw new HttpError(404, `No active share with id ${id}`)
    })

    res.status(204).end()
  } catch (err) {
    next(err)
  }
})
