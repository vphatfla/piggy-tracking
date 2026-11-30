import { describe, expect, it } from 'vitest'
import {
  HttpError,
  optionalDate,
  optionalString,
  parseIdParam,
  requiredCode,
  requiredDate,
  requiredMoney,
  requiredMonth,
  requiredString,
} from './http.ts'

describe('parseIdParam', () => {
  it('accepts a positive integer string', () => {
    expect(parseIdParam('42')).toBe(42)
  })

  it.each(['0', '-1', 'abc', '1.5', ''])('rejects %j', (raw) => {
    expect(() => parseIdParam(raw)).toThrow(HttpError)
  })
})

describe('requiredString / optionalString', () => {
  it('trims a required string', () => {
    expect(requiredString({ name: '  Groceries  ' }, 'name')).toBe('Groceries')
  })

  it('rejects a missing or blank required string', () => {
    expect(() => requiredString({}, 'name')).toThrow(HttpError)
    expect(() => requiredString({ name: '   ' }, 'name')).toThrow(HttpError)
  })

  it('treats a missing, null, or empty optional string as null', () => {
    expect(optionalString({}, 'note')).toBeNull()
    expect(optionalString({ note: null }, 'note')).toBeNull()
    expect(optionalString({ note: '' }, 'note')).toBeNull()
  })
})

describe('requiredMoney', () => {
  it.each(['48.75', 48.75, '0', '12345678.99'])('accepts %j', (value) => {
    expect(requiredMoney({ amount: value }, 'amount').toFixed(2)).toMatch(/^\d+\.\d{2}$/)
  })

  it.each(['12.345', '123456789', 'abc', Infinity, NaN])('rejects %j', (value) => {
    expect(() => requiredMoney({ amount: value }, 'amount')).toThrow(HttpError)
  })
})

describe('requiredDate / optionalDate', () => {
  it('parses a calendar date as UTC midnight', () => {
    const date = requiredDate({ date: '2026-03-05' }, 'date')
    expect(date.toISOString()).toBe('2026-03-05T00:00:00.000Z')
  })

  it.each(['2026-13-01', '03/05/2026', 'not-a-date', ''])('rejects %j', (raw) => {
    expect(() => requiredDate({ date: raw }, 'date')).toThrow(HttpError)
  })

  it('treats a missing, null, or empty optional date as null', () => {
    expect(optionalDate({}, 'date')).toBeNull()
    expect(optionalDate({ date: null }, 'date')).toBeNull()
    expect(optionalDate({ date: '' }, 'date')).toBeNull()
  })
})

describe('requiredMonth', () => {
  it.each(['2026-01', '2026-12'])('accepts %j', (value) => {
    expect(requiredMonth({ month: value }, 'month')).toBe(value)
  })

  it.each(['2026-00', '2026-13', '26-01', '2026/01'])('rejects %j', (value) => {
    expect(() => requiredMonth({ month: value }, 'month')).toThrow(HttpError)
  })
})

describe('requiredCode', () => {
  it('strips spaces and hyphens from a grouped code', () => {
    expect(requiredCode({ code: '1234 5678' }, 'code')).toBe('12345678')
    expect(requiredCode({ code: '1234-5678' }, 'code')).toBe('12345678')
  })

  it('keeps a significant leading zero', () => {
    expect(requiredCode({ code: '01234567' }, 'code')).toBe('01234567')
  })

  it.each(['1234567', '123456789', 'abcd1234', ''])('rejects %j', (value) => {
    expect(() => requiredCode({ code: value }, 'code')).toThrow(HttpError)
  })
})
