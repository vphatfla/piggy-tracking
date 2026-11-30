import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { createApp } from './app.ts'
import { monthBefore } from './recurring.ts'
import { useTestUsers } from './test/helpers.ts'

const app = createApp()

// DB-backed half of recurring.ts; the pure month arithmetic is in
// recurring.test.ts. A recurring transaction's template generates a real
// Transaction row per month, lazily, from GET /api/transactions — the only
// place generation happens, since this repo has no cron. ensureGenerated is
// documented as "idempotent twice over" (generatedThroughMonth only advances,
// and the upsert's `update: {}` never clobbers a hand-edited occurrence).
// Untested, a regression there double-posts a month's rent, which is a money
// bug rather than a cosmetic one.
//
// Every month here is derived from `new Date()` rather than hardcoded, so the
// suite cannot rot as the real calendar moves past a fixed date.
describe('recurring transaction generation', () => {
  const newUser = useTestUsers()

  const now = new Date()
  const currentMonth = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`
  const monthsBack = (n: number) => {
    let month = currentMonth
    for (let i = 0; i < n; i++) month = monthBefore(month)
    return month
  }
  // The 15th exists in every month, so these tests never trip the day-clamping
  // logic that recurring.test.ts covers on its own.
  const DAY = '15'

  async function seriesStarting(month: string, extra: Record<string, unknown> = {}) {
    const { auth } = await newUser()
    const category = await request(app).post('/api/categories').set('Authorization', auth).send({ name: 'Bills' })
    const created = await request(app)
      .post('/api/recurring-transactions')
      .set('Authorization', auth)
      .send({
        merchantName: 'Landlord',
        amount: '1200.00',
        categoryId: category.body.id,
        date: `${month}-${DAY}`,
        ...extra,
      })
    expect(created.status).toBe(201)
    return { auth, seriesId: created.body.series.id as number }
  }

  const list = async (auth: string) => (await request(app).get('/api/transactions').set('Authorization', auth)).body

  it('generates one occurrence per month from the start month through the current one', async () => {
    const { auth } = await seriesStarting(monthsBack(3))

    const rows = await list(auth)
    // POST created the start month's occurrence itself; the sweep fills the
    // three months since.
    expect(rows).toHaveLength(4)
    expect(rows.map((t: { date: string }) => t.date).sort()).toEqual(
      [monthsBack(3), monthsBack(2), monthsBack(1), currentMonth].map((m) => `${m}-${DAY}`),
    )
  })

  it('is idempotent: a second GET creates nothing new', async () => {
    const { auth } = await seriesStarting(monthsBack(3))

    const first = await list(auth)
    const second = await list(auth)

    expect(second).toHaveLength(first.length)
    // Same rows, not replacements — ids must be stable, or receipts and manual
    // edits attached to an occurrence would be orphaned every request.
    expect(second.map((t: { id: number }) => t.id).sort()).toEqual(first.map((t: { id: number }) => t.id).sort())
  })

  it('never materializes a month that has not arrived yet', async () => {
    const { auth } = await seriesStarting(monthsBack(2))

    const rows = await list(auth)
    for (const t of rows as Array<{ date: string }>) {
      expect(t.date.slice(0, 7) <= currentMonth).toBe(true)
    }
  })

  it('stops at endMonth when the series has already ended', async () => {
    const { auth } = await seriesStarting(monthsBack(3), { endMonth: monthsBack(2) })

    const rows = await list(auth)
    // Start month plus one more, then it stops — not carried on to today.
    expect(rows.map((t: { date: string }) => t.date).sort()).toEqual(
      [monthsBack(3), monthsBack(2)].map((m) => `${m}-${DAY}`),
    )
  })

  it('rejects an endMonth before the start month', async () => {
    const { auth } = await newUser()
    const category = await request(app).post('/api/categories').set('Authorization', auth).send({ name: 'Bills' })
    const res = await request(app)
      .post('/api/recurring-transactions')
      .set('Authorization', auth)
      .send({
        merchantName: 'Landlord',
        amount: '1200.00',
        categoryId: category.body.id,
        date: `${monthsBack(1)}-${DAY}`,
        endMonth: monthsBack(3),
      })
    expect(res.status).toBe(400)
  })

  it('keeps the spending when the series is deleted, detaching it instead', async () => {
    const { auth, seriesId } = await seriesStarting(monthsBack(2))
    const before = await list(auth)

    expect((await request(app).delete(`/api/recurring-transactions/${seriesId}`).set('Authorization', auth)).status).toBe(
      204,
    )

    const after = await list(auth)
    // SetNull, not cascade — deleting the series detaches its history, never
    // the spending that already happened.
    expect(after).toHaveLength(before.length)
    for (const t of after as Array<{ recurringTransactionId: number | null }>) {
      expect(t.recurringTransactionId).toBeNull()
    }
  })

  it('does not regenerate an occurrence the user deleted by hand', async () => {
    const { auth } = await seriesStarting(monthsBack(3))
    const rows = await list(auth)
    const victim = rows.find((t: { date: string }) => t.date === `${monthsBack(2)}-${DAY}`)

    expect((await request(app).delete(`/api/transactions/${victim.id}`).set('Authorization', auth)).status).toBe(204)

    // generatedThroughMonth has already advanced past that month, so the sweep
    // does not revisit it — which is exactly what makes the frontend's "just
    // this month" edit need no backend code of its own.
    const after = await list(auth)
    expect(after).toHaveLength(rows.length - 1)
    expect(after.map((t: { date: string }) => t.date)).not.toContain(`${monthsBack(2)}-${DAY}`)
  })
})
