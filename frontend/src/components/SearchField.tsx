import { useEffect, useRef } from 'react'
import { CloseIcon, SearchIcon } from './icons'

/** The List view's search field: a rounded input with the magnifier inside it
 *  and a Cancel button beside it — iOS's own search-bar shape.
 *
 *  Presentational and fully controlled, like `AddTransactionSheet`: the query
 *  lives in `useDashboard` because the filter it drives does. The only state
 *  here is the focus effect below, which has nowhere else to live — the
 *  component mounts when the field opens, so mounting *is* the event. */
export function SearchField({
  query,
  onQueryChange,
  onClose,
  resultCount,
  monthLabel,
}: {
  query: string
  onQueryChange: (q: string) => void
  onClose: () => void
  /** How many rows the current query matched. Only read while `query` is
   *  non-empty — with an empty field the list is simply the whole month, and
   *  announcing its length would say nothing a user asked for. */
  resultCount: number
  /** The month in view, so the placeholder can say what is being searched.
   *  Search never reaches past the month the client has fetched. */
  monthLabel: string
}) {
  const inputRef = useRef<HTMLInputElement>(null)

  // The field opened because the user tapped the magnifier; making them tap
  // again to type would be a second tap for nothing. On iOS this is also what
  // raises the keyboard, which the sticky layout above is built around.
  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  // Two steps, matching iOS: the first Escape empties the field and leaves it
  // open to retype in, the second gives up on searching. One step would make
  // a typo cost the whole field.
  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key !== 'Escape') return
    e.preventDefault()
    if (query) onQueryChange('')
    else onClose()
  }

  const countLabel =
    resultCount === 0 ? 'No results' : resultCount === 1 ? '1 result' : `${resultCount} results`

  return (
    <div className="flex min-h-11 w-full items-center gap-2">
      <div className="flex min-w-0 flex-1 items-center gap-2 rounded-control bg-surface-raised px-3">
        <span className="shrink-0 text-label-tertiary">
          <SearchIcon />
        </span>
        <input
          ref={inputRef}
          type="search"
          role="searchbox"
          aria-label="Search transactions"
          placeholder={`Search ${monthLabel}`}
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          onKeyDown={onKeyDown}
          // Without these iOS capitalises and autocorrects a merchant name as
          // it is typed, which is exactly the text that has to stay literal.
          autoCapitalize="none"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="search"
          className="min-h-11 min-w-0 flex-1 bg-transparent text-body text-label placeholder:text-label-tertiary focus:outline-none [&::-webkit-search-cancel-button]:hidden"
        />
        {/* Drawn by us: Tailwind's reset leaves the platform's own clear
            button in place but unstyled, and on desktop it sits at the wrong
            size for a 44px row — hence the -webkit-search-cancel-button rule
            above. */}
        {query && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => onQueryChange('')}
            className="-mr-1 flex size-11 shrink-0 items-center justify-center rounded-full text-label-tertiary transition-colors duration-200 ease-out hover:text-label focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          >
            <CloseIcon />
          </button>
        )}
      </div>
      <button
        type="button"
        onClick={onClose}
        className="min-h-11 shrink-0 px-1 text-body font-semibold text-accent-text transition-opacity duration-200 ease-out hover:opacity-80 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
      >
        Cancel
      </button>
      {/* The rows re-filter silently underneath this, outside the component —
          this line is the only thing that tells a screen reader the list
          changed at all. Empty while the field is, so opening it announces
          nothing. */}
      <span role="status" aria-live="polite" className="sr-only">
        {query ? countLabel : ''}
      </span>
    </div>
  )
}
