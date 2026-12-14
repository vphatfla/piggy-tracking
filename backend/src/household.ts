import type { Prisma } from './generated/prisma/client.ts'

/** The merge and split that a Share's creation and deletion perform on
 *  Category/Budget rows. Split from `routes/shares.ts` the same way
 *  `invites.ts` and `auth/tokens.ts` are split from theirs: the planning half
 *  is pure and the executing half needs a transaction client, and only the
 *  latter needs a database to test.
 *
 *  Why this exists at all: under a share there is **one** set of categories.
 *  Both members read and write every category in `visibleUserIds`, so two rows
 *  named "Groceries" are two spellings of one thing, and every consumer —
 *  the picker, the budget breakdown, Money Flow — would show both. Merging
 *  once, when the share is created, is what keeps every read afterwards free
 *  of a dedupe pass. */

/** The minimum a category has to carry to be merged. Deliberately not the full
 *  Prisma row: `planMerge` is a pure function over these four fields and
 *  nothing else, so a spec can call it with literals. */
export type MergeableCategory = { id: number; userId: number; name: string; preTax: boolean }

export type CategoryMerge = {
  /** The row that survives, and whose spelling the household keeps. */
  winner: MergeableCategory
  /** The row that is deleted once its spending has been re-pointed. */
  loser: MergeableCategory
}

export type MergePlan = {
  /** Pairs to collapse. */
  merges: CategoryMerge[]
  /** The joiner's categories that have no counterpart and are simply kept —
   *  visible to both members from here on, limits intact. */
  kept: MergeableCategory[]
}

/** Two categories are the same thing when their names match case-insensitively
 *  **and** they sit on the same side of the take-home line. `preTax` is part of
 *  the key, never just the name: one member's net "Retirement" and the other's
 *  pre-tax one are different money, and merging them would file it on the
 *  wrong side — the failure `docs/income.md` exists to prevent. Within one
 *  user the API already forbids that pair; across a share it is reachable. */
const mergeKey = (c: MergeableCategory) => `${c.preTax ? 'pre' : 'net'}:${c.name.toLowerCase()}`

/** Decides what redeeming an invite does to two members' categories, without
 *  touching the database.
 *
 *  `winners` is the invite **sender's** set, and it wins every collision: their
 *  spelling survives and their limits stay. That is a product decision, not a
 *  technical one — see docs/sharing.md — and the joiner is shown exactly this
 *  plan before the share is created, which is why the result is returned
 *  rather than applied straight away.
 *
 *  Pure, total, and idempotent: feeding a merged household back in produces no
 *  further merges, because the losers are gone from `losers` by then. */
export function planMerge(winners: MergeableCategory[], losers: MergeableCategory[]): MergePlan {
  // Built from `winners` rather than iterated per loser, so a household with
  // many categories is one pass each rather than a product of the two.
  const byKey = new Map<string, MergeableCategory>()
  for (const winner of winners) {
    // First wins. A single user cannot hold two names differing only in case
    // (POST and PATCH both compare case-insensitively), but the unique index
    // is byte-exact, so this must not fan out if one ever does.
    if (!byKey.has(mergeKey(winner))) byKey.set(mergeKey(winner), winner)
  }

  const merges: CategoryMerge[] = []
  const kept: MergeableCategory[] = []
  for (const loser of losers) {
    const winner = byKey.get(mergeKey(loser))
    if (winner) merges.push({ winner, loser })
    else kept.push(loser)
  }
  return { merges, kept }
}

/** A budget row, reduced to what a summary needs. `amount` is already the
 *  API's fixed-2dp string, so nothing here touches Decimal. */
export type MergeableBudget = { categoryId: number; month: string; amount: string }

/** What the joiner is shown before they agree to the merge. Names rather than
 *  ids throughout: this is read by a person deciding whether to join, not by
 *  code that will go on to address these rows. */
export type MergeSummary = {
  /** Collapsed into the sender's row of the same name. */
  merged: { name: string; preTax: boolean }[]
  /** Limits the joiner loses, with the sender's limit that replaces each.
   *  `theirs` is null when the sender has no limit on that category at all —
   *  the joiner's cap does not survive either way, and saying so is the point
   *  of showing this list. */
  limitsReplaced: { name: string; yours: string; theirs: string | null }[]
  /** The joiner's categories that have no counterpart, kept as they are. */
  kept: { name: string; preTax: boolean }[]
}

/** The limit *currently in force* per category — the greatest month present,
 *  which is what `GET /api/budgets` would resolve for any later month. Shown
 *  instead of every historical row because that is the number the user
 *  recognises as "my grocery budget". */
function latestByCategory(budgets: MergeableBudget[]): Map<number, string> {
  const latest = new Map<number, { month: string; amount: string }>()
  for (const b of budgets) {
    const seen = latest.get(b.categoryId)
    if (!seen || b.month > seen.month) latest.set(b.categoryId, b)
  }
  return new Map([...latest].map(([id, b]) => [id, b.amount]))
}

