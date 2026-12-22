import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ViewControls } from './ViewControls'

function renderControls(overrides: Partial<Parameters<typeof ViewControls>[0]> = {}) {
  const onViewChange = vi.fn()
  const onToggleBudgetEditor = vi.fn()
  const onSortPress = vi.fn()
  const onOpenSearch = vi.fn()
  const onSearchQueryChange = vi.fn()
  const onCloseSearch = vi.fn()
  const props = {
    view: 'list' as const,
    onViewChange,
    editingBudgets: false,
    onToggleBudgetEditor,
    sort: { key: 'date' as const, dir: 'desc' as const },
    onSortPress,
    searching: false,
    onOpenSearch,
    searchQuery: '',
    onSearchQueryChange,
    onCloseSearch,
    searchResultCount: 0,
    monthLabel: 'December 2026',
    ...overrides,
  }
  const { container } = render(<ViewControls {...props} />)
  return { container, onViewChange, onToggleBudgetEditor, onSortPress, onOpenSearch, onCloseSearch }
}

const row = (container: HTMLElement) => container.firstElementChild as HTMLElement
const searchButton = () => screen.getByRole('button', { name: 'Search transactions' })

describe('ViewControls', () => {
  it('shows List view its two sort chips and the magnifier', () => {
    renderControls()
    expect(screen.getByRole('button', { name: /Date/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Amount/ })).toBeInTheDocument()
    expect(searchButton()).toBeInTheDocument()
  })

  it('opens search from the magnifier', async () => {
    const { onOpenSearch } = renderControls()
    await userEvent.click(searchButton())
    expect(onOpenSearch).toHaveBeenCalledOnce()
  })

  // The regression this file exists for. The toggle plus Date, Amount and the
  // magnifier is ~460px of 44px tap targets, so on a 375px phone the row has
  // to drop to a second line. Held on one line it pushed the magnifier off the
  // right edge, where nobody could tap it. jsdom has no layout, so the rule is
  // pinned as the class that enforces it.
  it('wraps rather than pushing a control off the screen edge', () => {
    const { container } = renderControls()
    expect(row(container).className).toMatch(/\bflex-wrap\b/)
    // justify-between would re-spread the two lines; ms-auto right-aligns the
    // controls on whichever line they land on.
    expect(row(container).className).not.toMatch(/\bjustify-between\b/)
    expect(searchButton().closest('div')?.className).toMatch(/\bms-auto\b/)
  })

  // Nothing in this row may shrink instead of wrapping: each child is a 44px
  // tap target whose label has to stay readable at full size.
  it('keeps the List controls at full size', () => {
    renderControls()
    expect(searchButton().closest('div')?.className).toMatch(/\bshrink-0\b/)
  })

  it('gives Budgets the editor icon and no sort chips', () => {
    const { container } = renderControls({ view: 'budgets' })
    expect(screen.getByRole('button', { name: 'Edit budgets' }).className).toMatch(/\bms-auto\b/)
    expect(screen.queryByRole('button', { name: 'Search transactions' })).not.toBeInTheDocument()
    expect(row(container).className).toMatch(/\bflex-wrap\b/)
  })

  // Money Flow is a chart — nothing to sort, search or edit.
  it('gives Money Flow no controls at all', () => {
    renderControls({ view: 'flow' })
    expect(screen.queryByRole('button', { name: 'Search transactions' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Edit budgets' })).not.toBeInTheDocument()
  })

  it('replaces the whole row with the field while searching', () => {
    const { container } = renderControls({ searching: true })
    expect(screen.getByRole('searchbox', { name: 'Search transactions' })).toBeInTheDocument()
    // The toggle is gone, so the field owns the full width.
    expect(screen.queryByRole('radiogroup', { name: 'View' })).not.toBeInTheDocument()
    expect(row(container).className).toMatch(/\bsticky\b/)
  })
})
