import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { createApp } from '../app.ts'
import { useTestUsers } from '../test/helpers.ts'

const app = createApp()

describe('categories routes', () => {
  const newUser = useTestUsers()

  it('POST creates a category, and a second POST with different case finds it instead', async () => {
    const { auth } = await newUser()

    const created = await request(app).post('/api/categories').set('Authorization', auth).send({ name: 'Groceries' })
    expect(created.status).toBe(201)
    expect(created.body.name).toBe('Groceries')

    const found = await request(app).post('/api/categories').set('Authorization', auth).send({ name: 'groceries' })
    expect(found.status).toBe(200)
    expect(found.body.id).toBe(created.body.id)
  })

  it('GET returns the caller\'s categories alphabetically', async () => {
    const { auth } = await newUser()
    for (const name of ['Transport', 'Bills', 'Dining']) {
      await request(app).post('/api/categories').set('Authorization', auth).send({ name })
    }

    const res = await request(app).get('/api/categories').set('Authorization', auth)
    expect(res.status).toBe(200)
    expect(res.body.map((c: { name: string }) => c.name)).toEqual(['Bills', 'Dining', 'Transport'])
  })

  it('scopes categories per user: one caller never sees another\'s', async () => {
    const a = await newUser()
    const b = await newUser()
    await request(app).post('/api/categories').set('Authorization', a.auth).send({ name: 'Rent' })

    const res = await request(app).get('/api/categories').set('Authorization', b.auth)
    expect(res.status).toBe(200)
    // Empty, not the starter set — createTestUser bypasses the sign-in flow
    // that seeds DEFAULT_CATEGORIES. See src/test/helpers.ts.
    expect(res.body).toEqual([])
  })

  it('PATCH rejects a rename that collides case-insensitively', async () => {
    const { auth } = await newUser()
    await request(app).post('/api/categories').set('Authorization', auth).send({ name: 'Groceries' })
    const dining = await request(app).post('/api/categories').set('Authorization', auth).send({ name: 'Dining' })

    const res = await request(app)
      .patch(`/api/categories/${dining.body.id}`)
      .set('Authorization', auth)
      .send({ name: 'groceries' })
    // @@unique([userId, name]) only catches exact duplicates; the route's
    // case-insensitive check is the real rule. See backend/CLAUDE.md.
    expect(res.status).toBe(409)
  })

  it('DELETE removes the label but keeps the spending, uncategorised', async () => {
    const { auth } = await newUser()
    const category = await request(app).post('/api/categories').set('Authorization', auth).send({ name: 'Groceries' })
    await request(app)
      .post('/api/transactions')
      .set('Authorization', auth)
      .send({ merchantName: 'Corner Shop', amount: '12.00', date: '2026-03-05', categoryId: category.body.id })

    expect((await request(app).delete(`/api/categories/${category.body.id}`).set('Authorization', auth)).status).toBe(
      204,
    )

    const listed = await request(app).get('/api/transactions').set('Authorization', auth)
    expect(listed.body).toHaveLength(1)
    // SetNull, not cascade: money spent stays true without its label.
    expect(listed.body[0]).toMatchObject({ merchantName: 'Corner Shop', categoryId: null, category: null })
  })
})