/** Turns a plan into the three lists the confirmation screen renders. Pure, and
 *  separate from `planMerge` because it answers a presentation question rather
 *  than a correctness one — `applyMerge` never reads it. */
export function summariseMerge(
  plan: MergePlan,
  winnerBudgets: MergeableBudget[],
  loserBudgets: MergeableBudget[],
): MergeSummary {
  const winnerLimits = latestByCategory(winnerBudgets)
  const loserLimits = latestByCategory(loserBudgets)

  const limitsReplaced: MergeSummary['limitsReplaced'] = []
  for (const { winner, loser } of plan.merges) {
    const yours = loserLimits.get(loser.id)
    // Only the joiner's *own* limits are lost. A merged category the joiner
    // never budgeted costs them nothing, so it is not worth a line.
    if (yours === undefined) continue
    limitsReplaced.push({ name: winner.name, yours, theirs: winnerLimits.get(winner.id) ?? null })
  }

  return {
    // The winner's spelling, because that is the name that survives.
    merged: plan.merges.map(({ winner }) => ({ name: winner.name, preTax: winner.preTax })),
    limitsReplaced,
    kept: plan.kept.map((c) => ({ name: c.name, preTax: c.preTax })),
  }
}

/** Applies a plan. Must run inside the same transaction that creates the Share,
 *  so a failure anywhere leaves neither the share nor a half-merged household.
 *
 *  **The order is load-bearing.** `Transaction.categoryId` and
 *  `RecurringTransaction.categoryId` are `ON DELETE SET NULL`, so deleting a
 *  loser before re-pointing its rows would blank them — turning real spending
 *  into "Uncategorised" and, for a pre-tax row, silently moving it back into
 *  the month's net total. Re-point first, delete last.
 *
 *  The loser's `Budget` rows are deliberately **not** re-pointed. They go with
 *  the category via `ON DELETE CASCADE`, which is what "the sender's limits
 *  win" means in practice — and it is also why nothing here can violate
 *  `@@unique([categoryId, month])`: no budget row ever changes category. */
export async function applyMerge(tx: Prisma.TransactionClient, plan: MergePlan): Promise<void> {
  for (const { winner, loser } of plan.merges) {
    await tx.transaction.updateMany({
      where: { categoryId: loser.id },
      data: { categoryId: winner.id, preTax: winner.preTax },
    })
    await tx.recurringTransaction.updateMany({
      where: { categoryId: loser.id },
      data: { categoryId: winner.id, preTax: winner.preTax },
    })
  }

  // One statement rather than one per pair: the re-points above are all
  // committed by now, so nothing is left pointing at these rows.
  const loserIds = plan.merges.map((m) => m.loser.id)
  if (loserIds.length > 0) await tx.category.deleteMany({ where: { id: { in: loserIds } } })
}

/** Ending a share: give each member their own copy of every household
 *  category, so neither one leaves holding transactions filed under a label
 *  the other owns.
 *
 *  This is the mirror of `applyMerge` and it is **not** optional. While shared,
 *  a member's transactions may point at a category the *other* member created;
 *  once `visibleUserIds` narrows back to one id, those rows would reference a
 *  category outside the owner's scope — present in the database, absent from
 *  every read, and their money missing from the breakdown.
 *
 *  Both members end up with the full set and their limits, which is the
 *  generous reading of a split: nobody loses a category because the other
 *  person happened to create it. Upserted on `(userId, name)`, so running it
 *  twice is a no-op rather than a duplicate-name violation. */
export async function splitHousehold(
  tx: Prisma.TransactionClient,
  memberIds: [number, number],
): Promise<void> {
  const categories = await tx.category.findMany({
    where: { userId: { in: memberIds } },
    include: { budgets: { select: { month: true, amount: true } } },
  })

  for (const source of categories) {
    for (const memberId of memberIds) {
      if (memberId === source.userId) continue

      // `create`-only on conflict: if this member already owns the name, their
      // own row is the one to keep — it is the one their limits hang off.
      const copy = await tx.category.upsert({
        where: { userId_name: { userId: memberId, name: source.name } },
        update: {},
        create: { userId: memberId, name: source.name, preTax: source.preTax },
      })

      // Limits come across too, or a member leaves with categories and no
      // budget at all. Skipped where they already have a row for that month,
      // same "their own wins" rule as the category above.
      for (const budget of source.budgets) {
        await tx.budget.upsert({
          where: { categoryId_month: { categoryId: copy.id, month: budget.month } },
          update: {},
          create: {
            userId: memberId,
            categoryId: copy.id,
            month: budget.month,
            amount: budget.amount,
          },
        })
      }

      // The point of the whole exercise: this member's own spending moves onto
      // the copy they now own. The other member's rows stay where they are.
      await tx.transaction.updateMany({
        where: { userId: memberId, categoryId: source.id },
        data: { categoryId: copy.id },
      })
      await tx.recurringTransaction.updateMany({
        where: { userId: memberId, categoryId: source.id },
        data: { categoryId: copy.id },
      })
    }
  }
}
