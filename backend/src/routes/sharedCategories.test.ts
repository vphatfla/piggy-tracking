import request from 'supertest'
import { beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../app.ts'
import { resetRateLimits } from '../middleware/rateLimit.ts'
import { prisma } from '../prisma.ts'
import { shareUsers, useTestUsers } from '../test/helpers.ts'

const app = createApp()

/** What two people sharing a household can see and do with categories and
 *  budgets. Every assertion here was previously unreachable: before this
 *  change, reads spanned both members only when `showBothBudgets` was on and
 *  writes never spanned them at all, so a partner's category was read-only and
 *  "switch the budget owner" was the documented way to edit it.
 *
 *  The rule now is the one Transaction already followed — `visibleUserIds` for
 *  reads *and* writes, with one set of categories because redemption merged
 *  them. Income is the single exception and is guarded at the bottom. */
describe('categories and budgets under a share', () => {
  const newUser = useTestUsers()

  beforeEach(() => {
    resetRateLimits()
  })

  /** Two users in a live share, built directly rather than through
   *  invite/redeem — see `shareUsers`. `a` is arbitrary: there is no owner any
   *  more, which is what most of these tests are about. */
  async function household() {
    const a = await newUser()
    const b = await newUser()
    await shareUsers(a.user.id, b.user.id)
    return { a, b }
  }

  const addCategory = (auth: string, name: string, preTax = false) =>
    request(app).post('/api/categories').set('Authorization', auth).send({ name, preTax })

  const listCategories = (auth: string) =>
    request(app).get('/api/categories').set('Authorization', auth)

  it("returns both members' categories to either member", async () => {
    const { a, b } = await household()
    await addCategory(a.auth, 'Groceries')
    await addCategory(b.auth, 'Hobbies')

    for (const member of [a, b]) {
      const res = await listCategories(member.auth)
      expect(res.status).toBe(200)
      expect(res.body.map((c: { name: string }) => c.name)).toEqual(['Groceries', 'Hobbies'])
    }
  })

  it('refuses a duplicate name across the household, case-insensitively', async () => {
    const { a, b } = await household()
    await addCategory(a.auth, 'Groceries')

    // Find-or-create: the partner asking for the same name gets the existing
    // row, not a second one. Without the household-wide lookup each member
    // would own a "Groceries" and every picker would list it twice.
    const res = await addCategory(b.auth, 'groceries')

    expect(res.status).toBe(200)
    expect(res.body.name).toBe('Groceries')
    expect((await listCategories(b.auth)).body).toHaveLength(1)
  })

  it('409s when the name exists on the other side of the pre-tax line', async () => {
    const { a, b } = await household()
    await addCategory(a.auth, 'Retirement', false)

    const res = await addCategory(b.auth, 'Retirement', true)

    expect(res.status).toBe(409)
    expect((await listCategories(b.auth)).body).toHaveLength(1)
  })

  it("lets either member rename the other's category", async () => {
    const { a, b } = await household()
    const created = await addCategory(a.auth, 'Groceries')

    const res = await request(app)
      .patch(`/api/categories/${created.body.id}`)
      .set('Authorization', b.auth)
      .send({ name: 'Food' })

    expect(res.status).toBe(200)
    expect(res.body.name).toBe('Food')
    expect((await listCategories(a.auth)).body[0].name).toBe('Food')
  })

  it('refuses a rename that collides with the partner’s category', async () => {
    const { a, b } = await household()
    await addCategory(a.auth, 'Groceries')
    const hobbies = await addCategory(b.auth, 'Hobbies')

    const res = await request(app)
      .patch(`/api/categories/${hobbies.body.id}`)
      .set('Authorization', b.auth)
      .send({ name: 'groceries' })

    expect(res.status).toBe(409)
  })

  it("lets either member delete the other's category", async () => {
    const { a, b } = await household()
    const created = await addCategory(a.auth, 'Groceries')

    const res = await request(app)
      .delete(`/api/categories/${created.body.id}`)
      .set('Authorization', b.auth)

    expect(res.status).toBe(204)
    expect((await listCategories(a.auth)).body).toEqual([])
  })

  it("lets a member file a transaction under the partner's category", async () => {
    const { a, b } = await household()
    const created = await addCategory(a.auth, 'Groceries')

    const res = await request(app)
      .post('/api/transactions')
      .set('Authorization', b.auth)
      .send({
        merchantName: 'Trader Joe\'s',
        amount: '48.75',
        date: '2026-03-05',
        categoryId: created.body.id,
      })

    expect(res.status).toBe(201)
    expect(res.body.category).toBe('Groceries')
  })

  describe('limits', () => {
    const putLimit = (auth: string, categoryId: number, month: string, amount: string) =>
      request(app)
        .put('/api/budgets')
        .set('Authorization', auth)
        .send({ categoryId, month, amount })

    it('lets either member set a limit on any household category', async () => {
      const { a, b } = await household()
      const created = await addCategory(a.auth, 'Groceries')

      const res = await putLimit(b.auth, created.body.id, '2026-03', '400.00')

      expect(res.status).toBe(200)
      expect(res.body).toMatchObject({ amount: '400.00', month: '2026-03', inherited: false })
    })

    it('keeps one limit per category-month however many members write it', async () => {
      const { a, b } = await household()
      const created = await addCategory(a.auth, 'Groceries')

      // The old key was (userId, categoryId, month), so these two writes
      // produced one row each and the inheritance lookup picked between them
      // arbitrarily. @@unique([categoryId, month]) is what makes this one row.
      await putLimit(a.auth, created.body.id, '2026-03', '400.00')
      await putLimit(b.auth, created.body.id, '2026-03', '250.00')

      for (const member of [a, b]) {
        const res = await request(app)
          .get('/api/budgets?month=2026-03')
          .set('Authorization', member.auth)
        expect(res.body).toHaveLength(1)
        expect(res.body[0].amount).toBe('250.00')
      }
    })

    it("stores a limit under the category's owner, whoever wrote it", async () => {
      const { a, b } = await household()
      const created = await addCategory(a.auth, 'Groceries')

      await putLimit(b.auth, created.body.id, '2026-03', '400.00')

      // An invariant rather than a visible behaviour, so it is asserted
      // directly. `Budget.userId` must equal the category's owner: GET filters
      // on `userId IN visibleUserIds`, so a row written under the *caller*
      // still reads fine while the share lasts and then goes invisible to the
      // category's owner the moment it ends. The split spec covers that
      // consequence; this pins the cause.
      const row = await prisma.budget.findFirstOrThrow({
        where: { categoryId: created.body.id, month: '2026-03' },
      })
      expect(row.userId).toBe(a.user.id)
    })

    it('inherits a limit forward across the household', async () => {
      const { a, b } = await household()
      const created = await addCategory(a.auth, 'Groceries')
      await putLimit(a.auth, created.body.id, '2026-01', '400.00')

      const res = await request(app)
        .get('/api/budgets?month=2026-06')
        .set('Authorization', b.auth)

      expect(res.body).toEqual([
        { categoryId: created.body.id, amount: '400.00', month: '2026-01', inherited: true },
      ])
    })

    it('reports that the household has budgets to either member', async () => {
      const { a, b } = await household()
      const created = await addCategory(a.auth, 'Groceries')
      await putLimit(a.auth, created.body.id, '2026-01', '400.00')

      const res = await request(app).get('/api/budgets/exists').set('Authorization', b.auth)

      expect(res.body).toEqual({ exists: true })
    })

    it('still refuses a limit on a pre-tax category', async () => {
      const { a, b } = await household()
      const created = await addCategory(a.auth, 'Pre-tax Retirement', true)

      const res = await putLimit(b.auth, created.body.id, '2026-03', '500.00')

      expect(res.status).toBe(400)
    })

    it("lets either member delete the other's limit", async () => {
      const { a, b } = await household()
      const created = await addCategory(a.auth, 'Groceries')
      await putLimit(a.auth, created.body.id, '2026-03', '400.00')

      const res = await request(app)
        .delete(`/api/budgets/${created.body.id}?month=2026-03`)
        .set('Authorization', b.auth)

      expect(res.status).toBe(204)
    })
  })

  describe('what a share still does NOT merge', () => {
    it('keeps income visible but not editable by a partner', async () => {
      const { a, b } = await household()
      const income = await request(app)
        .post('/api/incomes')
        .set('Authorization', a.auth)
        .send({ source: 'Salary', amount: '3000.00', type: 'ONE_TIME', month: '2026-03' })
      expect(income.status).toBe(201)

      // Visible to the partner — a household total needs both sides.
      const listed = await request(app)
        .get('/api/incomes?month=2026-03')
        .set('Authorization', b.auth)
      expect(listed.body).toHaveLength(1)

      // But not editable. This is the one place the sharing rules still differ
      // per model, so it is worth a guard against "scope everything the same".
      const patched = await request(app)
        .patch(`/api/incomes/${income.body.id}`)
        .set('Authorization', b.auth)
        .send({ amount: '1.00' })
      expect(patched.status).toBe(404)

      const deleted = await request(app)
        .delete(`/api/incomes/${income.body.id}`)
        .set('Authorization', b.auth)
      expect(deleted.status).toBe(404)
    })

    it('still pools transactions and lets either member edit them', async () => {
      const { a, b } = await household()
      const created = await addCategory(a.auth, 'Groceries')
      const txn = await request(app)
        .post('/api/transactions')
        .set('Authorization', a.auth)
        .send({
          merchantName: 'Trader Joe\'s',
          amount: '48.75',
          date: '2026-03-05',
          categoryId: created.body.id,
        })

      const patched = await request(app)
        .patch(`/api/transactions/${txn.body.id}`)
        .set('Authorization', b.auth)
        .send({ amount: '50.00' })

      expect(patched.status).toBe(200)
      expect(patched.body.amount).toBe('50.00')
    })
  })

  it('stops showing the partner’s categories to a user who is not sharing', async () => {
    const { a } = await household()
    await addCategory(a.auth, 'Groceries')
    const stranger = await newUser()

    expect((await listCategories(stranger.auth)).body).toEqual([])
  })
})
