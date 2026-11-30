import jwt from 'jsonwebtoken'
import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { createApp } from '../app.ts'
import { env } from '../env.ts'
import { useTestUsers } from '../test/helpers.ts'

const app = createApp()

// The access token is the only source of identity in this app — "routes take
// their userId from the access token, never from the request" (backend/CLAUDE.md
// § Auth). These tests pin the boundary itself: the thing that must not
// regress is that no shape of missing or invalid credential ever reaches a
// handler.
describe('requireAuth', () => {
  const newUser = useTestUsers()

  const INVALID_TOKEN = 'Invalid or expired access token'

  it('401s with no Authorization header', async () => {
    const res = await request(app).get('/api/categories')
    expect(res.status).toBe(401)
  })

  it.each([
    ['a non-Bearer scheme', 'Basic dXNlcjpwYXNz'],
    ['Bearer with nothing after it', 'Bearer'],
  ])('401s on %s', async (_label, header) => {
    const res = await request(app).get('/api/categories').set('Authorization', header)
    expect(res.status).toBe(401)
  })

  // These four are all "the token itself is no good". They must be
  // indistinguishable from each other: a differing message would let a caller
  // probe token state, which is why the route hands back one string.
  it.each([
    ['garbage that is not a JWT', 'not-a-jwt'],
    ['a token signed with the wrong secret', jwt.sign({ userId: 1 }, 'a-different-secret')],
    ['an expired token', jwt.sign({ userId: 1 }, env.jwtAccessSecret, { expiresIn: '-1s' })],
    // Signed correctly, but the payload is not the { userId } shape.
    ['a token with a malformed payload', jwt.sign({ sub: 'nope' }, env.jwtAccessSecret)],
  ])('401s with the same message on %s', async (_label, token) => {
    const res = await request(app).get('/api/categories').set('Authorization', `Bearer ${token}`)
    expect(res.status).toBe(401)
    expect(res.body.error).toBe(INVALID_TOKEN)
  })

  it('accepts a freshly minted token for a real user', async () => {
    const { auth } = await newUser()
    const res = await request(app).get('/api/categories').set('Authorization', auth)
    expect(res.status).toBe(200)
  })

  it('ignores a userId supplied in the query or body, using the token\'s instead', async () => {
    const a = await newUser()
    const b = await newUser()
    await request(app).post('/api/categories').set('Authorization', b.auth).send({ name: 'Rent' })

    // `?userId=` and body userId were removed deliberately; this proves they
    // are not quietly honoured if someone sends them anyway.
    const listed = await request(app).get('/api/categories').query({ userId: b.user.id }).set('Authorization', a.auth)
    expect(listed.body).toEqual([])

    const created = await request(app)
      .post('/api/categories')
      .set('Authorization', a.auth)
      .send({ name: 'Groceries', userId: b.user.id })
    expect(created.status).toBe(201)
    expect(created.body.userId).toBe(a.user.id)
  })

  it('leaves the unauthenticated health probe open', async () => {
    const res = await request(app).get('/api/health')
    expect(res.status).toBe(200)
  })
})
