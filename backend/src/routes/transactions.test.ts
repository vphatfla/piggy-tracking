import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { createApp } from '../app.ts'
import { useTestUsers } from '../test/helpers.ts'

const app = createApp()

describe('transactions routes', () => {
  const newUser = useTestUsers()

  async function category(auth: string, name: string) {
    const res = await request(app).post('/api/categories').set('Authorization', auth).send({ name })
    return res.body.id as number
  }

  it('POST creates a transaction, and GET ?from=&to= returns it within range', async () => {
    const { auth } = await newUser()
    const categoryId = await category(auth, 'Groceries')

    const created = await request(app)
      .post('/api/transactions')
      .set('Authorization', auth)
      .send({ merchantName: 'Trader Joe\'s', amount: '48.75', date: '2026-03-05', categoryId })
    expect(created.status).toBe(201)
    expect(created.body).toMatchObject({
      merchantName: 'Trader Joe\'s',
      // Money crosses the API as a fixed-2dp string, never a float.
      amount: '48.75',
      date: '2026-03-05',
      category: 'Groceries',
    })

    const listed = await request(app)
      .get('/api/transactions')
      .query({ from: '2026-03-01', to: '2026-03-31' })
      .set('Authorization', auth)
    expect(listed.status).toBe(200)
    expect(listed.body).toHaveLength(1)
    expect(listed.body[0].id).toBe(created.body.id)
  })

  it('excludes a transaction outside the requested range', async () => {
    const { auth } = await newUser()
    const categoryId = await category(auth, 'Groceries')
    await request(app)
      .post('/api/transactions')
      .set('Authorization', auth)
      .send({ merchantName: 'Corner Shop', amount: '5.00', date: '2026-02-20', categoryId })

    const res = await request(app)
      .get('/api/transactions')
      .query({ from: '2026-03-01', to: '2026-03-31' })
      .set('Authorization', auth)
    expect(res.body).toEqual([])
  })

  it('rejects filing under another user\'s category', async () => {
    const a = await newUser()
    const b = await newUser()
    const otherUsersCategoryId = await category(b.auth, 'Rent')

    const res = await request(app)
      .post('/api/transactions')
      .set('Authorization', a.auth)
      .send({ merchantName: 'Landlord', amount: '1200.00', date: '2026-03-01', categoryId: otherUsersCategoryId })
    // The FK proves the category exists, not whose it is — hence the explicit
    // ownership check in usableCategory.
    expect(res.status).toBe(404)
  })

  it('400s when from is after to', async () => {
    const { auth } = await newUser()
    const res = await request(app)
      .get('/api/transactions')
      .query({ from: '2026-03-31', to: '2026-03-01' })
      .set('Authorization', auth)
    expect(res.status).toBe(400)
  })

  it('derives preTax from the category and ignores a body-supplied one', async () => {
    const { auth } = await newUser()
    const preTaxCat = await request(app)
      .post('/api/categories')
      .set('Authorization', auth)
      .send({ name: 'Pre-tax Retirement', preTax: true })

    const res = await request(app)
      .post('/api/transactions')
      .set('Authorization', auth)
      // The body says false; the category says true. The category wins —
      // trusting the body would let the two disagree, and a pre-tax row filed
      // as net silently rejoins the month's take-home total.
      .send({
        merchantName: '401k',
        amount: '500.00',
        date: '2026-03-01',
        categoryId: preTaxCat.body.id,
        preTax: false,
      })
    expect(res.status).toBe(201)
    expect(res.body.preTax).toBe(true)
  })

  it('re-derives preTax when PATCH refiles a row across the boundary, and keeps it when the category is cleared', async () => {
    const { auth } = await newUser()
    const net = await request(app).post('/api/categories').set('Authorization', auth).send({ name: 'Groceries' })
    const preTaxCat = await request(app)
      .post('/api/categories')
      .set('Authorization', auth)
      .send({ name: 'Pre-tax HSA', preTax: true })

    const created = await request(app)
      .post('/api/transactions')
      .set('Authorization', auth)
      .send({ merchantName: 'Payroll', amount: '120.00', date: '2026-03-01', categoryId: net.body.id })
    expect(created.body.preTax).toBe(false)

    // Re-filing is the one thing that moves the flag — that *is* the user
    // saying which side the money belongs on.
    const refiled = await request(app)
      .patch(`/api/transactions/${created.body.id}`)
      .set('Authorization', auth)
      .send({ categoryId: preTaxCat.body.id })
    expect(refiled.status).toBe(200)
    expect(refiled.body.preTax).toBe(true)

    // Clearing the category must NOT clear the flag: the stored copy exists
    // precisely so a pre-tax row survives losing its label instead of
    // reappearing as ordinary Uncategorised spending.
    const detached = await request(app)
      .patch(`/api/transactions/${created.body.id}`)
      .set('Authorization', auth)
      .send({ categoryId: null })
    expect(detached.status).toBe(200)
    expect(detached.body).toMatchObject({ categoryId: null, preTax: true })
  })

  it('derives preTax false from a net category, ignoring a body that claims otherwise', async () => {
    const { auth } = await newUser()
    const net = await request(app).post('/api/categories').set('Authorization', auth).send({ name: 'Groceries' })

    // The mirror of the case above. Both directions matter: a body-supplied
    // flag must be inert, not merely overridden in the direction that happens
    // to be safe.
    const res = await request(app)
      .post('/api/transactions')
      .set('Authorization', auth)
      .send({
        merchantName: 'Corner Shop',
        amount: '12.00',
        date: '2026-03-05',
        categoryId: net.body.id,
        preTax: true,
      })
    expect(res.status).toBe(201)
    expect(res.body.preTax).toBe(false)
  })

  it('re-derives preTax to false when PATCH refiles a row back onto a net category', async () => {
    const { auth } = await newUser()
    const net = await request(app).post('/api/categories').set('Authorization', auth).send({ name: 'Groceries' })
    const preTaxCat = await request(app)
      .post('/api/categories')
      .set('Authorization', auth)
      .send({ name: 'Pre-tax HSA', preTax: true })

    const created = await request(app)
      .post('/api/transactions')
      .set('Authorization', auth)
      .send({ merchantName: 'Payroll', amount: '120.00', date: '2026-03-01', categoryId: preTaxCat.body.id })
    expect(created.body.preTax).toBe(true)

    const refiled = await request(app)
      .patch(`/api/transactions/${created.body.id}`)
      .set('Authorization', auth)
      .send({ categoryId: net.body.id })
    expect(refiled.status).toBe(200)
    expect(refiled.body.preTax).toBe(false)
  })

  it('keeps preTax on a transaction whose pre-tax category is deleted', async () => {
    const { auth } = await newUser()
    const preTaxCat = await request(app)
      .post('/api/categories')
      .set('Authorization', auth)
      .send({ name: 'Pre-tax Retirement', preTax: true })
    await request(app)
      .post('/api/transactions')
      .set('Authorization', auth)
      .send({ merchantName: '401k', amount: '500.00', date: '2026-03-01', categoryId: preTaxCat.body.id })

    expect(
      (await request(app).delete(`/api/categories/${preTaxCat.body.id}`).set('Authorization', auth)).status,
    ).toBe(204)

    // **This is the entire reason the column is denormalized rather than read
    // through the relation.** SetNull means the row outlives its label; if the
    // flag went with it, the money would silently rejoin the month's net total
    // as ordinary "Uncategorised" spending — a number the user never took
    // home, counted as though they had.
    const listed = await request(app).get('/api/transactions').set('Authorization', auth)
    expect(listed.body).toHaveLength(1)
    expect(listed.body[0]).toMatchObject({ categoryId: null, category: null, preTax: true })
  })
})
