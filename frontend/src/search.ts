import type { Transaction } from './api'

/** How well a merchant name answers a query, 1 being the best. The tiers are
 *  exclusive — a name qualifying for several reports only the highest, which
 *  is what keeps a row out of the results twice. */
export type MatchTier = 1 | 2 | 3 | 4

const TIERS: MatchTier[] = [1, 2, 3, 4]

/** Lowercase, then strip the combining marks NFD splits an accented letter
 *  into, so "Café" and "cafe" are the same string on both sides of the
 *  comparison. Merchant names carry accents and nobody types them. */
function fold(s: string) {
  return s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
}

/** Everything that is not a letter or a digit separates words, so "Trader
 *  Joe's" and "7-Eleven" break the way a reader would expect rather than only
 *  on spaces. */
const WORD_SEPARATOR = /[^\p{L}\p{N}]+/u

/** The query's tier against one name, or null if it does not appear at all.
 *
 *  **Nothing here builds a RegExp from the query.** It is user input, so a
 *  '.' would match any character and a '(' would throw — `startsWith` and
 *  `includes` take it as the literal text the user typed. */
export function matchTier(name: string, query: string): MatchTier | null {
  const n = fold(name)
  const q = fold(query.trim())
  if (!q) return null
  if (n === q) return 1
  if (n.startsWith(q)) return 2
  // Only ever reached for a word after the first — a match on the first word
  // is already tier 2.
  if (n.split(WORD_SEPARATOR).some((word) => word.startsWith(q))) return 3
  if (n.includes(q)) return 4
  return null
}

/** The month's transactions filtered to those whose merchant answers `query`,
 *  best match first.
 *
 *  **`list` arrives already ordered** — it is `rows` from `useDashboard`,
 *  which is the active date/amount sort — and the order inside a tier is
 *  preserved, which is what keeps the sort chips working while the field is
 *  open. Partitioning into buckets and concatenating them is what makes that
 *  stability structural rather than a property of the comparator.
 *
 *  An empty query returns the very same array, so an inactive search costs
 *  nothing and hands React no new list identity.
 *
 *  **There is deliberately no debounce anywhere behind this.** One month is
 *  tens of rows, so a pass costs microseconds, and waiting out a timer is
 *  exactly the lag the field exists to avoid. */
export function searchTransactions(list: Transaction[], query: string): Transaction[] {
  if (!query.trim()) return list
  const buckets = new Map<MatchTier, Transaction[]>(TIERS.map((t) => [t, []]))
  for (const t of list) {
    const tier = matchTier(t.merchantName, query)
    if (tier !== null) buckets.get(tier)!.push(t)
  }
  return TIERS.flatMap((t) => buckets.get(t)!)
}
