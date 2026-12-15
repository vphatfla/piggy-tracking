import { lazy, Suspense } from 'react'
import type { Session } from '../api'
import { formatMoney } from '../format'
import { useDashboard } from '../hooks/useDashboard'
import { usePullToRefresh } from '../hooks/usePullToRefresh'
import { currentMonth, formatMonthLabel } from '../month'
import { buildMoneyFlowData } from '../sankeyCalc'
import { AccountMenu } from './AccountMenu'
import { AddIncomeSheet } from './AddIncomeSheet'
import { AddStatusOverlay } from './AddStatusOverlay'
import { AddTransactionMenu } from './AddTransactionMenu'
import { AddTransactionSheet } from './AddTransactionSheet'
import { BudgetEditor } from './BudgetEditor'
import { BudgetRow } from './BudgetRow'
import { ErrorNotice } from './ErrorNotice'
import { Chevron, ChevronDown, PlusIcon, SearchIcon, SlidersIcon } from './icons'
import { IncomeRow } from './IncomeRow'
import { PullToRefreshBanner } from './PullToRefreshBanner'
import { SearchField } from './SearchField'
import { SharePage } from './SharePage'
import { SortChip } from './SortChip'
import { StepButton } from './StepButton'
import { TransactionRow } from './TransactionRow'
import { ViewToggle } from './ViewToggle'

// The only chart with a recharts dependency, so it's the only chunk that
// pays for recharts' bundle size — Budgets and List never load it.
const MoneyFlowChart = lazy(() => import('./MoneyFlowChart'))

