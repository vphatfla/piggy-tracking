import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { createApp } from '../app.ts'
import { useTestUsers } from '../test/helpers.ts'

const app = createApp()

// A PATCH body has to distinguish an absent field from an explicit null. The
// `optional*` helpers cannot: optionalInt(body, 'receiptId') returns null both
// when the field is missing and when it is null. On POST those mean the same
// thing; on PATCH they mean "leave it alone" and "detach it". So every field is
// guarded by `'field' in body` and then parsed with the **required*** validator
// — documented as a trap in backend/CLAUDE.md, and invisible to a test that
// only ever patches one field at a time.
describe('PATCH /api/transactions/:id — absent vs. explicit null', () => {
  const newUser = useTestUsers()

  async function setup() {
    const { auth } = await newUser()
    const groceries = await request(app).post('/api/categories').set('Authorization', auth).send({ name: 'Groceries' })
    const dining = await request(app).post('/api/categories').set('Authorization', auth).send({ name: 'Dining' })
    const created = await request(app)
      .post('/api/transactions')
      .set('Authorization', auth)
      .send({
        merchantName: 'Trader Joe\'s',
        amount: '48.75',
        date: '2026-03-05',
        categoryId: groceries.body.id,
      })
    return {
      auth,
      id: created.body.id as number,
      groceries: groceries.body.id as number,
      dining: dining.body.id as number,
    }
  }

  const patch = (auth: string, id: number, body: Record<string, unknown>) =>
    request(app).patch(`/api/transactions/${id}`).set('Authorization', auth).send(body)

  it('400s on an empty patch rather than pretending to honour it', async () => {
    const { auth, id } = await setup()
    expect((await patch(auth, id, {})).status).toBe(400)
  })

  it('leaves every omitted field untouched', async () => {
    const { auth, id } = await setup()

    const res = await patch(auth, id, { merchantName: 'Whole Foods' })
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({
      merchantName: 'Whole Foods',
      amount: '48.75',
      date: '2026-03-05',
      category: 'Groceries',
    })
  })

  it('treats an explicit null categoryId as "detach the label"', async () => {
    const { auth, id } = await setup()

    const res = await patch(auth, id, { categoryId: null })
    expect(res.status).toBe(200)
    // The column is nullable precisely so a row can outlive its label; every
    // other field survives the detach.
    expect(res.body).toMatchObject({
      categoryId: null,
      category: null,
      merchantName: 'Trader Joe\'s',
      amount: '48.75',
      date: '2026-03-05',
    })
  })

  it('re-files under a different category', async () => {
    const { auth, id, dining } = await setup()

    const res = await patch(auth, id, { categoryId: dining })
    expect(res.body).toMatchObject({ categoryId: dining, category: 'Dining' })
  })

  it('validates a patched field exactly as a created one', async () => {
    const { auth, id } = await setup()

    // Three decimal places, over the DECIMAL(10,2) contract.
    expect((await patch(auth, id, { amount: '48.755' })).status).toBe(400)
    expect((await patch(auth, id, { amount: 'free' })).status).toBe(400)
    expect((await patch(auth, id, { date: '03/05/2026' })).status).toBe(400)
    expect((await patch(auth, id, { merchantName: '   ' })).status).toBe(400)

    // None of those should have landed.
    const listed = await request(app).get('/api/transactions').set('Authorization', auth)
    expect(listed.body[0]).toMatchObject({ amount: '48.75', date: '2026-03-05', merchantName: 'Trader Joe\'s' })
  })

  it('applies several fields in one patch', async () => {
    const { auth, id, dining } = await setup()

    const res = await patch(auth, id, { amount: '12.50', date: '2026-04-01', categoryId: dining })
    expect(res.body).toMatchObject({
      amount: '12.50',
      date: '2026-04-01',
      category: 'Dining',
      // Untouched by this patch.
      merchantName: 'Trader Joe\'s',
    })
  })

  it('404s on a patch to a transaction that does not exist', async () => {
    const { auth } = await setup()
    expect((await patch(auth, 99999999, { amount: '1.00' })).status).toBe(404)
  })
})
