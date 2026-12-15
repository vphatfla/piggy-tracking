import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { SearchField } from './SearchField'

function renderField(overrides: Partial<Parameters<typeof SearchField>[0]> = {}) {
  const onQueryChange = vi.fn()
  const onClose = vi.fn()
  const props = {
    query: '',
    onQueryChange,
    onClose,
    resultCount: 3,
    monthLabel: 'December 2026',
    ...overrides,
  }
  render(<SearchField {...props} />)
  return { onQueryChange, onClose }
}

const field = () => screen.getByRole('searchbox', { name: 'Search transactions' })

describe('SearchField', () => {
  it('names the month it searches', () => {
    renderField()
    expect(field()).toHaveAttribute('placeholder', 'Search December 2026')
  })

  // The field opens because the user tapped the magnifier. Making them tap
  // again to type would be a second tap for nothing.
  it('takes focus on open', () => {
    renderField()
    expect(field()).toHaveFocus()
  })

  it('reports each keystroke', async () => {
    const { onQueryChange } = renderField()
    await userEvent.type(field(), 'cos')
    // Controlled and re-rendered by the parent, so each keystroke arrives on
    // its own rather than accumulating here.
    expect(onQueryChange).toHaveBeenCalledTimes(3)
    expect(onQueryChange).toHaveBeenLastCalledWith('s')
  })

  it('closes on Cancel', async () => {
    const { onClose } = renderField()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledOnce()
  })

  // Two steps, the way iOS behaves: the first Escape empties the field and
  // leaves it open to retype in, the second gives up on searching entirely.
  describe('Escape', () => {
    it('clears a non-empty field without closing', async () => {
      const { onQueryChange, onClose } = renderField({ query: 'costco' })
      await userEvent.type(field(), '{Escape}')
      expect(onQueryChange).toHaveBeenCalledWith('')
      expect(onClose).not.toHaveBeenCalled()
    })

    it('closes an empty field', async () => {
      const { onClose } = renderField({ query: '' })
      await userEvent.type(field(), '{Escape}')
      expect(onClose).toHaveBeenCalledOnce()
    })
  })

  describe('the clear button', () => {
    it('is absent while the field is empty', () => {
      renderField({ query: '' })
      expect(screen.queryByRole('button', { name: 'Clear search' })).not.toBeInTheDocument()
    })

    it('empties the field without closing it', async () => {
      const { onQueryChange, onClose } = renderField({ query: 'costco' })
      await userEvent.click(screen.getByRole('button', { name: 'Clear search' }))
      expect(onQueryChange).toHaveBeenCalledWith('')
      expect(onClose).not.toHaveBeenCalled()
    })
  })

  // The result count is the only feedback a screen reader gets as the list
  // re-filters underneath; the rows themselves are outside this component.
  describe('the result count', () => {
    it('is silent until something is typed', () => {
      renderField({ query: '', resultCount: 3 })
      expect(screen.queryByRole('status')).toBeEmptyDOMElement()
    })

    it('announces how many rows matched', () => {
      renderField({ query: 'cos', resultCount: 3 })
      expect(screen.getByRole('status')).toHaveTextContent('3 results')
    })

    it('says "result" for exactly one', () => {
      renderField({ query: 'costco', resultCount: 1 })
      expect(screen.getByRole('status')).toHaveTextContent('1 result')
    })

    it('says so when nothing matched', () => {
      renderField({ query: 'zzz', resultCount: 0 })
      expect(screen.getByRole('status')).toHaveTextContent('No results')
    })
  })

  // The field lives inside no form today, but every other button in this app
  // is explicit about this — a bare button defaults to submit, which is how
  // MonthField's buttons once posted an incomplete transaction.
  it('declares every button as type="button"', () => {
    renderField({ query: 'costco' })
    for (const button of screen.getAllByRole('button')) {
      expect(button).toHaveAttribute('type', 'button')
    }
  })
})
