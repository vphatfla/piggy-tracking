import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Session, Transaction } from '../api'
import { aCategory, aTransaction } from '../test/factories'
import { useDashboard } from './useDashboard'

// Same stubbing as useDashboard.canAdd.test.ts: the hook fires eight requests
// on mount and this spec is about derived data, not about any of them.
// `getTransactions` is the one that matters — it seeds `rows`.
vi.mock('../api', () => ({
  getTransactions: vi.fn(async () => mockTransactions),
  getCategories: vi.fn(async () => [aCategory()]),
  getBudgets: vi.fn(async () => []),
  getBudgetsExist: vi.fn(async () => false),
  getReceipts: vi.fn(async () => []),
  getIncomes: vi.fn(async () => []),
  getMerchants: vi.fn(async () => []),
  getMyShare: vi.fn(async () => null),
  getMyInvite: vi.fn(async () => null),
  createTransaction: vi.fn(async () => aTransaction({ id: 99, merchantName: 'Target' })),
  createRecurringTransaction: vi.fn(),
  createCategory: vi.fn(),
  updateCategory: vi.fn(),
  deleteCategory: vi.fn(),
  createIncome: vi.fn(),
  updateIncome: vi.fn(),
  deleteIncome: vi.fn(),
  updateRecurringIncomeAmount: vi.fn(),
  createShare: vi.fn(),
  previewShare: vi.fn(),
  deleteShare: vi.fn(),
  createInvite: vi.fn(),
  cancelInvite: vi.fn(),
  shareMessage: vi.fn(() => ''),
  ApiError: class extends Error {},
}))

/** Date-descending, which is the hook's default sort, so `rows` lands in this
 *  order and the specs below can assert on it directly. */
const mockTransactions: Transaction[] = [
  aTransaction({ id: 3, merchantName: 'Costco Gas', date: '2026-12-20', amount: '40.00' }),
  aTransaction({ id: 2, merchantName: 'Target', date: '2026-12-10', amount: '90.00' }),
  aTransaction({ id: 1, merchantName: 'Costco', date: '2026-12-01', amount: '10.00' }),
]

const session = {
  accessToken: 'test-token',
  user: { id: 1, email: 'test@example.com', firstName: 'Test', lastName: 'User' },
} as unknown as Session

async function mountDashboard() {
  const hook = renderHook(() => useDashboard(session))
  await waitFor(() => expect(hook.result.current.rows.length).toBe(mockTransactions.length))
  return hook
}

const ids = (list: Transaction[]) => list.map((t) => t.id)

