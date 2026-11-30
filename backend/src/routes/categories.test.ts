import request from 'supertest'
import { afterEach, describe, expect, it } from 'vitest'
import { createApp } from '../app.ts'
import { createTestUser } from '../test/helpers.ts'

const app = createApp()

describe('categories routes', () => {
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

  it('POST creates a category, and a second POST with different case finds it instead', async () => {
    const accessToken = await user()

    const created = await request(app)
      .post('/api/categories')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ name: 'Groceries' })
    expect(created.status).toBe(201)
    expect(created.body.name).toBe('Groceries')

    const found = await request(app)
      .post('/api/categories')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ name: 'groceries' })
    expect(found.status).toBe(200)
    expect(found.body.id).toBe(created.body.id)
  })

  it('GET returns the caller\'s categories alphabetically', async () => {
    const accessToken = await user()
    for (const name of ['Transport', 'Bills', 'Dining']) {
      await request(app).post('/api/categories').set('Authorization', `Bearer ${accessToken}`).send({ name })
    }

    const res = await request(app).get('/api/categories').set('Authorization', `Bearer ${accessToken}`)
    expect(res.status).toBe(200)
    expect(res.body.map((c: { name: string }) => c.name)).toEqual(['Bills', 'Dining', 'Transport'])
  })

  it('scopes categories per user: one caller never sees another\'s', async () => {
    const accessTokenA = await user()
    const accessTokenB = await user()
    await request(app).post('/api/categories').set('Authorization', `Bearer ${accessTokenA}`).send({ name: 'Rent' })

    const res = await request(app).get('/api/categories').set('Authorization', `Bearer ${accessTokenB}`)
    expect(res.status).toBe(200)
    expect(res.body).toEqual([])
  })
})
