import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { MONTH_SHORT_NAMES, formatMonthLabel } from '../month'
import { MonthField } from './MonthField'

// Derived, not spelled out: both the grid cells and the trigger text come from
// Intl, so hard-coded English would pin these specs to the machine's locale.
const DECEMBER_2026 = formatMonthLabel('2026-12')
const JAN = MONTH_SHORT_NAMES[0]
const MAR = MONTH_SHORT_NAMES[2]
const MAY = MONTH_SHORT_NAMES[4]
const JUN = MONTH_SHORT_NAMES[5]
const DEC = MONTH_SHORT_NAMES[11]

function renderField(overrides: Partial<Parameters<typeof MonthField>[0]> = {}) {
  const onChange = vi.fn()
  render(
    <>
      <span id="ends-label">Ends</span>
      <MonthField id="ends" labelledBy="ends-label" value="2026-12" onChange={onChange} {...overrides} />
    </>,
  )
  return { onChange }
}

/** The accessible name is the label plus the current value, so one query covers
 *  both halves of what the trigger is meant to say. */
const trigger = (name = `Ends ${DECEMBER_2026}`) => screen.getByRole('button', { name })

describe('MonthField', () => {
  it('shows the month in words, not as a raw YYYY-MM string', () => {
    renderField()
    expect(trigger()).toBeInTheDocument()
    expect(screen.queryByText('2026-12')).not.toBeInTheDocument()
  })

  it('names the empty value rather than going blank', () => {
    renderField({ value: '', clearable: true })
    expect(trigger('Ends No end date')).toBeInTheDocument()
  })

  it('opens a grid of all twelve months', async () => {
    renderField()
    expect(screen.queryByRole('button', { name: JAN })).not.toBeInTheDocument()
    await userEvent.click(trigger())
    expect(trigger()).toHaveAttribute('aria-expanded', 'true')
    for (const name of MONTH_SHORT_NAMES) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument()
    }
  })

  it('marks the current value in the grid', async () => {
    renderField()
    await userEvent.click(trigger())
    expect(screen.getByRole('button', { name: DEC })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: JAN })).toHaveAttribute('aria-pressed', 'false')
  })

  it('reports a pick as YYYY-MM and closes', async () => {
    const { onChange } = renderField()
    await userEvent.click(trigger())
    await userEvent.click(screen.getByRole('button', { name: MAR }))
    expect(onChange).toHaveBeenCalledExactlyOnceWith('2026-03')
    expect(screen.queryByRole('button', { name: MAR })).not.toBeInTheDocument()
  })

  it('moves the grid a year at a time without reporting anything', async () => {
    const { onChange } = renderField()
    await userEvent.click(trigger())
    await userEvent.click(screen.getByRole('button', { name: 'Next year' }))
    expect(screen.getByText('2027')).toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: MAR }))
    expect(onChange).toHaveBeenCalledExactlyOnceWith('2027-03')
  })

  // The backend 400s an endMonth before the start month. Disabling the cells
  // that would earn it makes the error unreachable instead of a round trip.
  describe('with a minimum month', () => {
    it('disables the months before it', async () => {
      renderField({ value: '2026-12', min: '2026-06' })
      await userEvent.click(trigger())
      expect(screen.getByRole('button', { name: MAY })).toBeDisabled()
      expect(screen.getByRole('button', { name: JUN })).toBeEnabled()
    })

    it('reports nothing when a disabled month is tapped', async () => {
      const { onChange } = renderField({ value: '2026-12', min: '2026-06' })
      await userEvent.click(trigger())
      await userEvent.click(screen.getByRole('button', { name: MAY }))
      expect(onChange).not.toHaveBeenCalled()
    })

    it('disables Previous year once the whole year is out of reach', async () => {
      renderField({ value: '2026-12', min: '2026-06' })
      await userEvent.click(trigger())
      expect(screen.getByRole('button', { name: 'Previous year' })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Next year' })).toBeEnabled()
    })
  })

  describe('clearing', () => {
    it('reports the empty string and closes', async () => {
      const { onChange } = renderField({ clearable: true })
      await userEvent.click(trigger())
      await userEvent.click(screen.getByRole('button', { name: 'No end date' }))
      expect(onChange).toHaveBeenCalledExactlyOnceWith('')
      expect(screen.queryByRole('button', { name: DEC })).not.toBeInTheDocument()
    })

    it('is absent on a required field', async () => {
      renderField()
      await userEvent.click(trigger())
      expect(screen.queryByRole('button', { name: 'No end date' })).not.toBeInTheDocument()
    })
  })

  it('closes on Escape and gives focus back to the trigger', async () => {
    renderField()
    await userEvent.click(trigger())
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('button', { name: DEC })).not.toBeInTheDocument()
    expect(trigger()).toHaveFocus()
  })

  it('closes on an outside tap', async () => {
    render(<p>elsewhere</p>)
    renderField()
    await userEvent.click(trigger())
    await userEvent.click(screen.getByText('elsewhere'))
    expect(screen.queryByRole('button', { name: DEC })).not.toBeInTheDocument()
  })

  // Every button here is `type="button"` on purpose. This field lives inside
  // AddTransactionSheet's <form>, where a bare button posts the entry — so
  // opening the grid, or stepping a year, would submit an incomplete form.
  it('never submits the surrounding form', async () => {
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault())
    const onChange = vi.fn()
    render(
      <form onSubmit={onSubmit}>
        <span id="ends-label">Ends</span>
        <MonthField id="ends" labelledBy="ends-label" value="2026-12" onChange={onChange} clearable />
      </form>,
    )
    await userEvent.click(trigger())
    await userEvent.click(screen.getByRole('button', { name: 'Next year' }))
    await userEvent.click(screen.getByRole('button', { name: MAR }))
    expect(onChange).toHaveBeenCalledExactlyOnceWith('2027-03')
    expect(onSubmit).not.toHaveBeenCalled()
  })
})
