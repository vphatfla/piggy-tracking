import { describe, expect, it } from 'vitest'
import { planMerge, summariseMerge, type MergeableCategory } from './household.ts'

/** No database and no HTTP: `planMerge` and `summariseMerge` are pure, which is
 *  why most of the merge's rules are pinned here rather than in an integration
 *  spec. The DB-backed consequences — re-pointed spending, cascaded limits —
 *  live in routes/householdMerge.test.ts. */

let nextId = 1
const cat = (userId: number, name: string, preTax = false): MergeableCategory => ({
  id: nextId++,
  userId,
  name,
  preTax,
})

const SENDER = 1
const JOINER = 2

describe('planMerge', () => {
  it('merges a pair with the same name and the same preTax side', () => {
    const winner = cat(SENDER, 'Groceries')
    const loser = cat(JOINER, 'Groceries')

    const plan = planMerge([winner], [loser])

    expect(plan.merges).toEqual([{ winner, loser }])
    expect(plan.kept).toEqual([])
  })

  it('does NOT merge the same name across the pre-tax line', () => {
    // The one case where two categories read as the same thing and are not.
    // Merging them would file pre-tax money as take-home spending.
    const net = cat(SENDER, 'Retirement', false)
    const preTax = cat(JOINER, 'Retirement', true)

    const plan = planMerge([net], [preTax])

    expect(plan.merges).toEqual([])
    expect(plan.kept).toEqual([preTax])
  })

  it('merges names differing only in case, and the sender keeps their spelling', () => {
    const winner = cat(SENDER, 'Groceries')
    const loser = cat(JOINER, 'groceries')

    const plan = planMerge([winner], [loser])

    expect(plan.merges).toHaveLength(1)
    expect(plan.merges[0].winner.name).toBe('Groceries')
    expect(plan.merges[0].loser.name).toBe('groceries')
  })

  it("keeps the joiner's categories that have no counterpart", () => {
    const shared = cat(JOINER, 'Groceries')
    const theirs = cat(JOINER, 'Hobbies')

    const plan = planMerge([cat(SENDER, 'Groceries')], [shared, theirs])

    expect(plan.merges.map((m) => m.loser)).toEqual([shared])
    expect(plan.kept).toEqual([theirs])
  })

  it('is a no-op when either side is empty', () => {
    expect(planMerge([], [])).toEqual({ merges: [], kept: [] })
    expect(planMerge([cat(SENDER, 'Groceries')], [])).toEqual({ merges: [], kept: [] })

    const only = cat(JOINER, 'Groceries')
    expect(planMerge([], [only])).toEqual({ merges: [], kept: [only] })
  })

  it('is idempotent: replanning a merged household finds nothing left to merge', () => {
    const winner = cat(SENDER, 'Groceries')
    const kept = cat(JOINER, 'Hobbies')
    const first = planMerge([winner], [cat(JOINER, 'Groceries'), kept])
    expect(first.merges).toHaveLength(1)

    // After `applyMerge` the losers are gone, so the second pass sees only the
    // survivors — which is what makes a retried redemption safe.
    const second = planMerge([winner], first.kept)

    expect(second.merges).toEqual([])
    expect(second.kept).toEqual([kept])
  })

  it('maps every duplicate onto one winner when the sender holds case variants', () => {
    // The byte-exact unique index permits "Groceries" and "groceries" for one
    // user even though the API refuses to create them. The plan must still pick
    // a single winner rather than emitting two merges for one loser.
    const plan = planMerge(
      [cat(SENDER, 'Groceries'), cat(SENDER, 'groceries')],
      [cat(JOINER, 'GROCERIES')],
    )

    expect(plan.merges).toHaveLength(1)
    expect(plan.merges[0].winner.name).toBe('Groceries')
  })
})

describe('summariseMerge', () => {
  const winner = cat(SENDER, 'Groceries')
  const loser = cat(JOINER, 'Groceries')
  const plan = planMerge([winner], [loser])

  it("reports the joiner's lost limit beside the sender's that replaces it", () => {
    const summary = summariseMerge(
      plan,
      [{ categoryId: winner.id, month: '2026-11', amount: '400.00' }],
      [{ categoryId: loser.id, month: '2026-11', amount: '300.00' }],
    )

    expect(summary.merged).toEqual([{ name: 'Groceries', preTax: false }])
    expect(summary.limitsReplaced).toEqual([
      { name: 'Groceries', yours: '300.00', theirs: '400.00' },
    ])
  })

  it('reports the limit currently in force, not every historical row', () => {
    const summary = summariseMerge(
      plan,
      [
        { categoryId: winner.id, month: '2026-03', amount: '350.00' },
        { categoryId: winner.id, month: '2026-11', amount: '400.00' },
      ],
      [
        { categoryId: loser.id, month: '2026-01', amount: '250.00' },
        { categoryId: loser.id, month: '2026-09', amount: '300.00' },
      ],
    )

    expect(summary.limitsReplaced).toEqual([
      { name: 'Groceries', yours: '300.00', theirs: '400.00' },
    ])
  })

  it('says the limit is lost even when the sender has none on that category', () => {
    const summary = summariseMerge(plan, [], [
      { categoryId: loser.id, month: '2026-11', amount: '300.00' },
    ])

    // `theirs: null` is not "nothing happens" — the joiner's cap still goes.
    expect(summary.limitsReplaced).toEqual([{ name: 'Groceries', yours: '300.00', theirs: null }])
  })

  it('lists no replacement when the joiner never budgeted the merged category', () => {
    const summary = summariseMerge(
      plan,
      [{ categoryId: winner.id, month: '2026-11', amount: '400.00' }],
      [],
    )

    expect(summary.merged).toHaveLength(1)
    expect(summary.limitsReplaced).toEqual([])
  })

  it('passes the kept categories through by name', () => {
    const kept = cat(JOINER, 'Hobbies', true)
    const summary = summariseMerge(planMerge([], [kept]), [], [])

    expect(summary.kept).toEqual([{ name: 'Hobbies', preTax: true }])
    expect(summary.merged).toEqual([])
  })
})
