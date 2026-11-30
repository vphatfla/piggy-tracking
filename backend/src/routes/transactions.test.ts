import request from 'supertest'
import { afterEach, describe, expect, it } from 'vitest'
import { createApp } from '../app.ts'
import { createTestUser } from '../test/helpers.ts'

const app = createApp()

describe('transactions routes', () => {
  const cleanups: Array<() => Promise<unknown>> = []
  afterEach(async () => {
    await Promise.all(cleanups.map((cleanup) => cleanup()))
    cleanups.length = 0
  })

  async function user() {
    const { accessToken, cleanup } = await createTestUser()
    cleanups.push(cleanup)
    return accessToken
  }

  async function category(accessToken: string, name: string) {
    const res = await request(app)
      .post('/api/categories')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ name })
    return res.body.id as number
  }

  it('POST creates a transaction, and GET ?from=&to= returns it within range', async () => {
    const accessToken = await user()
    const categoryId = await category(accessToken, 'Groceries')

    const created = await request(app)
      .post('/api/transactions')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ merchantName: 'Trader Joe\'s', amount: '48.75', date: '2026-03-05', categoryId })
    expect(created.status).toBe(201)
    expect(created.body).toMatchObject({
      merchantName: 'Trader Joe\'s',
      amount: '48.75',
      date: '2026-03-05',
      category: 'Groceries',
    })

    const listed = await request(app)
      .get('/api/transactions')
      .query({ from: '2026-03-01', to: '2026-03-31' })
      .set('Authorization', `Bearer ${accessToken}`)
    expect(listed.status).toBe(200)
    expect(listed.body).toHaveLength(1)
    expect(listed.body[0].id).toBe(created.body.id)
  })

  it('rejects filing under another user\'s category', async () => {
    const accessTokenA = await user()
    const accessTokenB = await user()
    const otherUsersCategoryId = await category(accessTokenB, 'Rent')

    const res = await request(app)
      .post('/api/transactions')
      .set('Authorization', `Bearer ${accessTokenA}`)
      .send({ merchantName: 'Landlord', amount: '1200.00', date: '2026-03-01', categoryId: otherUsersCategoryId })
    expect(res.status).toBe(404)
  })
})
