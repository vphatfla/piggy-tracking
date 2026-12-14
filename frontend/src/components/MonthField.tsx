import { useState } from 'react'
import { usePopoverMenu } from '../hooks/usePopoverMenu'
import { MONTH_SHORT_NAMES, currentMonth, formatMonthLabel, monthOf, monthParts } from '../month'
import { inputClasses } from '../ui'
import { Chevron, ChevronDown } from './icons'
import { StepButton } from './StepButton'

/** A month-and-year field, drawn by us rather than by the browser.
 *
 *  `<input type="month">` is only fully implemented on mobile and on desktop
 *  Chrome: desktop Safari and Firefox render it as a bare text box with no
 *  picker, showing the raw `yyyy-mm` string next to a `type="date"` field that
 *  *does* get one. This is that control, identical everywhere — a 12-cell grid
 *  with year arrows, speaking the same `"YYYY-MM"` strings `month.ts` owns.
 *
 *  The grid is an **inline expanding panel**, not a floating popover, for the
 *  reason Sheet.tsx's comment gives for EditPanel and BudgetEditor: it edits
 *  something already on screen. It is also the only shape that survives
 *  `IncomeRow`, whose card wrapper is `overflow-hidden` and would clip an
 *  absolutely positioned panel at the card edge. */
export function MonthField({
  id,
  labelledBy,
  value,
  onChange,
  min,
  clearable = false,
  clearLabel = 'No end date',
}: {
  id: string
  /** id of the visible label text beside the field. The trigger names itself
   *  with that *and* its own value, so the accessible name is "Ends December
   *  2026" rather than either half alone. */
  labelledBy: string
  /** `"YYYY-MM"`, or `''` — which only `clearable` fields can reach. */
  value: string
  onChange: (v: string) => void
  /** Earliest selectable month, inclusive. Earlier cells render disabled, so
   *  the backend's "endMonth before the start month" 400 is unreachable. */
  min?: string
  clearable?: boolean
  clearLabel?: string
}) {
  const { open, setOpen, containerRef, triggerRef } = usePopoverMenu<HTMLDivElement, HTMLButtonElement>()
  const [viewYear, setViewYear] = useState(() => monthParts(value || min || currentMonth()).year)

  const selected = value ? monthParts(value) : null

  function close() {
    setOpen(false)
    triggerRef.current?.focus()
  }

  function pick(month: string) {
    onChange(month)
    close()
  }

  return (
    <div ref={containerRef} className="min-w-0 flex-1">
      <button
        ref={triggerRef}
        id={id}
        type="button"
        onClick={() => {
          // Set from the event that opens the panel, not from an effect keyed
          // on `open` — the same distinction `changeMonth` makes in
          // useDashboard. Reopening always lands on the chosen month's year.
          if (!open) setViewYear(monthParts(value || min || currentMonth()).year)
          setOpen((o) => !o)
        }}
        aria-haspopup="true"
        aria-expanded={open}
        aria-labelledby={`${labelledBy} ${id}`}
        className={`${inputClasses} flex w-full items-center justify-between gap-2 text-left focus-visible:outline-none`}
      >
        <span className={value ? 'text-label' : 'text-label-tertiary'}>
          {value ? formatMonthLabel(value) : clearLabel}
        </span>
        <span className={`shrink-0 text-label-tertiary transition-transform duration-200 ease-out ${open ? 'rotate-180' : ''}`}>
          <ChevronDown />
        </span>
      </button>

      {open && (
        <div className="mt-1 rounded-card bg-surface-raised p-2 shadow-card">
          <div className="flex items-center justify-between">
            <StepButton label="Previous year" onClick={() => setViewYear((y) => y - 1)} disabled={!!min && viewYear - 1 < monthParts(min).year}>
              <Chevron dir="left" />
            </StepButton>
            <span className="text-headline font-semibold tabular-nums text-label">{viewYear}</span>
            <StepButton label="Next year" onClick={() => setViewYear((y) => y + 1)}>
              <Chevron dir="right" />
            </StepButton>
          </div>

          <div className="mt-1 grid grid-cols-4 gap-1">
            {MONTH_SHORT_NAMES.map((name, i) => {
              const month = monthOf(viewYear, i + 1)
              const isSelected = selected !== null && selected.year === viewYear && selected.month === i + 1
              return (
                <button
                  key={name}
                  type="button"
                  onClick={() => pick(month)}
                  disabled={!!min && month < min}
                  aria-pressed={isSelected}
                  className={`flex min-h-11 items-center justify-center rounded-full px-2 text-subheadline font-semibold transition-colors duration-200 ease-out disabled:opacity-40 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${
                    isSelected ? 'bg-accent/12 text-accent-text' : 'text-label hover:bg-surface'
                  }`}
                >
                  {name}
                </button>
              )
            })}
          </div>

          {clearable && (
            <button
              type="button"
              onClick={() => {
                onChange('')
                close()
              }}
              className="mt-1 flex min-h-11 w-full items-center justify-center rounded-control text-subheadline font-semibold text-accent-text transition-colors duration-200 ease-out hover:bg-surface focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
            >
              {clearLabel}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
