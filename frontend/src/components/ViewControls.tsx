import type { Sort } from '../sort'
import { SearchField } from './SearchField'
import { SearchIcon, SlidersIcon } from './icons'
import { SortChip } from './SortChip'
import type { View } from './ViewToggle'
import { ViewToggle } from './ViewToggle'

/** The dashboard's section header row: the view toggle on the left and the
 *  current view's own controls on the right — the budget editor's icon, or
 *  List's two sort chips plus search. The toggle names the section itself, so
 *  a separate "BUDGETS"/"TRANSACTIONS" eyebrow caption above it would be
 *  redundant.
 *
 *  While search is open the whole row becomes the field, sticking to the top
 *  of the viewport: the field, the results and the keyboard have to be
 *  readable together, and this page has no inner scroll container to pin
 *  anything against.
 *
 *  **The row wraps, and must.** Its widest state — the three-option toggle
 *  plus Date, Amount and the magnifier — is about 460px of controls, which no
 *  phone can show on one line; held on one line by `shrink-0` it pushed search
 *  off the right edge of a 375px screen entirely, where nobody could tap it.
 *  Nothing here may shrink instead: every child is a 44px tap target with a
 *  label that has to stay readable. So the controls drop to a second line and
 *  stay right-aligned (`ms-auto`), and rejoin the toggle's line as soon as the
 *  viewport can hold both. Opening search therefore collapses two lines into
 *  one on a phone; the scroll-to-top that comes with it hides the shift. */
export function ViewControls({
  view,
  onViewChange,
  editingBudgets,
  onToggleBudgetEditor,
  sort,
  onSortPress,
  searching,
  onOpenSearch,
  searchQuery,
  onSearchQueryChange,
  onCloseSearch,
  searchResultCount,
  monthLabel,
}: {
  view: View
  onViewChange: (v: View) => void
  editingBudgets: boolean
  onToggleBudgetEditor: () => void
  sort: Sort
  onSortPress: (key: Sort['key']) => void
  searching: boolean
  onOpenSearch: () => void
  searchQuery: string
  onSearchQueryChange: (q: string) => void
  onCloseSearch: () => void
  searchResultCount: number
  monthLabel: string
}) {
  return (
    <div
      className={`flex min-h-11 flex-wrap items-center gap-x-2 gap-y-1 ${
        searching ? 'sticky top-0 z-10 bg-bg-grouped py-1' : ''
      }`}
    >
      {searching ? (
        <SearchField
          query={searchQuery}
          onQueryChange={onSearchQueryChange}
          onClose={onCloseSearch}
          resultCount={searchResultCount}
          monthLabel={monthLabel}
        />
      ) : (
        <>
          <ViewToggle value={view} onChange={onViewChange} />
          {view === 'budgets' ? (
            // One icon for the whole section rather than an edit control per
            // row: setting limits is a thing done occasionally, and it wants
            // one screen where every category is visible at once.
            <button
              type="button"
              onClick={onToggleBudgetEditor}
              aria-label={editingBudgets ? 'Close budget editor' : 'Edit budgets'}
              aria-expanded={editingBudgets}
              className={`-mr-2 ms-auto flex size-11 shrink-0 items-center justify-center rounded-full transition-colors duration-200 ease-out focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${
                editingBudgets ? 'bg-accent/12 text-accent-text' : 'text-accent-text hover:bg-surface-raised'
              }`}
            >
              <SlidersIcon />
            </button>
          ) : view === 'list' ? (
            <div className="-mr-2 ms-auto flex shrink-0 items-center gap-1">
              <SortChip
                label="Date"
                active={sort.key === 'date'}
                dir={sort.dir}
                onClick={() => onSortPress('date')}
              />
              <SortChip
                label="Amount"
                active={sort.key === 'amount'}
                dir={sort.dir}
                onClick={() => onSortPress('amount')}
              />
              {/* Secondary action, so it takes the bg-accent/12 tint the
                  budget editor's icon and an inactive SortChip use — the
                  filled pill is reserved for the one primary action, "+". */}
              <button
                type="button"
                onClick={onOpenSearch}
                aria-label="Search transactions"
                className="flex size-11 shrink-0 items-center justify-center rounded-full text-accent-text transition-colors duration-200 ease-out hover:bg-surface-raised focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
              >
                <SearchIcon />
              </button>
            </div>
          ) : (
            // Money Flow is a chart, not a list — nothing to sort or edit here.
            null
          )}
        </>
      )}
    </div>
  )
}
