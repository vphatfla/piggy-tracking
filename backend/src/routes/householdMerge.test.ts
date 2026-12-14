import request from 'supertest'
import { beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../app.ts'
import { resetRateLimits } from '../middleware/rateLimit.ts'
import { prisma } from '../prisma.ts'
import { useTestUsers } from '../test/helpers.ts'

const app = createApp()

/** The two data migrations a share performs: merging duplicate categories when
 *  a code is redeemed, and duplicating the set back out when the share ends.
 *
 *  These go through the real invite/redeem flow rather than `shareUsers`,
 *  because the merge *is* what redemption does. The limiter allows 5
 *  redemptions per user and 30 globally per hour and its counters are
 *  module-level, so `resetRateLimits()` in `beforeEach` is what keeps a full
 *  run from answering 429 partway through — see that function's comment. */
describe('household merge and split', () => {
  const newUser = useTestUsers()

  beforeEach(() => {
    resetRateLimits()
  })

  const addCategory = (auth: string, name: string, preTax = false) =>
    request(app).post('/api/categories').set('Authorization', auth).send({ name, preTax })

  const addTransaction = (auth: string, categoryId: number, amount: string, date = '2026-03-05') =>
    request(app)
      .post('/api/transactions')
      .set('Authorization', auth)
      .send({ merchantName: 'Trader Joe\'s', amount, date, categoryId })

  const putLimit = (auth: string, categoryId: number, month: string, amount: string) =>
    request(app).put('/api/budgets').set('Authorization', auth).send({ categoryId, month, amount })

  const listCategories = (auth: string) =>
    request(app).get('/api/categories').set('Authorization', auth)

  /** Everything either member can see for a range wide enough to hold the whole
   *  fixture. Used to assert money conservation across a merge and a split. */
  async function totalCents(auth: string) {
    const res = await request(app)
      .get('/api/transactions?from=2020-01-01&to=2030-12-31')
      .set('Authorization', auth)
    return res.body.reduce(
      (sum: number, t: { amount: string }) => sum + Math.round(Number(t.amount) * 100),
      0,
    )
  }

  /** Mints a code as `sender` and redeems it as `joiner`, which is the only way
   *  a Share is ever created. */
  async function redeem(sender: { auth: string }, joiner: { auth: string }) {
    const invite = await request(app).post('/api/invites').set('Authorization', sender.auth)
    expect(invite.status).toBe(201)
    const res = await request(app)
      .post('/api/shares')
      .set('Authorization', joiner.auth)
      .send({ code: invite.body.code })
    expect(res.status).toBe(201)
    return res.body as { id: number }
  }

  describe('merging on redemption', () => {
    it("re-points the joiner's spending onto the sender's category and loses nothing", async () => {
      const sender = await newUser()
      const joiner = await newUser()
      const theirs = await addCategory(sender.auth, 'Groceries')
      const mine = await addCategory(joiner.auth, 'groceries')
      await addTransaction(sender.auth, theirs.body.id, '40.00')
      await addTransaction(joiner.auth, mine.body.id, '25.50')

      const before = (await totalCents(sender.auth)) + (await totalCents(joiner.auth))
      await redeem(sender, joiner)

      // One category, the sender's spelling, and both transactions under it.
      const categories = (await listCategories(joiner.auth)).body
      expect(categories).toHaveLength(1)
      expect(categories[0].name).toBe('Groceries')
      expect(categories[0].id).toBe(theirs.body.id)

      const listed = await request(app)
        .get('/api/transactions?from=2020-01-01&to=2030-12-31')
        .set('Authorization', joiner.auth)
      expect(listed.body).toHaveLength(2)
      expect(listed.body.every((t: { category: string }) => t.category === 'Groceries')).toBe(true)

      // The whole point: a label changed, no money did.
      expect(await totalCents(joiner.auth)).toBe(before)
    })

    it("discards the joiner's limits and keeps the sender's, in every month", async () => {
      const sender = await newUser()
      const joiner = await newUser()
      const theirs = await addCategory(sender.auth, 'Groceries')
      const mine = await addCategory(joiner.auth, 'Groceries')
      await putLimit(sender.auth, theirs.body.id, '2026-01', '400.00')
      await putLimit(joiner.auth, mine.body.id, '2026-01', '300.00')
      await putLimit(joiner.auth, mine.body.id, '2026-02', '310.00')

      await redeem(sender, joiner)

      for (const month of ['2026-01', '2026-02', '2026-06']) {
        const res = await request(app)
          .get(`/api/budgets?month=${month}`)
          .set('Authorization', joiner.auth)
        expect(res.body).toHaveLength(1)
        expect(res.body[0].amount).toBe('400.00')
        expect(res.body[0].categoryId).toBe(theirs.body.id)
      }
    })

    it('keeps a category only the joiner has, with its limit', async () => {
      const sender = await newUser()
      const joiner = await newUser()
      await addCategory(sender.auth, 'Groceries')
      const hobbies = await addCategory(joiner.auth, 'Hobbies')
      await putLimit(joiner.auth, hobbies.body.id, '2026-01', '75.00')

      await redeem(sender, joiner)

      const names = (await listCategories(sender.auth)).body.map((c: { name: string }) => c.name)
      expect(names).toEqual(['Groceries', 'Hobbies'])

      const budgets = await request(app)
        .get('/api/budgets?month=2026-01')
        .set('Authorization', sender.auth)
      expect(budgets.body).toContainEqual({
        categoryId: hobbies.body.id,
        amount: '75.00',
        month: '2026-01',
        inherited: false,
      })
    })

    it('does not merge the same name across the pre-tax line', async () => {
      const sender = await newUser()
      const joiner = await newUser()
      await addCategory(sender.auth, 'Retirement', false)
      await addCategory(joiner.auth, 'Retirement', true)

      await redeem(sender, joiner)

      // Both survive: they are different money. This is the one duplicate the
      // household is allowed to see, and renaming is how a user resolves it.
      const categories = (await listCategories(joiner.auth)).body
      expect(categories).toHaveLength(2)
      expect(categories.map((c: { preTax: boolean }) => c.preTax).sort()).toEqual([false, true])
    })

    it('keeps a merged transaction’s preTax flag agreeing with its new category', async () => {
      const sender = await newUser()
      const joiner = await newUser()
      const theirs = await addCategory(sender.auth, 'Pre-tax Retirement', true)
      const mine = await addCategory(joiner.auth, 'Pre-tax Retirement', true)
      const txn = await addTransaction(joiner.auth, mine.body.id, '500.00')
      expect(txn.body.preTax).toBe(true)

      await redeem(sender, joiner)

      const row = await prisma.transaction.findUniqueOrThrow({ where: { id: txn.body.id } })
      expect(row.categoryId).toBe(theirs.body.id)
      // A row whose flag disagreed with its category would be counted on the
      // wrong side of every net total — the invariant docs/income.md protects.
      expect(row.preTax).toBe(true)
    })

    it('re-points a recurring template as well as its generated occurrences', async () => {
      const sender = await newUser()
      const joiner = await newUser()
      const theirs = await addCategory(sender.auth, 'Rent')
      const mine = await addCategory(joiner.auth, 'Rent')
      const series = await request(app)
        .post('/api/recurring-transactions')
        .set('Authorization', joiner.auth)
        .send({
          merchantName: 'Landlord',
          amount: '1200.00',
          date: '2026-03-01',
          categoryId: mine.body.id,
        })
      expect(series.status).toBe(201)

      await redeem(sender, joiner)

      const template = await prisma.recurringTransaction.findUniqueOrThrow({
        where: { id: series.body.series.id },
      })
      expect(template.categoryId).toBe(theirs.body.id)
      const occurrence = await prisma.transaction.findUniqueOrThrow({
        where: { id: series.body.transaction.id },
      })
      expect(occurrence.categoryId).toBe(theirs.body.id)
    })

    it('leaves nothing to merge when neither side has duplicates', async () => {
      const sender = await newUser()
      const joiner = await newUser()
      await addCategory(sender.auth, 'Groceries')
      await addCategory(joiner.auth, 'Hobbies')

      await redeem(sender, joiner)

      expect((await listCategories(joiner.auth)).body).toHaveLength(2)
    })
  })

  describe('splitting when the share ends', () => {
    /** A household with one merged category, both members' money on it, and a
     *  limit — the state a split has to take apart without losing anything. */
    async function mergedHousehold() {
      const sender = await newUser()
      const joiner = await newUser()
      const theirs = await addCategory(sender.auth, 'Groceries')
      const mine = await addCategory(joiner.auth, 'Groceries')
      await addTransaction(sender.auth, theirs.body.id, '40.00')
      await addTransaction(joiner.auth, mine.body.id, '25.50')
      await putLimit(sender.auth, theirs.body.id, '2026-01', '400.00')
      const share = await redeem(sender, joiner)
      return { sender, joiner, share, categoryId: theirs.body.id as number }
    }

    const endShare = (auth: string, id: number) =>
      request(app).delete(`/api/shares/${id}`).set('Authorization', auth)

    it('leaves both members with the category, their own money, and the limit', async () => {
      const { sender, joiner, share } = await mergedHousehold()

      expect((await endShare(joiner.auth, share.id)).status).toBe(204)

      for (const member of [sender, joiner]) {
        const categories = (await listCategories(member.auth)).body
        expect(categories).toHaveLength(1)
        expect(categories[0].name).toBe('Groceries')

        // Each member's own rows, filed under the copy they now own.
        const listed = await request(app)
          .get('/api/transactions?from=2020-01-01&to=2030-12-31')
          .set('Authorization', member.auth)
        expect(listed.body).toHaveLength(1)
        expect(listed.body[0].category).toBe('Groceries')
        expect(listed.body[0].categoryId).toBe(categories[0].id)

        const budgets = await request(app)
          .get('/api/budgets?month=2026-01')
          .set('Authorization', member.auth)
        expect(budgets.body).toHaveLength(1)
        expect(budgets.body[0].amount).toBe('400.00')
      }
    })

    it("keeps a partner-written limit visible to the category's owner afterwards", async () => {
      const sender = await newUser()
      const joiner = await newUser()
      const theirs = await addCategory(sender.auth, 'Groceries')
      const share = await redeem(sender, joiner)
      // Written by the member who does *not* own the category row.
      await putLimit(joiner.auth, theirs.body.id, '2026-01', '400.00')

      await endShare(joiner.auth, share.id)

      // Both must still see it. A limit stored under the writer rather than
      // the category's owner reads fine while shared and then disappears from
      // the owner's view here, with no error anywhere.
      for (const member of [sender, joiner]) {
        const res = await request(app)
          .get('/api/budgets?month=2026-01')
          .set('Authorization', member.auth)
        expect(res.body).toHaveLength(1)
        expect(res.body[0].amount).toBe('400.00')
      }
    })

    it('never leaves a transaction uncategorised', async () => {
      const { sender, joiner, share } = await mergedHousehold()

      await endShare(sender.auth, share.id)

      // The failure this guards is silent: a row pointing at a category
      // outside its owner's scope is present in the database, absent from
      // every read, and its money missing from the month's total.
      for (const member of [sender, joiner]) {
        const listed = await request(app)
          .get('/api/transactions?from=2020-01-01&to=2030-12-31')
          .set('Authorization', member.auth)
        expect(listed.body.every((t: { categoryId: number | null }) => t.categoryId !== null)).toBe(
          true,
        )
      }
    })

    it('conserves every cent across a merge and the split after it', async () => {
      const sender = await newUser()
      const joiner = await newUser()
      const theirs = await addCategory(sender.auth, 'Groceries')
      const mine = await addCategory(joiner.auth, 'Groceries')
      await addTransaction(sender.auth, theirs.body.id, '40.00')
      await addTransaction(joiner.auth, mine.body.id, '25.50')
      const before = (await totalCents(sender.auth)) + (await totalCents(joiner.auth))

      const share = await redeem(sender, joiner)
      await endShare(joiner.auth, share.id)

      const after = (await totalCents(sender.auth)) + (await totalCents(joiner.auth))
      expect(after).toBe(before)
      expect(after).toBe(6550)
    })

    it('stops pooling once the share has ended', async () => {
      const { sender, joiner, share } = await mergedHousehold()

      await endShare(joiner.auth, share.id)

      // Each member sees only their own row now, and neither can reach the
      // other's category by id.
      const senderCategoryId = (await listCategories(sender.auth)).body[0].id
      const res = await request(app)
        .patch(`/api/categories/${senderCategoryId}`)
        .set('Authorization', joiner.auth)
        .send({ name: 'Food' })
      expect(res.status).toBe(404)
    })

    it('survives a share, split and re-share round trip', async () => {
      const { sender, joiner, share } = await mergedHousehold()
      await endShare(joiner.auth, share.id)

      // Both now hold "Groceries", so re-sharing has a duplicate to merge
      // again. This is the case that would break if the split left the two
      // sets in a state the merge cannot read.
      await redeem(sender, joiner)

      const categories = (await listCategories(joiner.auth)).body
      expect(categories).toHaveLength(1)
      expect(await totalCents(joiner.auth)).toBe(6550)
    })
  })
})