describe('search', () => {
  it('starts closed, with the full list', async () => {
    const { result } = await mountDashboard()
    expect(result.current.searching).toBe(false)
    expect(result.current.searchQuery).toBe('')
    expect(result.current.searchRows).toBe(result.current.rows)
  })

  it('opens and closes', async () => {
    const { result } = await mountDashboard()
    act(() => result.current.openSearch())
    expect(result.current.searching).toBe(true)
    act(() => result.current.closeSearch())
    expect(result.current.searching).toBe(false)
  })

  it('filters to the matching rows, best match first', async () => {
    const { result } = await mountDashboard()
    act(() => result.current.openSearch())
    act(() => result.current.setSearchQuery('costco'))

    // id 1 is the exact match and outranks id 3's prefix match, even though
    // the date sort put id 3 first.
    await waitFor(() => expect(ids(result.current.searchRows)).toEqual([1, 3]))
  })

  it('returns nothing for a query that matches nothing', async () => {
    const { result } = await mountDashboard()
    act(() => result.current.openSearch())
    act(() => result.current.setSearchQuery('zzz'))
    await waitFor(() => expect(result.current.searchRows).toEqual([]))
  })

  // The sort chips keep working while the field is open: the ranking reorders
  // between tiers, the sort reorders inside one.
  it('re-sorts within a tier when a sort chip is pressed', async () => {
    const { result } = await mountDashboard()
    act(() => result.current.openSearch())
    act(() => result.current.setSearchQuery('costco'))
    await waitFor(() => expect(ids(result.current.searchRows)).toEqual([1, 3]))

    // Amount descending puts id 3 ($40) above id 1 ($10) in `rows` — but id 1
    // is still the exact match, so the tiers keep it on top.
    act(() => result.current.onSortPress('amount'))
    await waitFor(() => expect(ids(result.current.rows)).toEqual([2, 3, 1]))
    expect(ids(result.current.searchRows)).toEqual([1, 3])
  })

  it('leaves the budget drill-downs alone', async () => {
    const { result } = await mountDashboard()
    act(() => result.current.openSearch())
    act(() => result.current.setSearchQuery('costco'))
    // Search is a List-view concern only; a category's own rows are unfiltered.
    await waitFor(() => expect(result.current.transactionsForCategory(31).length).toBe(3))
  })

  it('clears the query when the field closes', async () => {
    const { result } = await mountDashboard()
    act(() => result.current.openSearch())
    act(() => result.current.setSearchQuery('costco'))
    await waitFor(() => expect(result.current.searchQuery).toBe('costco'))

    act(() => result.current.closeSearch())
    expect(result.current.searchQuery).toBe('')
    expect(result.current.searchRows).toBe(result.current.rows)
  })

  // Stepping the month normally drops back to the Budgets overview. A user
  // mid-search has already said what they are looking at, so the reset would
  // hide the field and its results before they could be read — and with it,
  // any sense in which the query "survives" the step.
  describe('stepping the month', () => {
    it('resets to the Budgets view when no search is open', async () => {
      const { result } = await mountDashboard()
      act(() => result.current.onViewChange('list'))
      expect(result.current.view).toBe('list')

      act(() => result.current.changeMonth(-1))
      await waitFor(() => expect(result.current.view).toBe('budgets'))
    })

    it('stays in List with the query intact while searching', async () => {
      const { result } = await mountDashboard()
      act(() => result.current.onViewChange('list'))
      act(() => result.current.openSearch())
      act(() => result.current.setSearchQuery('costco'))

      act(() => result.current.changeMonth(-1))

      await waitFor(() => {
        expect(result.current.view).toBe('list')
        expect(result.current.searchQuery).toBe('costco')
        expect(result.current.searching).toBe(true)
      })
    })

    it('does the same jumping to the current month', async () => {
      const { result } = await mountDashboard()
      act(() => result.current.onViewChange('list'))
      act(() => result.current.openSearch())
      act(() => result.current.setSearchQuery('costco'))

      act(() => result.current.goToCurrentMonth())

      await waitFor(() => {
        expect(result.current.view).toBe('list')
        expect(result.current.searchQuery).toBe('costco')
      })
    })
  })

  // A new row whose merchant does not answer the live query would be filtered
  // straight back out, leaving the post-add confirmation scrolling to a row
  // that is not rendered.
  it('clears the search after a successful add', async () => {
    const { result } = await mountDashboard()
    act(() => result.current.openSearch())
    act(() => result.current.setSearchQuery('costco'))

    act(() => {
      result.current.setMerchant('Target')
      result.current.setAmount('12.00')
      result.current.setDate('2026-12-14')
      result.current.setCategoryId(31)
    })
    await waitFor(() => expect(result.current.canAdd).toBe(true))

    await act(async () => {
      await result.current.onSubmit({ preventDefault: () => {} } as React.FormEvent)
    })

    // The sheet's confirmation hold is what flips the view and clears the
    // search; it is a 600ms timeout, so the assertion waits for it.
    await waitFor(
      () => {
        expect(result.current.view).toBe('list')
        expect(result.current.searching).toBe(false)
        expect(result.current.searchQuery).toBe('')
      },
      { timeout: 2000 },
    )
  })
})
