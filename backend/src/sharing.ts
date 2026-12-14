import { prisma } from './prisma.ts'

/** "Any of these users is in a share." Written as the predicate rather than as
 *  a query so the same clause runs against the plain client and inside a
 *  transaction without threading a client type through. Covered by
 *  `@@unique([userLoId, userHiId])` for the first half and
 *  `@@index([userHiId])` for the second.
 *
 *  Both columns have to be checked because the pair is stored normalized —
 *  neither column means anything on its own, so "is this user sharing" is
 *  always a two-column question.
 *
 *  Read-only, and **not** how the one-share-per-user rule is enforced. A read
 *  over rows that do not exist yet locks nothing, so two concurrent
 *  redemptions would both pass it. Enforcement lives on `User.activeShareId`,
 *  which `POST /api/shares` claims with a conditional UPDATE against rows that
 *  always exist. This predicate answers "are they sharing right now", and
 *  decides which error a caller gets. */
export const activeShareWhere = (userIds: number[]) => ({
  OR: userIds.flatMap((id) => [{ userLoId: id }, { userHiId: id }]),
})

/** The caller's share, or null. A row's mere existence means the share is
 *  live: the pending state lives in `Invite`, and ending a share deletes the
 *  row rather than flagging it. See schema.prisma. */
export async function activeShare(userId: number) {
  return prisma.share.findFirst({
    where: { OR: [{ userLoId: userId }, { userHiId: userId }] },
  })
}

/** Which user ids a caller's queries should include. Unshared, that is just
 *  themself; under an active share, both members.
 *
 *  **This is the only sharing resolver.** It used to be one of three: Category
 *  and Budget resolved through a `budgetOwnerUserId` whose rows were canonical
 *  for both members, with reads optionally widened to both and writes never
 *  widened at all. That asymmetry was the whole source of the feature's
 *  complexity — owner labels, read-only rows in the budget editor, a
 *  three-way "whose budgets are shown" setting — and it is gone. Categories
 *  are merged when the share is created (`src/household.ts`), so one name is
 *  one row and there is nothing left to disambiguate.
 *
 *  Income is the one remaining exception, and it is a narrowing rather than a
 *  widening: its writes check `authedUserId` directly, so a partner sees an
 *  income row but can never edit it. See `routes/incomes.ts`.
 *
 *  Deliberately returns ids for an `IN` filter rather than resolving rows
 *  itself, so every call site stays a single indexed query. */
export async function visibleUserIds(userId: number): Promise<number[]> {
  const share = await activeShare(userId)
  if (!share) return [userId]
  return [share.userLoId, share.userHiId]
}
