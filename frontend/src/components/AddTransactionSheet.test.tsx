import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { MONTH_SHORT_NAMES, formatMonthLabel } from '../month'
import { aCategory } from '../test/factories'
import { AddTransactionSheet } from './AddTransactionSheet'

const netCategory = aCategory()

function renderSheet(overrides: Partial<Parameters<typeof AddTransactionSheet>[0]> = {}) {
  const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault())
  const props = {
    open: true,
    status: 'idle' as const,
    canSubmit: true,
    onClose: vi.fn(),
    onSubmit,
    merchantInputRef: { current: null },
    merchant: 'Fidelity',
    setMerchant: vi.fn(),
    merchants: [],
    onAcceptMerchant: vi.fn(),
    amount: '500.00',
    setAmount: vi.fn(),
    date: '2026-12-12',
    setDate: vi.fn(),
    recurringType: 'ONE_TIME' as const,
    setRecurringType: vi.fn(),
    recurringEndMonth: '',
    setRecurringEndMonth: vi.fn(),
    preTax: false,
    setPreTax: vi.fn(),
    categories: [netCategory],
    selectedCategory: 31 as number | null,
    setCategoryId: vi.fn(),
    onAddCategory: vi.fn(),
    ...overrides,
  }
  render(<AddTransactionSheet {...props} />)
  return { onSubmit }
}

const addButton = () => screen.getByRole('button', { name: 'Add' })

describe('AddTransactionSheet', () => {
  it('submits a complete entry', async () => {
    const { onSubmit } = renderSheet()
    expect(addButton()).toBeEnabled()
    await userEvent.click(addButton())
    expect(onSubmit).toHaveBeenCalledOnce()
  })

  // The reported bug, at the surface the user actually touched. With Pre-tax
  // checked and no pre-tax category, the form cannot be submitted — and the
  // button used to stay live and swallow the tap, reporting nothing.
  describe('when the entry cannot be filed', () => {
    it('disables Add', () => {
      renderSheet({ canSubmit: false, preTax: true, categories: [], selectedCategory: null })
      expect(addButton()).toBeDisabled()
    })

    it('swallows no tap silently — onSubmit is never reached', async () => {
      const { onSubmit } = renderSheet({
        canSubmit: false,
        preTax: true,
        categories: [],
        selectedCategory: null,
      })
      await userEvent.click(addButton())
      expect(onSubmit).not.toHaveBeenCalled()
    })

    it('says why, naming the pre-tax side', () => {
      renderSheet({ canSubmit: false, preTax: true, categories: [], selectedCategory: null })
      expect(screen.getByText(/no pre-tax categories yet/i)).toBeInTheDocument()
    })

    it('names the plain side when the whole list is empty', () => {
      renderSheet({ canSubmit: false, categories: [], selectedCategory: null })
      expect(screen.getByText(/^No categories yet/i)).toBeInTheDocument()
    })
  })

  it('shows no empty-list hint once a category exists', () => {
    renderSheet()
    expect(screen.queryByText(/categories yet/i)).not.toBeInTheDocument()
  })

  // The two disabled states must stay distinguishable: an in-flight write keeps
  // the button at full strength and reads "Adding…", while an incomplete form
  // dims it. Collapsing them would make a normal save look broken.
  it('reads "Adding…" while the write is in flight, undimmed', () => {
    renderSheet({ status: 'saving' })
    const button = screen.getByRole('button', { name: 'Adding…' })
    expect(button).toBeDisabled()
    expect(button.className).not.toMatch(/opacity-40/)
  })

  it('dims the button only for an incomplete form', () => {
    renderSheet({ canSubmit: false, selectedCategory: null, categories: [] })
    expect(addButton().className).toMatch(/opacity-40/)
  })

  // `<input type="month">` had no picker at all on desktop Safari and Firefox,
  // which is the whole reason MonthField exists. These pin the field's contract
  // at this call site: optional, month-only, and never earlier than the
  // spending date the entry already carries.
  describe('the recurring end month', () => {
    const endsField = (name: string) => screen.getByRole('button', { name: `Ends ${name}` })

    it('is absent on a one-time entry', () => {
      renderSheet()
      expect(screen.queryByRole('button', { name: /^Ends/ })).not.toBeInTheDocument()
    })

    it('starts unset and says the series has no end', () => {
      renderSheet({ recurringType: 'RECURRING' })
      expect(endsField('No end date')).toBeInTheDocument()
      expect(screen.getByText(/Posts on the 12th of every month, until ended\./)).toBeInTheDocument()
    })

    it('reports a picked month as YYYY-MM', async () => {
      const setRecurringEndMonth = vi.fn()
      renderSheet({ recurringType: 'RECURRING', setRecurringEndMonth })
      await userEvent.click(endsField('No end date'))
      await userEvent.click(screen.getByRole('button', { name: MONTH_SHORT_NAMES[11] }))
      expect(setRecurringEndMonth).toHaveBeenCalledExactlyOnceWith('2026-12')
    })

    it('names the end month in words, in the field and in the helper text', () => {
      renderSheet({ recurringType: 'RECURRING', recurringEndMonth: '2027-03' })
      const march = formatMonthLabel('2027-03')
      expect(endsField(march)).toBeInTheDocument()
      expect(screen.getByText(new RegExp(`through ${march}\\.`))).toBeInTheDocument()
      expect(screen.queryByText(/2027-03/)).not.toBeInTheDocument()
    })

    // An end before the start is a 400 from the backend. The cells that would
    // earn it are not tappable, so the error is unreachable from here.
    it('refuses a month before the spending date', async () => {
      const setRecurringEndMonth = vi.fn()
      renderSheet({ recurringType: 'RECURRING', setRecurringEndMonth })
      await userEvent.click(endsField('No end date'))
      expect(screen.getByRole('button', { name: MONTH_SHORT_NAMES[10] })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Previous year' })).toBeDisabled()
      await userEvent.click(screen.getByRole('button', { name: MONTH_SHORT_NAMES[10] }))
      expect(setRecurringEndMonth).not.toHaveBeenCalled()
    })
  })
})
