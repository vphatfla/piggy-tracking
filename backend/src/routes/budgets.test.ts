import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { createApp } from '../app.ts'
import { useTestUsers } from '../test/helpers.ts'

const app = createApp()

// Budget limits are per-category, per-month rows that **inherit forward**: the
// limit in force for month M is the row with the greatest `month <= M`. This is
// a table rather than a column on Category specifically so a past month keeps
// the number it was actually judged against. docs/budgets.md is the design
// record and says to read it before changing the model — these tests are what
// make that change safe to make.
describe('budgets routes', () => {
  const newUser = useTestUsers()

  async function setup() {
    const { auth } = await newUser()
    const groceries = await request(app).post('/api/categories').set('Authorization', auth).send({ name: 'Groceries' })
    return { auth, groceries: groceries.body.id as number }
  }

  const put = (auth: string, categoryId: number, month: string, amount: string) =>
    request(app).put('/api/budgets').set('Authorization', auth).send({ categoryId, month, amount })

  const get = (auth: string, month: string) =>
    request(app).get('/api/budgets').query({ month }).set('Authorization', auth)

  it('returns a limit set for the month asked about as not inherited', async () => {
    const { auth, groceries } = await setup()
    await put(auth, groceries, '2026-03', '300.00')

    const res = await get(auth, '2026-03')
    expect(res.status).toBe(200)
    expect(res.body).toEqual([{ categoryId: groceries, amount: '300.00', month: '2026-03', inherited: false }])
  })

  it('inherits an earlier limit forward, reporting the month it was set for', async () => {
    const { auth, groceries } = await setup()
    await put(auth, groceries, '2026-03', '300.00')

    const res = await get(auth, '2026-07')
    // `month` is the month the limit was SET for, not the month asked about —
    // returning a bare amount would lose the difference between "set for July"
    // and "carried over from March", and the UI needs it.
    expect(res.body).toEqual([{ categoryId: groceries, amount: '300.00', month: '2026-03', inherited: true }])
  })

  it('editing an inherited limit inserts a new row and leaves history scoring as it did', async () => {
    const { auth, groceries } = await setup()
    await put(auth, groceries, '2026-03', '300.00')

    // The edit lands with the *viewed* month.
    await put(auth, groceries, '2026-07', '450.00')

    expect((await get(auth, '2026-07')).body[0]).toMatchObject({ amount: '450.00', month: '2026-07', inherited: false })
    // The whole point: March is still judged against what it was judged
    // against, and so is every month between.
    expect((await get(auth, '2026-03')).body[0]).toMatchObject({ amount: '300.00', month: '2026-03' })
    expect((await get(auth, '2026-06')).body[0]).toMatchObject({ amount: '300.00', month: '2026-03', inherited: true })
  })

  it('omits a category whose first limit starts after the month asked about', async () => {
    const { auth, groceries } = await setup()
    await put(auth, groceries, '2026-07', '450.00')

    // Absent rather than zero — "no limit set yet" is not "a limit of 0".
    expect((await get(auth, '2026-03')).body).toEqual([])
  })

  it('re-setting the same month replaces that row rather than adding one', async () => {
    const { auth, groceries } = await setup()
    await put(auth, groceries, '2026-03', '300.00')
    await put(auth, groceries, '2026-03', '325.00')

    const res = await get(auth, '2026-03')
    expect(res.body).toHaveLength(1)
    expect(res.body[0].amount).toBe('325.00')
  })

  it('DELETE removes one month\'s limit and falls back to what it inherits', async () => {
    const { auth, groceries } = await setup()
    await put(auth, groceries, '2026-03', '300.00')
    await put(auth, groceries, '2026-07', '450.00')

    expect(
      (await request(app).delete(`/api/budgets/${groceries}`).query({ month: '2026-07' }).set('Authorization', auth))
        .status,
    ).toBe(204)

    // Not "the budget is gone" — it falls back to the earlier row, which is a
    // different number.
    expect((await get(auth, '2026-07')).body[0]).toMatchObject({ amount: '300.00', month: '2026-03', inherited: true })
  })

  it('404s deleting a month that only ever inherited', async () => {
    const { auth, groceries } = await setup()
    await put(auth, groceries, '2026-03', '300.00')

    const res = await request(app)
      .delete(`/api/budgets/${groceries}`)
      .query({ month: '2026-07' })
      .set('Authorization', auth)
    expect(res.status).toBe(404)
  })

  it('rejects a negative limit', async () => {
    const { auth, groceries } = await setup()
    // requiredMoney allows a negative (a refund is a valid transaction); a
    // negative *limit* is meaningless, so the route rejects it separately.
    expect((await put(auth, groceries, '2026-03', '-5.00')).status).toBe(400)
  })

  it('GET /exists is month-independent, unlike GET /?month=', async () => {
    const { auth, groceries } = await setup()
    const exists = () => request(app).get('/api/budgets/exists').set('Authorization', auth)

    expect((await exists()).body).toEqual({ exists: false })
    await put(auth, groceries, '2026-07', '450.00')

    // A month before the user's first budget: GET /?month= sees nothing...
    expect((await get(auth, '2026-03')).body).toEqual([])
    // ...but /exists still answers true, which is what stops the first-run
    // nudge reappearing when someone steps back a month.
    expect((await exists()).body).toEqual({ exists: true })
  })

  it('cascades budgets away when their category is deleted', async () => {
    const { auth, groceries } = await setup()
    await put(auth, groceries, '2026-03', '300.00')

    await request(app).delete(`/api/categories/${groceries}`).set('Authorization', auth)

    // Asymmetric with transactions on purpose: money spent stays true without
    // its label, but a limit for a category that no longer exists is
    // meaningless. See the referential table in backend/CLAUDE.md.
    expect((await get(auth, '2026-03')).body).toEqual([])
    expect((await request(app).get('/api/budgets/exists').set('Authorization', auth)).body).toEqual({ exists: false })
  })

  it('400s on a limit for a pre-tax category', async () => {
    const { auth } = await newUser()
    const preTaxCat = await request(app)
      .post('/api/categories')
      .set('Authorization', auth)
      .send({ name: 'Pre-tax Retirement', preTax: true })

    // A limit caps spending out of take-home, and this money never was: such a
    // category's spend is excluded from the budget arithmetic altogether, so a
    // row here would be a limit nothing could ever score against.
    const res = await put(auth, preTaxCat.body.id, '2026-03', '500.00')
    expect(res.status).toBe(400)
    expect((await get(auth, '2026-03')).body).toEqual([])
  })

  it('keeps a pre-tax category out of GET and /exists, and 404s on DELETE', async () => {
    const { auth } = await newUser()
    const preTaxCat = await request(app)
      .post('/api/categories')
      .set('Authorization', auth)
      .send({ name: 'Pre-tax Retirement', preTax: true })

    // Nothing can ever have been written for it, so the read side has nothing
    // to filter — but assert it rather than assume it, because a future
    // "default every category to a zero limit" change would break exactly here
    // and nowhere else.
    expect((await get(auth, '2026-03')).body).toEqual([])
    expect((await request(app).get('/api/budgets/exists').set('Authorization', auth)).body).toEqual({ exists: false })

    // 404, not 204: deleting a month that never had a row is a caller mistake
    // here for the same reason it is for a net category that only inherited.
    const res = await request(app)
      .delete(`/api/budgets/${preTaxCat.body.id}`)
      .query({ month: '2026-03' })
      .set('Authorization', auth)
    expect(res.status).toBe(404)
  })
})
