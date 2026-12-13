import type { Category, Receipt, Transaction } from '../api'
import { formatDate, formatMoney } from '../format'
import { ChevronDown } from './icons'
import { EditPanel } from './EditPanel'

/** One transaction: a tap-to-expand row plus its EditPanel. Shared by the
 *  flat List view and a budget drill-down, so the two never drift apart —
 *  extracted rather than duplicated. `index` is local to whichever list the
 *  row is rendered in (it only drives the i===0 top-border rule). */
export function TransactionRow({
  transaction,
  index,
  receipt,
  open,
  onToggle,
  token,
  categories,
  onAddCategory,
  onSaved,
  onDeleted,
  showOwner,
  highlighted,
}: {
  transaction: Transaction
  index: number
  receipt: Receipt | undefined
  open: boolean
  onToggle: () => void
  token: string
  categories: Category[]
  onAddCategory: (name: string) => Promise<Category>
  onSaved: (updated: Transaction) => void
  onDeleted: (id: number) => void
  /** Whether to render `ownerName` at all — only meaningful (and only passed
   *  as true) while an active share exists. `ownerName` is always present on
   *  the transaction, but showing "You" on every row of an unshared account
   *  would be noise with nothing to distinguish it from. */
  showOwner: boolean
  /** Briefly true right after this row is added, so Dashboard.tsx can
   *  scroll it into view and have it announce itself visually without a
   *  second, separate toast. Fades on its own via the transition below —
   *  the caller just flips it back to false on a timer. */
  highlighted?: boolean
}) {
  const panelId = `txn-${transaction.id}-editor`

  return (
    // The separator sits on the inner row, not the <li>, so it is inset to
    // the text the way a grouped list is on iOS. The id makes the row
    // addressable by scrollIntoView for the highlighted-on-add case.
    <li id={`txn-row-${transaction.id}`} className={`pl-4 transition-colors duration-700 ${highlighted ? 'bg-success/15' : ''}`}>
      {/* A real <button>, not a div with onClick: Enter and Space then work
          with no extra code, and the row announces itself as expandable. The
          trailing chevron gives sighted users the same signal aria-expanded
          already gives assistive tech. */}
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={panelId}
        className={`flex min-h-15 w-full items-center gap-3 py-3 pr-4 text-left transition-colors duration-150 ease-out active:bg-surface-raised focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${
          index === 0 ? '' : 'border-t border-separator'
        }`}
      >
        <div className="min-w-0 flex-1">
          <p className="truncate text-headline font-semibold text-label">{transaction.merchantName}</p>
          <p className="mt-0.5 truncate text-subheadline text-label-secondary">
            {formatDate(transaction.date)} · {transaction.category ?? 'Uncategorised'}
            {receipt && ' · Receipt'}
            {transaction.recurringTransactionId !== null && ' · Recurring'}
            {/* A row excluded from the month total has to say so on its own
                face — this is the only always-visible sign, and without it a
                pre-tax entry in List view looks like spending the header
                simply forgot to count. */}
            {transaction.preTax && ' · Pre-tax'}
            {showOwner && ` · ${transaction.ownerName}`}
          </p>
        </div>
        <span className="shrink-0 text-headline tabular-nums text-label">
          {formatMoney(transaction.amount)}
        </span>
        <span
          className={`shrink-0 text-label-tertiary transition-transform duration-200 ease-out ${open ? 'rotate-180' : ''}`}
        >
          <ChevronDown />
        </span>
      </button>

      {open && (
        <EditPanel
          id={panelId}
          token={token}
          transaction={transaction}
          categories={categories}
          onAddCategory={onAddCategory}
          onSaved={onSaved}
          onDeleted={onDeleted}
          onCancel={onToggle}
        />
      )}
    </li>
  )
}
