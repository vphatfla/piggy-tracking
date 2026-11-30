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
})
