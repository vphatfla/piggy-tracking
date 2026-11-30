import { describe, expect, it } from 'vitest'
import { monthAfter, monthBefore, occurrenceDate } from './recurring.ts'

describe('monthBefore / monthAfter', () => {
  it('steps within a year', () => {
    expect(monthBefore('2026-06')).toBe('2026-05')
    expect(monthAfter('2026-06')).toBe('2026-07')
  })

  it('rolls over a year boundary', () => {
    expect(monthBefore('2026-01')).toBe('2025-12')
    expect(monthAfter('2026-12')).toBe('2027-01')
  })
})

describe('occurrenceDate', () => {
  it('posts on the requested day in a month long enough to have it', () => {
    expect(occurrenceDate('2026-01', 15).toISOString()).toBe('2026-01-15T00:00:00.000Z')
  })

  it('clamps day 31 to a 30-day month', () => {
    expect(occurrenceDate('2026-04', 31).toISOString()).toBe('2026-04-30T00:00:00.000Z')
  })

  it('clamps day 31 to February in a non-leap year', () => {
    expect(occurrenceDate('2026-02', 31).toISOString()).toBe('2026-02-28T00:00:00.000Z')
  })

  it('clamps day 31 to February in a leap year', () => {
    expect(occurrenceDate('2028-02', 31).toISOString()).toBe('2028-02-29T00:00:00.000Z')
  })
})
