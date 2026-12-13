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

  it('409s on a pre-tax category whose name an existing non-pre-tax one already holds', async () => {
    const { auth } = await newUser()
    await request(app).post('/api/categories').set('Authorization', auth).send({ name: 'Retirement' })

    // Not a second row and not a silent find-or-create: a category is one side
    // or the other, so the user has to pick a distinct name ("Pre-tax
    // Retirement"). @@unique([userId, name]) forbids the row anyway — this
    // answers with the reason instead of a constraint name.
    const clash = await request(app)
      .post('/api/categories')
      .set('Authorization', auth)
      .send({ name: 'retirement', preTax: true })
    expect(clash.status).toBe(409)

    const distinct = await request(app)
      .post('/api/categories')
      .set('Authorization', auth)
      .send({ name: 'Pre-tax Retirement', preTax: true })
    expect(distinct.status).toBe(201)
    expect(distinct.body.preTax).toBe(true)
  })

  it('defaults preTax to false and refuses to change it on an existing category', async () => {
    const { auth } = await newUser()
    const created = await request(app).post('/api/categories').set('Authorization', auth).send({ name: 'Groceries' })
    expect(created.body.preTax).toBe(false)

    // Flipping it would retroactively reclassify every transaction already
    // filed here, moving historical money in or out of months already scored.
    const patched = await request(app)
      .patch(`/api/categories/${created.body.id}`)
      .set('Authorization', auth)
      .send({ name: 'Groceries', preTax: true })
    expect(patched.status).toBe(400)
    expect((await request(app).get('/api/categories').set('Authorization', auth)).body[0].preTax).toBe(false)
  })

  it('still finds-or-creates when the requested side matches, and 409s in either direction when it does not', async () => {
    const { auth } = await newUser()
    const preTaxCat = await request(app)
      .post('/api/categories')
      .set('Authorization', auth)
      .send({ name: 'Pre-tax HSA', preTax: true })
    expect(preTaxCat.status).toBe(201)

    // Matching sides: the find-or-create behaviour is unchanged, case and all.
    const found = await request(app)
      .post('/api/categories')
      .set('Authorization', auth)
      .send({ name: 'pre-tax hsa', preTax: true })
    expect(found.status).toBe(200)
    expect(found.body.id).toBe(preTaxCat.body.id)

    // The mirror of the 409 above: asking for a *net* category whose name a
    // pre-tax one holds is the same collision seen from the other side, and
    // must answer the same way rather than silently handing back the pre-tax
    // row — that would file take-home spending as a deduction.
    const clash = await request(app).post('/api/categories').set('Authorization', auth).send({ name: 'Pre-tax HSA' })
    expect(clash.status).toBe(409)
  })

  it('renames across the pre-tax line, since the clash check is on the name alone', async () => {
    const { auth } = await newUser()
    const net = await request(app).post('/api/categories').set('Authorization', auth).send({ name: 'Retirement' })
    const preTaxCat = await request(app)
      .post('/api/categories')
      .set('Authorization', auth)
      .send({ name: 'Pre-tax Retirement', preTax: true })

    // "Pre-tax" in a name is a user's label, not a flag — renaming a net
    // category to something pre-tax-sounding is allowed, and must not move
    // which side it is actually on.
    const renamed = await request(app)
      .patch(`/api/categories/${net.body.id}`)
      .set('Authorization', auth)
      .send({ name: 'Retirement savings' })
    expect(renamed.status).toBe(200)
    expect(renamed.body.preTax).toBe(false)

    // The name-only clash check still catches a collision with the other side.
    const clash = await request(app)
      .patch(`/api/categories/${net.body.id}`)
      .set('Authorization', auth)
      .send({ name: 'pre-tax retirement' })
    expect(clash.status).toBe(409)
    expect((await request(app).get('/api/categories').set('Authorization', auth)).body).toHaveLength(2)
    expect(preTaxCat.body.preTax).toBe(true)
  })

  it('refuses a preTax field on PATCH even when it matches the current value', async () => {
    const { auth } = await newUser()
    const created = await request(app).post('/api/categories').set('Authorization', auth).send({ name: 'Groceries' })

    // Rejected on presence, not on whether it would change anything. Accepting
    // a no-op would mean the client has a field it is allowed to send
    // sometimes, which is exactly how the real flip gets attempted later.
    const res = await request(app)
      .patch(`/api/categories/${created.body.id}`)
      .set('Authorization', auth)
      .send({ name: 'Groceries', preTax: false })
    expect(res.status).toBe(400)
  })
})
