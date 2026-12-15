import { describe, expect, it } from 'vitest'
import { matchTier, searchTransactions } from './search'
import { aTransaction } from './test/factories'

/** `searchTransactions` only ever reads `merchantName`, so a row is named by
 *  its id and its merchant and nothing else matters to these assertions. */
const row = (id: number, merchantName: string) => aTransaction({ id, merchantName })
const ids = (list: ReturnType<typeof row>[]) => list.map((t) => t.id)

describe('matchTier', () => {
  it('ranks an exact match first', () => {
    expect(matchTier('Costco', 'costco')).toBe(1)
  })

  it('ranks a prefix second', () => {
    expect(matchTier('Costco', 'cos')).toBe(2)
  })

  it('ranks a later word’s prefix third', () => {
    expect(matchTier('Amazon Fresh', 'fresh')).toBe(3)
  })

  it('ranks a match in the middle of a word last', () => {
    expect(matchTier('Amazon', 'mazo')).toBe(4)
  })

  it('returns null when the name does not contain the query', () => {
    expect(matchTier('Costco', 'target')).toBeNull()
  })

  // The tiers are exclusive: a name that qualifies for several reports only
  // the highest, which is what stops a row appearing twice in the results.
  it('does not let a word prefix leak into the prefix tier', () => {
    expect(matchTier('Amazon Fresh', 'fresh')).not.toBe(2)
  })

  it('treats an exactly-equal name as exact, not as a prefix', () => {
    expect(matchTier('COSTCO', 'costco')).toBe(1)
  })

  it('splits words on punctuation, not just spaces', () => {
    expect(matchTier("Trader Joe's", 'joe')).toBe(3)
    expect(matchTier('7-Eleven', 'eleven')).toBe(3)
  })

  it('matches case-insensitively in both directions', () => {
    expect(matchTier('costco', 'COSTCO')).toBe(1)
    expect(matchTier('COSTCO', 'cos')).toBe(2)
  })

  it('keeps inner spaces significant', () => {
    expect(matchTier('Whole Foods Market', 'whole foods')).toBe(2)
  })

  // Merchant names carry accents and nobody types them. Folding both sides
  // means the field finds the row either way round.
  it('folds diacritics on both sides', () => {
    expect(matchTier('Café Luna', 'cafe')).toBe(2)
    expect(matchTier('Cafe Luna', 'café')).toBe(2)
  })

  // The query is user input. If it ever reached a RegExp, '.' would match any
  // character and '(' would throw.
  it('treats regex metacharacters as literal text', () => {
    expect(matchTier('abc', 'a.c')).toBeNull()
    expect(matchTier('a.c', 'a.c')).toBe(1)
    expect(() => matchTier('Costco', '(')).not.toThrow()
    expect(matchTier('Costco', '(')).toBeNull()
  })

  it('does not match a query longer than the name', () => {
    expect(matchTier('Costco', 'costco wholesale')).toBeNull()
  })
})

describe('searchTransactions', () => {
  // The same array, not a copy of it: an inactive search must not give React
  // a new list identity on every render.
  it('returns the list untouched for an empty query', () => {
    const list = [row(1, 'Costco'), row(2, 'Target')]
    expect(searchTransactions(list, '')).toBe(list)
  })

  it('treats a whitespace-only query as empty', () => {
    const list = [row(1, 'Costco'), row(2, 'Target')]
    expect(searchTransactions(list, '   ')).toBe(list)
  })

  it('trims the ends of the query', () => {
    const list = [row(1, 'Whole Foods Market'), row(2, 'Target')]
    expect(ids(searchTransactions(list, '  whole foods  '))).toEqual([1])
  })

  it('drops rows that do not match', () => {
    const list = [row(1, 'Costco'), row(2, 'Target')]
    expect(ids(searchTransactions(list, 'cos'))).toEqual([1])
  })

  it('returns nothing when nothing matches', () => {
    expect(searchTransactions([row(1, 'Costco')], 'zzz')).toEqual([])
  })

  it('returns nothing when the query is longer than every name', () => {
    expect(searchTransactions([row(1, 'Costco'), row(2, 'Target')], 'costco wholesale')).toEqual([])
  })

  // The ranking is the whole point: a better match outranks the incoming
  // order, even though that order is the user's chosen sort.
  it('puts a better match above an earlier-arriving worse one', () => {
    // 'Amazon' contains 'mazo' mid-word (tier 4); 'Mazo Deli' starts with it
    // (tier 2), and wins despite arriving second.
    const list = [row(1, 'Amazon'), row(2, 'Mazo Deli')]
    expect(ids(searchTransactions(list, 'mazo'))).toEqual([2, 1])
  })

  it('emits every tier in order', () => {
    const list = [
      row(1, 'Refresh Spa'), //   contains  → tier 4
      row(2, 'Fresh Market'), //  prefix    → tier 2
      row(3, 'Fresh'), //         exact     → tier 1
      row(4, 'Amazon Fresh'), //  word      → tier 3
    ]
    expect(ids(searchTransactions(list, 'fresh'))).toEqual([3, 2, 4, 1])
  })

  // **This is what carries the active date/amount sort through the search.**
  // `searchTransactions` reads an already-ordered list and must not disturb
  // the order inside a tier; if it did, the sort chips would stop working
  // while the field was open.
  it('preserves the incoming order within one tier', () => {
    const list = [row(5, 'Costco Gas'), row(9, 'Costco Pharmacy'), row(2, 'Costco Travel')]
    expect(ids(searchTransactions(list, 'costco'))).toEqual([5, 9, 2])
  })

  it('returns every row sharing a merchant name', () => {
    const list = [row(1, 'Costco'), row(2, 'Target'), row(3, 'Costco')]
    expect(ids(searchTransactions(list, 'costco'))).toEqual([1, 3])
  })

  it('never returns a row twice, however many tiers its name qualifies for', () => {
    // 'Fresh Fresh Market' is both a prefix match and a word-prefix match.
    const result = searchTransactions([row(1, 'Fresh Fresh Market')], 'fresh')
    expect(ids(result)).toEqual([1])
  })
})
