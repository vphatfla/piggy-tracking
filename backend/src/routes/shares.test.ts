import request from 'supertest'
import { beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../app.ts'
import { resetRateLimits } from '../middleware/rateLimit.ts'
import { prisma } from '../prisma.ts'
import { shareUsers, useTestUsers } from '../test/helpers.ts'

const app = createApp()

/** The invite/redeem HTTP surface, and the preview step in front of it.
 *
 *  Deliberately the only spec that drives real redemptions: the limiter allows
 *  5 per user and 30 globally per hour, so the rest of the suite builds shares
 *  with `shareUsers` instead. `resetRateLimits()` makes the counts here
 *  per-test rather than per-run. */
describe('shares', () => {
  const newUser = useTestUsers()

  beforeEach(() => {
    resetRateLimits()
  })

  const mintCode = async (auth: string) => {
    const res = await request(app).post('/api/invites').set('Authorization', auth)
    expect(res.status).toBe(201)
    return res.body.code as string
  }

  const preview = (auth: string, code: string) =>
    request(app).post('/api/shares/preview').set('Authorization', auth).send({ code })

  const redeem = (auth: string, code: string) =>
    request(app).post('/api/shares').set('Authorization', auth).send({ code })

  const addCategory = (auth: string, name: string, preTax = false) =>
    request(app).post('/api/categories').set('Authorization', auth).send({ name, preTax })

  describe('POST /api/shares/preview', () => {
    it('describes the merge without performing it or consuming the code', async () => {
      const sender = await newUser()
      const joiner = await newUser()
      const theirs = await addCategory(sender.auth, 'Groceries')
      const mine = await addCategory(joiner.auth, 'groceries')
      await addCategory(joiner.auth, 'Hobbies')
      await request(app)
        .put('/api/budgets')
        .set('Authorization', sender.auth)
        .send({ categoryId: theirs.body.id, month: '2026-01', amount: '400.00' })
      await request(app)
        .put('/api/budgets')
        .set('Authorization', joiner.auth)
        .send({ categoryId: mine.body.id, month: '2026-01', amount: '300.00' })
      const code = await mintCode(sender.auth)

      const res = await preview(joiner.auth, code)

      expect(res.status).toBe(200)
      expect(res.body.partner).toMatchObject({ id: sender.user.id, email: sender.user.email })
      expect(res.body.merged).toEqual([{ name: 'Groceries', preTax: false }])
      expect(res.body.limitsReplaced).toEqual([
        { name: 'Groceries', yours: '300.00', theirs: '400.00' },
      ])
      expect(res.body.kept).toEqual([{ name: 'Hobbies', preTax: false }])

      // Nothing happened yet: no share, no merge, and the code still works.
      expect(await prisma.share.findFirst({ where: { userLoId: sender.user.id } })).toBeNull()
      expect((await request(app).get('/api/categories').set('Authorization', joiner.auth)).body)
        .toHaveLength(2)
      expect((await redeem(joiner.auth, code)).status).toBe(201)
    })

    it('can be called twice and still leaves the code redeemable', async () => {
      const sender = await newUser()
      const joiner = await newUser()
      const code = await mintCode(sender.auth)

      expect((await preview(joiner.auth, code)).status).toBe(200)
      expect((await preview(joiner.auth, code)).status).toBe(200)
      expect((await redeem(joiner.auth, code)).status).toBe(201)
    })

    it('answers the same opaque 404 as redeeming for an unknown code', async () => {
      const joiner = await newUser()

      const previewed = await preview(joiner.auth, '00000000')
      const redeemed = await redeem(joiner.auth, '00000000')

      expect(previewed.status).toBe(404)
      expect(redeemed.status).toBe(404)
      expect(previewed.body.error).toBe(redeemed.body.error)
    })

    it('answers that same 404 for an expired code, not a distinguishable one', async () => {
      const sender = await newUser()
      const joiner = await newUser()
      const code = await mintCode(sender.auth)
      await prisma.invite.updateMany({ where: { code }, data: { expiresAt: new Date(0) } })

      const res = await preview(joiner.auth, code)

      expect(res.status).toBe(404)
      expect(res.body.error).toBe('That code is not valid')
    })

    it('refuses the caller’s own code', async () => {
      const sender = await newUser()
      const code = await mintCode(sender.auth)

      expect((await preview(sender.auth, code)).status).toBe(400)
    })

    it('refuses a caller who is already sharing', async () => {
      const a = await newUser()
      const b = await newUser()
      await shareUsers(a.user.id, b.user.id)
      const outsider = await newUser()
      const code = await mintCode(outsider.auth)

      expect((await preview(a.auth, code)).status).toBe(409)
    })

    it('shares one rate-limit budget with redeeming', async () => {
      // The security property. A separate rateLimit() instance for preview
      // would double the attempts available against an 8-digit code and break
      // docs/sharing.md's arithmetic. Five attempts per user: spend them all
      // on preview, and redeeming must already be refused.
      const joiner = await newUser()
      for (let i = 0; i < 5; i++) {
        expect((await preview(joiner.auth, '00000000')).status).toBe(404)
      }

      const res = await redeem(joiner.auth, '00000000')

      expect(res.status).toBe(429)
      expect(res.headers['retry-after']).toBeDefined()
    })
  })

  describe('POST /api/shares', () => {
    it('creates the share and reports the partner to each member', async () => {
      const sender = await newUser()
      const joiner = await newUser()
      const code = await mintCode(sender.auth)

      const created = await redeem(joiner.auth, code)
      expect(created.status).toBe(201)
      expect(created.body.partner).toMatchObject({ id: sender.user.id })

      // `partner` is resolved per caller, because the pair is stored normalized
      // and neither column is "the partner" on its own.
      const senderView = await request(app).get('/api/shares/me').set('Authorization', sender.auth)
      expect(senderView.body.partner).toMatchObject({ id: joiner.user.id })

      // The two deleted fields must not reappear in the response shape.
      expect(created.body).not.toHaveProperty('budgetOwnerUserId')
      expect(created.body).not.toHaveProperty('showBothBudgets')
    })

    it('consumes the code, so it cannot be redeemed twice', async () => {
      const sender = await newUser()
      const joiner = await newUser()
      const third = await newUser()
      const code = await mintCode(sender.auth)

      expect((await redeem(joiner.auth, code)).status).toBe(201)
      expect((await redeem(third.auth, code)).status).toBe(404)
    })
  })

  describe('PATCH /api/shares/:id', () => {
    it('no longer exists', async () => {
      const a = await newUser()
      const b = await newUser()
      const share = await shareUsers(a.user.id, b.user.id)

      // There is nothing patchable on a Share any more: the route only ever
      // moved the budget owner and toggled "show both", both of which are gone.
      const res = await request(app)
        .patch(`/api/shares/${share.id}`)
        .set('Authorization', a.auth)
        .send({ showBothBudgets: true })

      expect(res.status).toBe(404)
    })
  })

  describe('DELETE /api/shares/:id', () => {
    it('404s for a caller who is not a member, leaving the share live', async () => {
      const a = await newUser()
      const b = await newUser()
      const share = await shareUsers(a.user.id, b.user.id)
      const outsider = await newUser()

      const res = await request(app)
        .delete(`/api/shares/${share.id}`)
        .set('Authorization', outsider.auth)

      expect(res.status).toBe(404)
      expect(await prisma.share.findUnique({ where: { id: share.id } })).not.toBeNull()
    })

    it('releases both members so they can share again', async () => {
      const a = await newUser()
      const b = await newUser()
      const share = await shareUsers(a.user.id, b.user.id)

      expect((await request(app).delete(`/api/shares/${share.id}`).set('Authorization', b.auth)).status).toBe(204)

      // User.activeShareId is ON DELETE SET NULL, which is what frees the claim
      // without a second write — and what lets this next redemption succeed.
      const code = await mintCode(a.auth)
      expect((await redeem(b.auth, code)).status).toBe(201)
    })
  })
})
