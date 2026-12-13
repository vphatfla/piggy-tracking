import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Category, Session } from '../api'
import { aCategory } from '../test/factories'
import { useDashboard } from './useDashboard'

// The whole api module is stubbed: this spec is about one derived boolean, and
// `useDashboard` fires eight requests on mount that have nothing to do with it.
vi.mock('../api', () => ({
  getTransactions: vi.fn(async () => []),
  getCategories: vi.fn(async () => mockCategories),
  getBudgets: vi.fn(async () => []),
  getBudgetsExist: vi.fn(async () => false),
  getReceipts: vi.fn(async () => []),
  getIncomes: vi.fn(async () => []),
  getMerchants: vi.fn(async () => []),
  getMyShare: vi.fn(async () => null),
  getMyInvite: vi.fn(async () => null),
  createTransaction: vi.fn(),
  createRecurringTransaction: vi.fn(),
  createCategory: vi.fn(),
  updateCategory: vi.fn(),
  deleteCategory: vi.fn(),
  createIncome: vi.fn(),
  updateIncome: vi.fn(),
  deleteIncome: vi.fn(),
  updateRecurringIncomeAmount: vi.fn(),
  createShare: vi.fn(),
  updateShare: vi.fn(),
  deleteShare: vi.fn(),
  createInvite: vi.fn(),
  cancelInvite: vi.fn(),
  shareMessage: vi.fn(() => ''),
  ApiError: class extends Error {},
}))

/** The shape production was actually in when this bug was reported: every
 *  category net, none pre-tax. */
let mockCategories: Category[] = []

const netCategory = aCategory()

const session = {
  accessToken: 'test-token',
  user: { id: 1, email: 'test@example.com', firstName: 'Test', lastName: 'User' },
} as unknown as Session

async function mountDashboard() {
  const hook = renderHook(() => useDashboard(session))
  await waitFor(() => expect(hook.result.current.categories.length).toBe(mockCategories.length))
  return hook
}

/** Fill every field except the category, which is what the pre-tax checkbox
 *  controls. Leaves `canAdd` resting on `selectedCategory` alone. */
function fillForm(result: { current: ReturnType<typeof useDashboard> }) {
  act(() => {
    result.current.setMerchant('Fidelity')
    result.current.setAmount('500.00')
    result.current.setDate('2026-12-12')
  })
}

describe('canAdd', () => {
  beforeEach(() => {
    mockCategories = [netCategory]
  })

  it('is true for a complete net entry', async () => {
    const { result } = await mountDashboard()
    fillForm(result)
    await waitFor(() => expect(result.current.canAdd).toBe(true))
  })

  // The reported bug. Checking Pre-tax narrows the picker to the pre-tax side;
  // with no pre-tax category there is nothing to select, so the entry cannot be
  // filed. `canAdd` has to say so, because it is what disables the Add button —
  // when it didn't, the button stayed live and a tap silently did nothing.
  it('is false once Pre-tax is checked and no pre-tax category exists', async () => {
    const { result } = await mountDashboard()
    fillForm(result)
    await waitFor(() => expect(result.current.canAdd).toBe(true))

    act(() => result.current.setAddPreTax(true))

    await waitFor(() => {
      expect(result.current.selectedCategory).toBeNull()
      expect(result.current.canAdd).toBe(false)
    })
  })

  it('is true again once a pre-tax category is available', async () => {
    mockCategories = [netCategory, aCategory({ id: 40, name: 'Pre-tax 401k', preTax: true })]
    const { result } = await mountDashboard()
    fillForm(result)

    act(() => result.current.setAddPreTax(true))

    await waitFor(() => {
      expect(result.current.selectedCategory).toBe(40)
      expect(result.current.canAdd).toBe(true)
    })
  })

  // `canAdd` exists to be the *same* expression the guard uses. If the two ever
  // drift again, this is what catches it: a submit while it is false must not
  // reach the API at all.
  it('makes onSubmit a no-op while it is false', async () => {
    const { createTransaction } = await import('../api')
    const { result } = await mountDashboard()
    fillForm(result)
    act(() => result.current.setAddPreTax(true))
    await waitFor(() => expect(result.current.canAdd).toBe(false))

    await act(async () => {
      await result.current.onSubmit({ preventDefault: () => {} } as React.FormEvent)
    })

    expect(createTransaction).not.toHaveBeenCalled()
    expect(result.current.addStatus).toBe('idle')
  })

  it.each([
    ['merchant', () => ({ setMerchant: '' })],
    ['amount', () => ({ setAmount: '' })],
  ])('is false with an empty %s', async (_field, blank) => {
    const { result } = await mountDashboard()
    fillForm(result)
    await waitFor(() => expect(result.current.canAdd).toBe(true))

    const [setter, value] = Object.entries(blank())[0] as ['setMerchant' | 'setAmount', string]
    act(() => result.current[setter](value))

    await waitFor(() => expect(result.current.canAdd).toBe(false))
  })
})
