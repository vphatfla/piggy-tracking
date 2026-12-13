export function StepButton({
  label,
  onClick,
  disabled = false,
  children,
}: {
  label: string
  onClick: () => void
  /** Used by MonthField's year arrows, where a `min` can put a whole year out
   *  of reach. The dashboard's month stepper is never disabled — see the
   *  comment at its call site. */
  disabled?: boolean
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className="flex size-11 items-center justify-center rounded-full text-accent-text transition-colors duration-200 ease-out hover:bg-surface-raised disabled:opacity-40 disabled:hover:bg-transparent focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
    >
      {children}
    </button>
  )
}
