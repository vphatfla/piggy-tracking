import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { createApp } from '../app.ts'
import { useTestUsers } from '../test/helpers.ts'

const app = createApp()

// Writes are scoped by putting userId in the WHERE clause — updateMany /
// deleteMany with `where: { id, userId }`, treating count === 0 as a 404
// (backend/CLAUDE.md). The obvious `delete({ where: { id } })` would mutate
// ANY user's row by id, since the id alone is the primary key. A regression
// here is silent cross-user tampering rather than a visible error, so these
// tests assert both the 404 **and** that the victim's row is untouched.
describe('cross-user write protection', () => {
  const newUser = useTestUsers()

  async function userWithTransaction() {
    const { auth, user } = await newUser()
    const category = await request(app).post('/api/categories').set('Authorization', auth).send({ name: 'Groceries' })
    const transaction = await request(app)
      .post('/api/transactions')
      .set('Authorization', auth)
      .send({ merchantName: 'Trader Joe\'s', amount: '48.75', date: '2026-03-05', categoryId: category.body.id })
    return { auth, user, categoryId: category.body.id as number, transactionId: transaction.body.id as number }
  }

  it('404s on PATCH of another user\'s transaction, leaving it unchanged', async () => {
    const victim = await userWithTransaction()
    const attacker = await newUser()

    const res = await request(app)
      .patch(`/api/transactions/${victim.transactionId}`)
      .set('Authorization', attacker.auth)
      .send({ amount: '0.01' })
    expect(res.status).toBe(404)

    const listed = await request(app).get('/api/transactions').set('Authorization', victim.auth)
    expect(listed.body[0].amount).toBe('48.75')
  })

  it('404s on DELETE of another user\'s transaction, leaving it in place', async () => {
    const victim = await userWithTransaction()
    const attacker = await newUser()

    const res = await request(app)
      .delete(`/api/transactions/${victim.transactionId}`)
      .set('Authorization', attacker.auth)
    expect(res.status).toBe(404)

    const listed = await request(app).get('/api/transactions').set('Authorization', victim.auth)
    expect(listed.body).toHaveLength(1)
  })

  it('404s on PATCH of another user\'s category, leaving its name alone', async () => {
    const victim = await userWithTransaction()
    const attacker = await newUser()

    const res = await request(app)
      .patch(`/api/categories/${victim.categoryId}`)
      .set('Authorization', attacker.auth)
      .send({ name: 'Hijacked' })
    expect(res.status).toBe(404)

    const listed = await request(app).get('/api/categories').set('Authorization', victim.auth)
    expect(listed.body.map((c: { name: string }) => c.name)).toEqual(['Groceries'])
  })

  it('404s on DELETE of another user\'s category, leaving it in place', async () => {
    const victim = await userWithTransaction()
    const attacker = await newUser()

    const res = await request(app).delete(`/api/categories/${victim.categoryId}`).set('Authorization', attacker.auth)
    expect(res.status).toBe(404)

    const listed = await request(app).get('/api/categories').set('Authorization', victim.auth)
    expect(listed.body).toHaveLength(1)
  })

  it('404s on DELETE of another user\'s budget, leaving the limit in force', async () => {
    const victim = await userWithTransaction()
    const attacker = await newUser()
    await request(app)
      .put('/api/budgets')
      .set('Authorization', victim.auth)
      .send({ categoryId: victim.categoryId, month: '2026-03', amount: '300.00' })

    const res = await request(app)
      .delete(`/api/budgets/${victim.categoryId}`)
      .query({ month: '2026-03' })
      .set('Authorization', attacker.auth)
    expect(res.status).toBe(404)

    const listed = await request(app).get('/api/budgets').query({ month: '2026-03' }).set('Authorization', victim.auth)
    expect(listed.body).toHaveLength(1)
    expect(listed.body[0].amount).toBe('300.00')
  })

  it('404s when setting a budget on another user\'s category', async () => {
    const victim = await userWithTransaction()
    const attacker = await newUser()

    const res = await request(app)
      .put('/api/budgets')
      .set('Authorization', attacker.auth)
      .send({ categoryId: victim.categoryId, month: '2026-03', amount: '1.00' })
    expect(res.status).toBe(404)
  })
})