export function Dashboard({ session, onLogout }: { session: Session; onLogout: () => void }) {
  const {
    accessToken,
    user,
    month,
    changeMonth,
    goToCurrentMonth,
    sort,
    onSortPress,
    transactions,
    expandedId,
    setExpandedId,
    view,
    onViewChange,
    expandedCategoryId,
    onToggleCategory,
    transactionsForCategory,
    categories,
    onAddCategory,
    onRenameCategory,
    onDeleteCategory,
    budgets,
    incomes,
    totalIncome,
    expandedIncome,
    onToggleIncome,
    expandedIncomeId,
    onToggleIncomeRow,
    addingIncome,
    setAddingIncome,
    incomeError,
    onAddIncome,
    onUpdateIncome,
    onUpdateRecurringIncome,
    onDeleteIncome,
    hasAnyBudgets,
    editingBudgets,
    onToggleBudgetEditor,
    refreshBudgets,
    setEditingBudgets,
    share,
    onPreviewShare,
    onLeaveShare,
    themePref,
    onThemeChange,
    refresh,
    addingTransaction,
    setAddingTransaction,
    addStatus,
    highlightedId,
    merchantInputRef,
    merchant,
    setMerchant,
    merchants,
    onAcceptMerchant,
    canAdd,
    amount,
    setAmount,
    date,
    setDate,
    recurringType,
    setRecurringType,
    recurringEndMonth,
    setRecurringEndMonth,
    selectedCategory,
    setCategoryId,
    onSubmit,
    onSaved,
    onDeleted,
    loading,
    error,
    searchRows,
    searching,
    searchQuery,
    setSearchQuery,
    openSearch,
    closeSearch,
    budgetRows,
    uncategorised,
    preTaxTotal,
    preTaxRows,
    preTaxUncategorised,
    expandedPreTax,
    onTogglePreTax,
    expandedPreTaxId,
    onTogglePreTaxRow,
    addPreTax,
    setAddPreTax,
    addCategoryOptions,
    receiptFor,
    total,
    cents,
    sharingOpen,
    setSharingOpen,
    invite,
    inviteStatus,
    shareError,
    onCreateInvite,
    onCancelInvite,
    onJoinWithCode,
  } = useDashboard(session)
  const dim = loading ? 'opacity-40' : ''
  // Disabled while any sheet is open: a drag behind one of those is aimed at
  // the sheet, not the page, so engaging the gesture there would be the
  // surprising thing.
  const { status: pullStatus, pullDistance } = usePullToRefresh({
    onRefresh: refresh,
    // `searching` joins the sheets here for the same reason they are listed:
    // the gesture arms at scrollY === 0, which is exactly where the search
    // field sits once it has scrolled itself to the top.
    disabled: addingTransaction || addingIncome || sharingOpen || searching,
  })

  // Shared by both drill-down entry points (a real category and the
  // Uncategorised bucket) so the two never render differently.
  function renderCategoryTransactions(categoryId: number | null, preTax = false) {
    const categoryRows = transactionsForCategory(categoryId, preTax)
    return (
      <ul>
        {categoryRows.map((t, i) => (
          <TransactionRow
            key={t.id}
            transaction={t}
            index={i}
            receipt={receiptFor(t.receiptId)}
            open={expandedId === t.id}
            onToggle={() => setExpandedId(expandedId === t.id ? null : t.id)}
            token={accessToken}
            categories={categories}
            onAddCategory={onAddCategory}
            onSaved={onSaved}
            onDeleted={onDeleted}
            showOwner={share !== null}
            highlighted={t.id === highlightedId}
          />
        ))}
        {categoryRows.length === 0 && (
          <li className="px-4 py-6 text-center text-footnote text-label-tertiary">No transactions.</li>
        )}
      </ul>
    )
  }

  return (
    <>
      <main className="min-h-screen bg-bg-grouped">
        <div className="mx-auto w-full max-w-xl space-y-6 px-4 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))] sm:px-5">
          <header>
            <div className="flex items-center justify-between gap-3">
              {/* 17pt semibold is Apple's own compact nav-bar title size — this
                  sits at that weight rather than the Large Title size used below
                  for the month, on purpose: the brand mark is a quiet anchor,
                  not the loudest thing on screen (that's the money). */}
              <p className="min-w-0 truncate text-headline font-semibold text-label">Piggy Tracking</p>
              <AccountMenu
                user={user}
                themePref={themePref}
                onThemeChange={onThemeChange}
                onOpenShare={() => setSharingOpen(true)}
                onLogout={onLogout}
              />
            </div>

            <PullToRefreshBanner status={pullStatus} pullDistance={pullDistance} />

            <div className="mt-2 flex items-center justify-between gap-2">
              <h1 className="min-w-0 truncate text-title-2 font-semibold text-label">
                {formatMonthLabel(month)}
              </h1>
              <div className="flex shrink-0 items-center gap-1">
                {month !== currentMonth() && (
                  <button
                    type="button"
                    onClick={goToCurrentMonth}
                    className="min-h-11 rounded-full bg-accent/12 px-3 text-footnote font-semibold text-accent-text transition-colors duration-200 ease-out hover:bg-accent/20 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                  >
                    Current Month
                  </button>
                )}
                <div className="-mr-3 flex items-center">
                  <StepButton label="Previous month" onClick={() => changeMonth(-1)}>
                    <Chevron dir="left" />
                  </StepButton>
                  {/* Not disabled at the current month: future-dated transactions
                      are legal, so a month that can hold rows must be reachable. */}
                  <StepButton label="Next month" onClick={() => changeMonth(1)}>
                    <Chevron dir="right" />
                  </StepButton>
                </div>
              </div>
            </div>

            <div className={`mt-2 flex items-center justify-between gap-2 transition-opacity duration-200 ease-out ${dim}`}>
              <div className="min-w-0">
                <p className="text-footnote text-label-secondary">Total spent</p>
                <p className="text-title-lg font-bold tracking-tight tabular-nums text-label">
                  {formatMoney(total)}
                </p>
                <p className="mt-1 text-footnote text-label-tertiary">
                  {transactions.length} {transactions.length === 1 ? 'transaction' : 'transactions'}
                </p>
              </div>
              {/* Immediately beside the total, not buried below the fold in the
                  transaction list: this is the one action every visit to the
                  dashboard exists to support. */}
              <AddTransactionMenu
                onManual={() => {
                  setAddingTransaction(true)
                  requestAnimationFrame(() => merchantInputRef.current?.focus())
                }}
              />
            </div>
            {/* Income vs. spending, side by side — the comparison this feature
                exists for, not a separate view to switch to. Tap-to-expand for
                the per-source breakdown, same idiom as everything else here. */}
            <div className={`mt-3 overflow-hidden rounded-card bg-surface shadow-card transition-opacity duration-200 ease-out ${dim}`}>
              <button
                type="button"
                onClick={onToggleIncome}
                aria-expanded={expandedIncome}
                aria-controls="income-breakdown"
                className="flex min-h-11 w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors duration-150 ease-out active:bg-surface-raised focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
              >
                <span className="text-subheadline text-label-secondary">Income</span>
                <span className="flex items-center gap-2">
                  <span className="text-headline tabular-nums text-success">{formatMoney(totalIncome)}</span>
                  <span
                    className={`text-label-tertiary transition-transform duration-200 ease-out ${expandedIncome ? 'rotate-180' : ''}`}
                  >
                    <ChevronDown />
                  </span>
                </span>
              </button>
              {expandedIncome && (
                <div className="border-t border-separator">
                  <ul id="income-breakdown">
                    {incomes.map((i, idx) => (
                      <IncomeRow
                        key={i.id}
                        income={i}
                        index={idx}
                        month={month}
                        open={expandedIncomeId === i.id}
                        onToggle={() => onToggleIncomeRow(i.id)}
                        showOwner={share !== null}
                        onSaveField={onUpdateIncome}
                        onSaveRecurring={onUpdateRecurringIncome}
                        onDelete={onDeleteIncome}
                      />
                    ))}
                    {incomes.length === 0 && (
                      <li className="px-4 py-6 text-center text-footnote text-label-tertiary">No income logged for {formatMonthLabel(month)}.</li>
                    )}
                  </ul>
                  <div className="border-t border-separator px-2 py-2">
                    <button
                      type="button"
                      onClick={() => setAddingIncome(true)}
                      className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-control px-3 text-body font-semibold text-accent-text transition-colors duration-200 ease-out hover:bg-surface-raised"
                    >
                      <PlusIcon />
                      Add income
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Money committed out of *gross* pay — a 401k, an HSA — which the
                Income figure above never contained, so it is deliberately not
                a row inside that card. Hidden entirely at zero, unlike Income
                which always shows: a household with no deductions should
                never meet the concept.

                The expanded breakdown is per-category and drills down the
                same way a budget row does, reusing TransactionRow, so
                editing, deleting and the recurring-scope choice all work here
                with no code of their own. */}
            {preTaxTotal > 0 && (
              <div className={`mt-3 overflow-hidden rounded-card bg-surface shadow-card transition-opacity duration-200 ease-out ${dim}`}>
                <button
                  type="button"
                  onClick={onTogglePreTax}
                  aria-expanded={expandedPreTax}
                  aria-controls="pre-tax-breakdown"
                  className="flex min-h-11 w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors duration-150 ease-out active:bg-surface-raised focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                >
                  <span className="text-subheadline text-label-secondary">Pre-tax</span>
                  <span className="flex items-center gap-2">
                    <span className="text-headline tabular-nums text-label">{formatMoney(preTaxTotal)}</span>
                    <span
                      className={`text-label-tertiary transition-transform duration-200 ease-out ${expandedPreTax ? 'rotate-180' : ''}`}
                    >
                      <ChevronDown />
                    </span>
                  </span>
                </button>
                {expandedPreTax && (
                  <div className="border-t border-separator">
                    <ul id="pre-tax-breakdown">
                      {preTaxRows.map((r, i) => (
                        <BudgetRow
                          key={r.category.id}
                          name={r.category.name}
                          spent={r.spent}
                          limit={null}
                          limitNote={null}
                          first={i === 0}
                          expanded={expandedPreTaxId === r.category.id}
                          onToggle={() => onTogglePreTaxRow(r.category.id)}
                        >
                          {renderCategoryTransactions(r.category.id, true)}
                        </BudgetRow>
                      ))}
                      {/* Same load-bearing bucket the Budgets view has: a
                          pre-tax row whose category was deleted keeps its
                          flag but loses its id, and dropping it would make
                          these rows stop summing to the figure above. */}
                      {preTaxUncategorised > 0 && (
                        <BudgetRow
                          name="Uncategorised"
                          spent={preTaxUncategorised}
                          limit={null}
                          limitNote={null}
                          first={preTaxRows.length === 0}
                          expanded={expandedPreTaxId === 'uncategorised'}
                          onToggle={() => onTogglePreTaxRow('uncategorised')}
                        >
                          {renderCategoryTransactions(null, true)}
                        </BudgetRow>
                      )}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </header>

          {/* The id is how useDashboard scrolls this to the top of the
              viewport when the search field opens — see that effect. */}
          <section id="transactions-section">
            {/* The toggle names this section itself — a separate "BUDGETS" /
                "TRANSACTIONS" eyebrow caption above it would be redundant.

                While search is open this row becomes the field, sticking to
                the top of the viewport: the field, the results and the
                keyboard have to be readable together, and this page has no
                inner scroll container to pin anything against. The row keeps
                its min-h-11 either way, so swapping between them shifts
                nothing below. */}
            <div
              className={`flex min-h-11 items-center justify-between gap-2 ${
                searching ? 'sticky top-0 z-10 bg-bg-grouped py-1' : ''
              }`}
            >
              {searching ? (
                <SearchField
                  query={searchQuery}
                  onQueryChange={setSearchQuery}
                  onClose={closeSearch}
                  resultCount={searchRows.length}
                  monthLabel={formatMonthLabel(month)}
                />
              ) : (
                <>
              <ViewToggle value={view} onChange={onViewChange} />
              {view === 'budgets' ? (
                // One icon for the whole section rather than an edit control
                // per row: setting limits is a thing done occasionally, and it
                // wants one screen where every category is visible at once.
                <button
                  type="button"
                  onClick={onToggleBudgetEditor}
                  aria-label={editingBudgets ? 'Close budget editor' : 'Edit budgets'}
                  aria-expanded={editingBudgets}
                  className={`-mr-2 flex size-11 shrink-0 items-center justify-center rounded-full transition-colors duration-200 ease-out focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${
                    editingBudgets ? 'bg-accent/12 text-accent-text' : 'text-accent-text hover:bg-surface-raised'
                  }`}
                >
                  <SlidersIcon />
                </button>
              ) : view === 'list' ? (
                <div className="flex shrink-0 items-center gap-1">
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
                    onClick={openSearch}
                    aria-label="Search transactions"
                    className="-mr-2 flex size-11 shrink-0 items-center justify-center rounded-full text-accent-text transition-colors duration-200 ease-out hover:bg-surface-raised focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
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

            {view === 'budgets' ? (
              editingBudgets ? (
                // Keyed by month so stepping months while it is open re-seeds
                // the drafts from that month's limits instead of keeping the
                // old ones.
                <BudgetEditor
                  key={month}
                  token={accessToken}
                  month={month}
                  categories={categories}
                  budgets={budgets}
                  transactionCount={(id) => transactionsForCategory(id).length}
                  onRenameCategory={onRenameCategory}
                  onDeleteCategory={onDeleteCategory}
                  onSaved={async () => {
                    await refreshBudgets()
                    setEditingBudgets(false)
                  }}
                  onCancel={() => setEditingBudgets(false)}
                />
              ) : (
                <ul
                  className={`mt-1 overflow-hidden rounded-card bg-surface shadow-card transition-opacity duration-200 ease-out ${dim}`}
                >
                  {budgetRows.map((r, i) => (
                    <BudgetRow
                      key={r.category.id}
                      name={r.category.name}
                      spent={r.spent}
                      limit={r.budget ? cents(r.budget.amount) : null}
                      first={i === 0}
                      expanded={expandedCategoryId === r.category.id}
                      onToggle={() => onToggleCategory(r.category.id)}
                    >
                      {renderCategoryTransactions(r.category.id)}
                    </BudgetRow>
                  ))}
                  {uncategorised > 0 && (
                    <BudgetRow
                      name="Uncategorised"
                      spent={uncategorised}
                      limit={null}
                      first={budgetRows.length === 0}
                      expanded={expandedCategoryId === 'uncategorised'}
                      onToggle={() => onToggleCategory('uncategorised')}
                    >
                      {renderCategoryTransactions(null)}
                    </BudgetRow>
                  )}
                  {budgetRows.length === 0 && uncategorised === 0 && (
                    hasAnyBudgets ? (
                      <li className="px-4 py-8 text-center text-subheadline text-label-secondary">
                        No budgets set for {formatMonthLabel(month)}.
                      </li>
                    ) : (
                      // First-run only: a returning user with budgets set
                      // elsewhere but genuinely none for the month in view
                      // keeps the plain message above instead.
                      <li className="px-4 py-8 text-center">
                        <p className="text-subheadline text-label-secondary">
                          Set a budget for a category to start tracking spending against it.
                        </p>
                        <button
                          type="button"
                          onClick={onToggleBudgetEditor}
                          className="mt-3 inline-flex min-h-11 items-center rounded-full bg-accent px-5 text-headline font-semibold text-on-accent transition-opacity duration-200 ease-out hover:opacity-90 active:opacity-75 focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface focus-visible:outline-none"
                        >
                          Set a budget
                        </button>
                      </li>
                    )
                  )}
                </ul>
              )
            ) : view === 'list' ? (
              <ul
                className={`mt-1 overflow-hidden rounded-card bg-surface shadow-card transition-opacity duration-200 ease-out ${dim}`}
              >
                {/* `searchRows` *is* `rows` while the field is closed, so this
                    is the same list it always was — the filter costs nothing
                    when nobody is searching. */}
                {searchRows.map((t, i) => (
                  <TransactionRow
                    key={t.id}
                    transaction={t}
                    index={i}
                    receipt={receiptFor(t.receiptId)}
                    open={expandedId === t.id}
                    onToggle={() => setExpandedId(expandedId === t.id ? null : t.id)}
                    token={accessToken}
                    categories={categories}
                    onAddCategory={onAddCategory}
                    onSaved={onSaved}
                    onDeleted={onDeleted}
                    showOwner={share !== null}
                    highlighted={t.id === highlightedId}
                  />
                ))}
                {searchRows.length === 0 && !error && (
                  <li className="px-4 py-10 text-center text-subheadline text-label-secondary">
                    {searchQuery.trim() ? (
                      // Names the query back, so a typo is visible as a typo
                      // rather than as an empty month.
                      <>No results for “{searchQuery.trim()}”.</>
                    ) : (
                      <>No transactions in {formatMonthLabel(month)}.</>
                    )}
                  </li>
                )}
              </ul>
            ) : null}
          </section>

          {error && <ErrorNotice>{error}</ErrorNotice>}
        </div>

        {/* Money Flow breaks out of the max-w-xl column above it on wide
            viewports — unlike Budgets/List, a Sankey benefits from the extra
            horizontal room to spread its columns out, where the phone-shaped
            single-column list/budget rows don't. Rendered as a sibling of
            that column rather than nested inside it for exactly that reason;
            the header and view toggle stay narrow, only the diagram widens. */}
        {view === 'flow' && (
          <div className="mx-auto mt-6 w-full max-w-xl px-4 sm:px-5 lg:max-w-5xl">
            <div
              className={`overflow-hidden rounded-card bg-surface shadow-card transition-opacity duration-200 ease-out ${dim}`}
            >
              {(() => {
                const flow = buildMoneyFlowData(
                  incomes,
                  budgetRows,
                  uncategorised,
                  preTaxRows,
                  preTaxUncategorised,
                )
                return flow.nodes.length === 0 ? (
                  <p className="px-4 py-10 text-center text-subheadline text-label-secondary">
                    No money flow to show for {formatMonthLabel(month)}.
                  </p>
                ) : (
                  <Suspense
                    fallback={<p className="px-4 py-24 text-center text-subheadline text-label-secondary">Loading…</p>}
                  >
                    <MoneyFlowChart data={flow} />
                  </Suspense>
                )
              })()}
            </div>
          </div>
        )}

        {/* A global "new item" action, not tied to any on-screen row — the
            sheet rises to meet the tap regardless of scroll position, unlike
            EditPanel/BudgetEditor's inline disclosures, which edit something
            already on screen. Closing it (scrim, ×, or Escape) discards
            nothing that matters since the last successful add already cleared
            the fields. */}
        <AddTransactionSheet
          open={addingTransaction}
          status={addStatus}
          onClose={() => setAddingTransaction(false)}
          onSubmit={onSubmit}
          merchantInputRef={merchantInputRef}
          merchant={merchant}
          setMerchant={setMerchant}
          merchants={merchants}
          onAcceptMerchant={onAcceptMerchant}
          canSubmit={canAdd}
          amount={amount}
          setAmount={setAmount}
          date={date}
          setDate={setDate}
          recurringType={recurringType}
          setRecurringType={setRecurringType}
          recurringEndMonth={recurringEndMonth}
          setRecurringEndMonth={setRecurringEndMonth}
          preTax={addPreTax}
          setPreTax={setAddPreTax}
          categories={addCategoryOptions}
          selectedCategory={selectedCategory}
          setCategoryId={setCategoryId}
          onAddCategory={(name) => onAddCategory(name, addPreTax)}
        />

        <AddStatusOverlay status={addStatus} />

        <AddIncomeSheet
          open={addingIncome}
          month={month}
          error={incomeError}
          onClose={() => setAddingIncome(false)}
          onSubmit={onAddIncome}
        />

        <SharePage
          open={sharingOpen}
          onClose={() => setSharingOpen(false)}
          share={share}
          onPreviewShare={onPreviewShare}
          onLeaveShare={onLeaveShare}
          invite={invite}
          inviteStatus={inviteStatus}
          shareError={shareError}
          onCreateInvite={onCreateInvite}
          onCancelInvite={onCancelInvite}
          onJoinWithCode={onJoinWithCode}
        />
      </main>
    </>
  )
}
