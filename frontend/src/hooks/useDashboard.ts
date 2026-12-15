import { useCallback, useEffect, useRef, useState } from 'react'
import {
  cancelInvite,
  createCategory,
  createIncome,
  createInvite,
  createRecurringTransaction,
  createShare,
  createTransaction,
  deleteCategory,
  deleteIncome,
  deleteShare,
  getBudgets,
  getBudgetsExist,
  getCategories,
  getIncomes,
  getMerchants,
  getMyInvite,
  getMyShare,
  getReceipts,
  getTransactions,
  shareMessage,
  updateCategory,
  updateIncome,
  previewShare,
  updateRecurringIncomeAmount,
  type Budget,
  type Category,
  type Income,
  type Invite,
  type Merchant,
  type Receipt,
  type Session,
  type Share,
  type Transaction,
} from '../api'
import { spendByCategory } from '../budgetCalc'
import type { View } from '../components/ViewToggle'
import { cents, sumMoney, todayIso } from '../format'
import { addMonths, currentMonth, monthBounds } from '../month'
import { searchTransactions } from '../search'
import { sortTransactions, type Sort, type SortKey } from '../sort'
import { applyThemePreference, getStoredThemePreference, type ThemePreference } from '../theme'

/** Where the add-transaction form is in its submit cycle. */
export type AddStatus = 'idle' | 'saving' | 'saved'

/** The add form's category, and *why* it holds that id. 'user' is a deliberate
 *  pick — from the picker or an inline create — and outranks 'merchant', which
 *  is a guess made from the merchant's own history. */
type CategoryChoice = { id: number; source: 'user' | 'merchant' } | null

/** All of Dashboard's state, effects, and derived data, kept out of the
 *  component so the JSX in Dashboard.tsx is rendering only. Every ref-based
 *  guard here (`requestId`, `sortRef`) is load-bearing — see the comments on
 *  each — and was not simplified in the move out of App.tsx. */
export function useDashboard(session: Session) {
  const { accessToken, user } = session
  const [month, setMonth] = useState(currentMonth())
  const [sort, setSort] = useState<Sort>({ key: 'date', dir: 'desc' })
  const [receipts, setReceipts] = useState<Receipt[]>([])
  const [transactions, setTransactions] = useState<Transaction[]>([])
  // The render order, pinned as ids. Sorting cannot stay derived from
  // `transactions`: editing a row would re-sort it and the row would jump out
  // from under the finger. This is only recomputed on a fetch or a sort press,
  // so saving an edit leaves every row exactly where it was.
  const [order, setOrder] = useState<number[]>([])
  const [expandedId, setExpandedId] = useState<number | null>(null)
  // Budgets is the default view; List is a toggle away. Not persisted like
  // theme — it resets on every month change, same as expandedId does on
  // every refetch, so "Budget is the default" stays literally true.
  const [view, setView] = useState<View>('budgets')
  // Which budget row's drill-down (its transactions for the month) is open.
  // 'uncategorised' is a sentinel since that bucket has no real category id.
  const [expandedCategoryId, setExpandedCategoryId] = useState<number | 'uncategorised' | null>(null)
  // The List view's search field: whether it is open, and what is in it. Two
  // fields rather than "a non-empty query means open", because an open field
  // with nothing typed yet is a real state — it is showing the whole month
  // with the keyboard up, waiting.
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [categories, setCategories] = useState<Category[]>([])
  // Every merchant ever used, for the add form's autocomplete. All-time and
  // month-independent, so it is fetched once per session like categories —
  // never from refresh().
  const [merchants, setMerchants] = useState<Merchant[]>([])
  const [budgets, setBudgets] = useState<Budget[]>([])
  const [incomes, setIncomes] = useState<Income[]>([])
  const [expandedIncome, setExpandedIncome] = useState(false)
  const [expandedIncomeId, setExpandedIncomeId] = useState<number | null>(null)
  const [expandedPreTax, setExpandedPreTax] = useState(false)
  // Same sentinel as expandedCategoryId's: the pre-tax Uncategorised bucket
  // has no real category id to key on.
  const [expandedPreTaxId, setExpandedPreTaxId] = useState<number | 'uncategorised' | null>(null)
  const [addingIncome, setAddingIncome] = useState(false)
  const [incomeError, setIncomeError] = useState<string | null>(null)
  // null means "no active share" — same sentinel the API itself returns, so
  // there is no separate "loading" state to reconcile with it.
  const [share, setShare] = useState<Share | null>(null)
  // Lives here rather than in Dashboard.tsx, unlike the other sheet toggles,
  // because opening the Share sheet triggers a fetch (see the effect below) —
  // it is no longer inert UI state.
  const [sharingOpen, setSharingOpen] = useState(false)
  // The caller's live invite code, same null-means-none sentinel as `share`.
  const [invite, setInvite] = useState<Invite | null>(null)
  const [inviteStatus, setInviteStatus] = useState<'idle' | 'saving'>('idle')
  // Scoped like incomeError: the Share sheet shows its own failures inline
  // rather than in the page-level banner. A mistyped code is the first error
  // this screen could ever produce.
  const [shareError, setShareError] = useState<string | null>(null)
  const [editingBudgets, setEditingBudgets] = useState(false)
  // Whether this user has ever set a budget, at all — not whether the viewed
  // month has one, which is a normal, unrelated empty state. Fetched once
  // (like categories) rather than derived from `budgets`, which only ever
  // holds one month's effective limits. Flipped locally on a successful save
  // instead of re-fetched, since a save is proof enough.
  const [hasAnyBudgets, setHasAnyBudgets] = useState(true)
  // Seeded from localStorage (via the inline index.html script, which already
  // applied it before first paint) so this state and the DOM start in
  // agreement — applyThemePreference is the only thing that touches either
  // afterward. See src/theme.ts.
  const [themePref, setThemePref] = useState<ThemePreference>(() => getStoredThemePreference())
  // The manual-entry form is closed by default now that it's one of three
  // named ways to add a transaction, chosen from AddTransactionMenu, rather
  // than the only thing that could ever sit here.
  const [addingTransaction, setAddingTransaction] = useState(false)
  // 'saving' disables the Add button (so a double tap cannot enter the same
  // spending twice) and 'saved' shows the tick before the sheet dismisses
  // itself — see the effect further down.
  const [addStatus, setAddStatus] = useState<AddStatus>('idle')
  // The id of the row to scroll to and highlight once the post-add
  // transition lands on List view, and (while non-null) the id whose row
  // renders highlighted. Set on a successful add; cleared on a timer by the
  // effect below once it has scrolled there — see that effect's own comment
  // for why the "don't re-scroll" guard is a ref, not a second state.
  const [highlightedId, setHighlightedId] = useState<number | null>(null)
  const merchantInputRef = useRef<HTMLInputElement>(null)
  // null means "nothing picked yet, follow the default" — see selectedCategory.
  // The `source` rides along with the id rather than living in a second
  // `touched` flag, so the value and the reason it holds that value cannot
  // drift: a deliberate pick has to survive a merchant autofill, and once a
  // successful add has re-seeded the field nothing else in the form can tell
  // the two apart.
  const [categoryChoice, setCategoryChoice] = useState<CategoryChoice>(null)
  const [merchant, setMerchant] = useState('')
  const [amount, setAmount] = useState('')
  // One-time is the default — the opposite emphasis from Income, where most
  // households' income actually is recurring. Recurring is the opt-in case
  // for a transaction. Reset together with merchant/amount after a
  // successful add, same as every other add-form field.
  const [recurringType, setRecurringType] = useState<'ONE_TIME' | 'RECURRING'>('ONE_TIME')
  /** The add form's pre-tax checkbox. Always starts off: a normal net
   *  transaction is the default, and pre-tax is the opt-in case. */
  const [addPreTax, setAddPreTax] = useState(false)
  const [recurringEndMonth, setRecurringEndMonth] = useState('')
  // Today per the *user's* clock — the server's today is a timezone guess.
  const [date, setDate] = useState(todayIso())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // Stepping months quickly can land responses out of order; only the newest
  // request is allowed to write state.
  const requestId = useRef(0)

  // Mirrors `sort` so refresh() can read it without taking it as a dependency —
  // that would make pressing a sort chip refetch the month, which M2
  // deliberately avoids. Kept in step by onSortPress, the only writer of `sort`,
  // so it is never assigned during render.
  const sortRef = useRef(sort)

  // Returns whether the fetch actually landed — a stale response (an older
  // request superseded by a newer one) reports neither success nor failure
  // to its own caller, since by definition a newer refresh is already
  // underway or done. Used by pull-to-refresh to decide whether to show the
  // "Reloaded" sticker; the mount effect and onSubmit's await don't need the
  // return value and can keep ignoring it.
  const refresh = useCallback(async (): Promise<boolean> => {
    const id = ++requestId.current
    setLoading(true)
    setError(null)
    try {
      // Budgets ride along with the month rather than being fetched once like
      // categories: the limit in force genuinely differs month to month, and in
      // parallel it costs no extra latency.
      const [r, t, b, inc] = await Promise.all([
        getReceipts(accessToken),
        getTransactions(accessToken, monthBounds(month)),
        getBudgets(accessToken, month),
        getIncomes(accessToken, month),
      ])
      if (id !== requestId.current) return true
      setReceipts(r)
      setTransactions(t)
      setBudgets(b)
      setIncomes(inc)
      setOrder(sortTransactions(t, sortRef.current).map((x) => x.id))
      setExpandedId(null)
      return true
    } catch (e) {
      if (id !== requestId.current) return true
      setError(e instanceof Error ? e.message : String(e))
      return false
    } finally {
      if (id === requestId.current) setLoading(false)
    }
  }, [accessToken, month])

  useEffect(() => {
    void refresh()
  }, [refresh])

  // The month stepper's own handler, not a raw setMonth + a useEffect keyed
  // on month: resetting view/drill-down state from the event that changes
  // the month (rather than reacting to the change afterward) is a state
  // update, not a synchronization with an external system, so it belongs
  // here and not in an effect.
  function changeMonth(delta: number) {
    setMonth((m) => addMonths(m, delta))
    resetViewForMonthChange()
    setExpandedCategoryId(null)
  }

  // Same reset as changeMonth, jumping straight to the current month rather
  // than stepping — what the header's "Today" pill calls.
  function goToCurrentMonth() {
    setMonth(currentMonth())
    resetViewForMonthChange()
    setExpandedCategoryId(null)
  }

  /** A fresh month wants its overview, so stepping drops back to Budgets —
   *  except while the search field is open. Search lives only in List, so the
   *  reset would close the field and discard the query the moment the user
   *  stepped, which is the one thing a search across months must not do: the
   *  query is kept precisely so stepping walks one merchant backwards month
   *  by month. A user mid-search has already said what they are looking at. */
  function resetViewForMonthChange() {
    if (!searchOpen) setView('budgets')
  }

  // Not refresh(): re-reading the whole month would reshuffle the pinned row
  // order and collapse an open editor, and a budget write cannot change a
  // transaction anyway.
  const refreshBudgets = useCallback(async () => {
    setBudgets(await getBudgets(accessToken, month))
    // The only caller of this is BudgetEditor's onSaved, so reaching here
    // means a write just succeeded — cheaper than a second /exists round
    // trip, and this only ever flips false→true, never the reverse.
    setHasAnyBudgets(true)
  }, [accessToken, month])

  // Categories are fetched once per session, not inside refresh(): they do not
  // change when the month does, and folding them in would put a third request
  // behind every press of the month stepper.
  useEffect(() => {
    getCategories(accessToken)
      .then(setCategories)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
  }, [accessToken])

  // Same shape, same reason: the merchant list spans every month, so putting
  // it in refresh() would refetch the whole history on each press of the month
  // stepper. A new merchant is folded in locally by onSubmit instead.
  useEffect(() => {
    getMerchants(accessToken)
      .then(setMerchants)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
  }, [accessToken])

  // Same shape as the categories fetch above: once per session, independent
  // of `month`. Defaults to `true` (see the field's own comment) so this
  // never flashes the first-run nudge for a returning user while the request
  // is in flight.
  useEffect(() => {
    getBudgetsExist(accessToken)
      .then((r) => setHasAnyBudgets(r.exists))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
  }, [accessToken])

  // Same shape again: sharing status doesn't change when the month does.
  useEffect(() => {
    getMyShare(accessToken)
      .then(setShare)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
  }, [accessToken])

  // Fetched when the Share sheet *opens*, not once per session like everything
  // above — a deliberate exception, because an invite is the only resource in
  // this app that dies on a clock. Sheet stays mounted while closed, so a
  // once-per-session fetch would have the user reopening the screen an hour
  // later and reading a code that stopped working. Don't "fix" this back.
  useEffect(() => {
    if (!sharingOpen) return
    getMyInvite(accessToken)
      .then(setInvite)
      .catch((e: unknown) => setShareError(shareMessage(e)))
  }, [accessToken, sharingOpen])

  /** Everything the Share screen refetches after the sharing scope moves.
   *  `refresh()` already covers receipts/transactions/budgets/incomes; the two
   *  extras are the ones otherwise fetched once per session and therefore easy
   *  to forget — both the merchant autocomplete and the first-run budget nudge
   *  are share-scoped (`visibleUserIds`). */
  function refetchForSharingChange() {
    return Promise.all([
      refresh(),
      getCategories(accessToken).then(setCategories),
      getMerchants(accessToken).then(setMerchants),
      getBudgetsExist(accessToken).then((r) => setHasAnyBudgets(r.exists)),
    ])
  }

  /** Ends the share. Non-destructive — see deleteShare's own comment — but
   *  the visible scope shrinks back to solo, so transactions/categories/
   *  budgets are re-fetched rather than patched in place. */
  async function onLeaveShare() {
    if (!share) return
    setShareError(null)
    try {
      await deleteShare(accessToken, share.id)
      setShare(null)
      await refetchForSharingChange()
    } catch (e) {
      setShareError(shareMessage(e))
    }
  }

  /** Mints the invite, or returns the one already live — the server decides,
   *  and there is deliberately no way to replace a live code. */
  // Reports whether it worked, like onJoinWithCode, so the Share screen can put
  // the user back in front of both options instead of leaving them in a half
  // that has nothing to show.
  async function onCreateInvite() {
    setShareError(null)
    setInviteStatus('saving')
    try {
      setInvite(await createInvite(accessToken))
      return true
    } catch (e) {
      setShareError(shareMessage(e))
      return false
    } finally {
      setInviteStatus('idle')
    }
  }

  async function onCancelInvite() {
    setShareError(null)
    try {
      await cancelInvite(accessToken)
      setInvite(null)
    } catch (e) {
      setShareError(shareMessage(e))
    }
  }

  /** What joining would do, for the confirmation screen. Does not create the
   *  share and does not consume the code, so backing out costs nothing — but
   *  it does spend a rate-limit attempt, which it shares with joining. */
  async function onPreviewShare(code: string) {
    setShareError(null)
    try {
      return await previewShare(accessToken, code)
    } catch (e) {
      setShareError(shareMessage(e))
      return null
    }
  }

  /** Redeeming is the consent, and it both pools the transactions and merges
   *  the two category sets into one — a real write on both sides, not just a
   *  change of scope — so this refetches rather than patching in place. The
   *  user has already seen `onPreviewShare`'s summary of exactly that merge. */
  async function onJoinWithCode(code: string) {
    setShareError(null)
    try {
      setShare(await createShare(accessToken, code))
      // The code is spent, and the caller cannot hold one while sharing.
      setInvite(null)
      await refetchForSharingChange()
      return true
    } catch (e) {
      setShareError(shareMessage(e))
      return false
    }
  }

  // Returns the row so the caller decides what to select — the add form and an
  // edit panel both create categories, but only one of them owns the add form's
  // selection.
  async function onAddCategory(name: string, preTax = false) {
    // Find-or-create: an existing name (in any case) comes back as itself, so
    // this both creates and selects without a second round trip. A name that
    // already exists on the *other* side of the pre-tax line is a 409, which
    // CategorySelect surfaces — see createCategory.
    const category = await createCategory(accessToken, name, preTax)
    setCategories((cs) =>
      cs.some((c) => c.id === category.id)
        ? cs
        : [...cs, category].sort((a, b) => a.name.localeCompare(b.name)),
    )
    return category
  }

  /** Rename, applied to state only once the server has confirmed — same rule
   *  every other write here follows. The 409 for a name already in use is the
   *  caller's to surface. */
  async function onRenameCategory(id: number, name: string) {
    const renamed = await updateCategory(accessToken, id, name)
    setCategories((cs) =>
      cs.map((c) => (c.id === id ? renamed : c)).sort((a, b) => a.name.localeCompare(b.name)),
    )
    // The name is flattened onto each transaction (see serializeTransaction),
    // so the rows in memory still carry the old one until this.
    setTransactions((ts) =>
      ts.map((t) => (t.categoryId === id ? { ...t, category: renamed.name } : t)),
    )
  }

  /** Deleting a category deletes the label, never the spending. The server
   *  side of that is the schema's SetNull/Cascade pair; this is the same
   *  outcome applied to the copies in memory, rather than a refetch — the
   *  no-refetch-after-a-write rule holds here too.
   *
   *  Re-pointing the transactions is the load-bearing part: `spendByCategory`
   *  keys its Uncategorised bucket on `categoryId === null`, so leaving them
   *  pointed at a category that no longer exists would drop their money out of
   *  the breakdown entirely and the rows would stop summing to the month. */
  async function onDeleteCategory(id: number) {
    await deleteCategory(accessToken, id)
    setCategories((cs) => cs.filter((c) => c.id !== id))
    // Its budget rows cascaded away server-side, in every month.
    setBudgets((bs) => bs.filter((b) => b.categoryId !== id))
    setTransactions((ts) =>
      ts.map((t) => (t.categoryId === id ? { ...t, categoryId: null, category: null } : t)),
    )
    // Its drill-down is about to stop existing. The add form's picker needs no
    // help: every branch of `selectedCategory` already checks the id is still
    // in `categories`.
    setExpandedCategoryId((cur) => (cur === id ? null : cur))
  }

  // What CategorySelect's onChange reaches. Inline-creating a category routes
  // through the same callback, so creating one counts as deliberate too.
  function setCategoryId(id: number) {
    setCategoryChoice({ id, source: 'user' })
  }

  /** Accepting a merchant suggestion: take its canonical spelling, and file the
   *  entry the way that merchant was last filed. The category only moves if the
   *  user has not picked one deliberately for this entry — and on a miss it is
   *  left alone rather than cleared, since picking an old merchant is no reason
   *  to yank a category out from under them. The `categories.some` guard is the
   *  one `selectedCategory` already applies: pooled history can name a category
   *  this user cannot see if the share's budget owner ever changed, or one
   *  since deleted. */
  function onAcceptMerchant(m: Merchant) {
    setMerchant(m.merchantName)
    if (m.categoryId === null || !categories.some((c) => c.id === m.categoryId)) return
    const id = m.categoryId
    setCategoryChoice((prev) => (prev?.source === 'user' ? prev : { id, source: 'merchant' }))
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!canAdd) return
    if (addStatus !== 'idle') return
    setAddStatus('saving')
    try {
      // createRecurringTransaction returns { series, transaction } — the
      // occurrence's own id is what highlightedId needs below, never the
      // series' id.
      const created =
        recurringType === 'RECURRING'
          ? (
              await createRecurringTransaction(accessToken, {
                merchantName: merchant.trim(),
                amount: amount.trim(),
                categoryId: selectedCategory,
                date,
                endMonth: recurringEndMonth || null,
              })
            ).transaction
          : await createTransaction(accessToken, {
              merchantName: merchant.trim(),
              amount: amount.trim(),
              categoryId: selectedCategory,
              date,
            })
      // Fold the entry into the autocomplete list rather than refetching the
      // whole history. Keyed on the lowercased name and overwriting the stored
      // spelling, which is what the server would return next session.
      const usedMerchant = merchant.trim()
      setMerchants((ms) => {
        const key = usedMerchant.toLowerCase()
        const next = ms.filter((m) => m.merchantName.toLowerCase() !== key)
        next.push({ merchantName: usedMerchant, categoryId: selectedCategory })
        return next.sort((a, b) => a.merchantName.localeCompare(b.merchantName))
      })
      setMerchant('')
      setAmount('')
      setRecurringType('ONE_TIME')
      setRecurringEndMonth('')
      // Unlike the category, this does reset. "A normal net transaction" is
      // the default the box exists to opt out of, so leaving it checked would
      // make the next entry pre-tax by inheritance rather than by intent.
      setAddPreTax(false)
      // The category's *value* is deliberately not reset: consecutive entries
      // are usually the same kind of spending, and re-picking every time is the
      // friction that makes people stop logging. The sheet closes now, but the
      // draft outlives it — reopening starts where this one left off.
      //
      // What does reset is its provenance. The pick was deliberate about the
      // entry that just saved, not about the next one, so the retained id stays
      // on as a default while a recognised merchant is now allowed to improve
      // on it. Deliberateness is per-entry.
      setCategoryChoice(selectedCategory === null ? null : { id: selectedCategory, source: 'merchant' })
      // Back to today, not to the viewed month: entering into September while
      // looking at June is a mistake, not a feature.
      setDate(todayIso())
      await refresh()
      setHighlightedId(created.id)
      setAddStatus('saved')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      // Back to an editable form with the entry still in it — the sheet stays
      // open so the user can retry rather than losing what they typed. The
      // overlay (keyed on addStatus) disappears with nothing further to undo:
      // the sheet never closed, so there is no second surface to resurface
      // the failure on.
      setAddStatus('idle')
    }
  }

  // The confirmation overlay is held long enough to read, then the sheet
  // dismisses itself and the dashboard switches to List so the new row has
  // somewhere to be scrolled into view (Dashboard.tsx's justAddedId effect
  // does that part). A timeout with a cleanup rather than a chain of
  // setTimeouts inside onSubmit: closing the sheet by hand mid-hold cancels
  // it instead of firing into a component that has moved on.
  useEffect(() => {
    if (addStatus !== 'saved') return
    const id = setTimeout(() => {
      setAddingTransaction(false)
      setAddStatus('idle')
      setView('list')
      setExpandedCategoryId(null)
      setExpandedId(null)
      // The new row has to be visible for the highlight-and-scroll below to
      // have anything to scroll to. A live query would filter it straight back
      // out whenever its merchant does not happen to answer that query.
      setSearchOpen(false)
      setSearchQuery('')
    }, 600)
    return () => clearTimeout(id)
  }, [addStatus])

  function onViewChange(next: View) {
    setView(next)
    setExpandedCategoryId(null)
    setExpandedId(null)
    // Search is a List-view control. Leaving it open behind the Budgets or
    // Money Flow view would keep the month-change reset suppressed by a field
    // nobody can see.
    if (next !== 'list') closeSearch()
  }

  function openSearch() {
    setSearchOpen(true)
    setExpandedId(null)
  }

  // Puts the field at the top of the viewport the moment it opens. Without
  // this, the month header, the Income card and the Pre-tax card are still
  // above it, and on a phone the keyboard then covers the results the user is
  // typing to see — the field sticks, but it sticks below the fold. Looked up
  // by DOM id for the same reason the highlight scroll below is: Dashboard.tsx
  // stays rendering-only and plumbing a ref up to here buys nothing.
  useEffect(() => {
    if (!searchOpen) return
    document.getElementById('transactions-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [searchOpen])

  /** Closing discards the query — there is no draft to preserve, and a
   *  reopened field showing the last search would filter the list before the
   *  user had asked for anything. */
  function closeSearch() {
    setSearchOpen(false)
    setSearchQuery('')
    setExpandedId(null)
  }

  // Scrolls the highlighted row into view once the post-add transition lands
  // on List view — the 'saved' timeout effect above is what flips `view`,
  // this just waits for it. Looked up by DOM id rather than a ref map:
  // TransactionRow is shared by List view and a budget drill-down, so one id
  // per row is simpler than plumbing a ref through both call sites.
  //
  // `scrolledTo` is a ref, not a second state field: it only guards against
  // scrolling twice for the same id (e.g. if `view` changes again while
  // `highlightedId` is still set), and a ref lets that guard live without a
  // synchronous setState call in the effect body — the one state write here
  // is the timeout's, same shape as the 'saved' effect above.
  const scrolledTo = useRef<number | null>(null)
  useEffect(() => {
    if (highlightedId === null || view !== 'list' || scrolledTo.current === highlightedId) return
    scrolledTo.current = highlightedId
    document.getElementById(`txn-row-${highlightedId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    const t = setTimeout(() => setHighlightedId(null), 1200)
    return () => clearTimeout(t)
  }, [highlightedId, view])

  function onToggleCategory(id: number | 'uncategorised') {
    setExpandedCategoryId((cur) => (cur === id ? null : id))
    // Switching drill-down context closes any open edit panel — it may
    // belong to a transaction that's about to scroll out of view.
    setExpandedId(null)
  }

  // Opening the whole-section editor collapses any open drill-down: the two
  // are mutually exclusive (every row becomes an input field while editing).
  function onToggleBudgetEditor() {
    setEditingBudgets((e) => !e)
    setExpandedCategoryId(null)
  }

  /** Whether a transaction's category has a budget row of its own to sit on,
   *  i.e. whether it still exists — a NULL `categoryId` means it was deleted,
   *  and such spending lands in the Uncategorised bucket.
   *
   *  Still keyed on **presence in `categories`** rather than on NULL alone,
   *  even though the second way this used to go false is gone (a transaction
   *  filed under the partner's category while `showBothBudgets` was on, after
   *  the flag was turned back off — both that flag and the owner concept have
   *  been removed). The predicate stays as it is because `budgetRows` maps
   *  over `categories`, so anything missing from that list has nowhere else to
   *  appear, and because it is the *single* predicate shared by the bucket's
   *  total and its drill-down. Keying those two separately is how they drift,
   *  and anything that adds a new way for a category to leave the client's
   *  scope has to pass through here. */
  const shownCategoryIds = new Set(categories.map((c) => c.id))
  const hasBudgetRow = (categoryId: number | null) =>
    categoryId !== null && shownCategoryIds.has(categoryId)

  // Same shape as receiptFor below: a plain per-render lookup, not memoised —
  // one month's rows are a handful, scanning them costs nothing. Fixed
  // date-desc, matching the "a drill-down doesn't need its own sort" call.
  //
  // `null` means the Uncategorised bucket, not literally "categoryId IS NULL" —
  // see hasBudgetRow. It is only ever called that way for that bucket.
  //
  // `preTax` picks which of the two lists to drill into. It is not a cosmetic
  // filter: the Budgets breakdown's rows are net-only and the Pre-tax card's
  // are pre-tax-only, so a drill-down scanning the unfiltered list would show
  // rows its own parent row never counted.
  function transactionsForCategory(categoryId: number | null, preTax = false) {
    return sortTransactions(
      (preTax ? preTaxTransactions : netTransactions).filter((t) =>
        categoryId === null ? !hasBudgetRow(t.categoryId) : t.categoryId === categoryId,
      ),
      { key: 'date', dir: 'desc' },
    )
  }

  // Refetches income only, not refresh() — an income write cannot touch a
  // transaction or budget, same reasoning as refreshBudgets above. Simpler
  // than re-deriving "is this row effective this month" client-side, and the
  // server already computed it correctly for the GET.
  const refreshIncomes = useCallback(async () => {
    setIncomes(await getIncomes(accessToken, month))
  }, [accessToken, month])

  async function onAddIncome(body: {
    source: string
    amount: string
    type: 'ONE_TIME' | 'RECURRING'
    month: string
  }) {
    setIncomeError(null)
    try {
      await createIncome(accessToken, body)
      await refreshIncomes()
      setAddingIncome(false)
    } catch (e) {
      setIncomeError(e instanceof Error ? e.message : String(e))
    }
  }

  /** A plain field correction — renaming a source, or a ONE_TIME amount. Never
   *  for a RECURRING amount; that goes through onUpdateRecurringIncome so past
   *  months keep the value they actually had. */
  async function onUpdateIncome(id: number, patch: Partial<{ source: string; amount: string }>) {
    setIncomeError(null)
    try {
      await updateIncome(accessToken, id, patch)
      await refreshIncomes()
      setExpandedIncomeId(null)
    } catch (e) {
      setIncomeError(e instanceof Error ? e.message : String(e))
    }
  }

  async function onUpdateRecurringIncome(id: number, body: { amount: string; effectiveMonth: string }) {
    setIncomeError(null)
    try {
      await updateRecurringIncomeAmount(accessToken, id, body)
      await refreshIncomes()
      setExpandedIncomeId(null)
    } catch (e) {
      setIncomeError(e instanceof Error ? e.message : String(e))
    }
  }

  async function onDeleteIncome(id: number) {
    setIncomeError(null)
    try {
      await deleteIncome(accessToken, id)
      await refreshIncomes()
      setExpandedIncomeId(null)
    } catch (e) {
      setIncomeError(e instanceof Error ? e.message : String(e))
    }
  }

  function onToggleIncome() {
    setExpandedIncome((e) => !e)
    setExpandedIncomeId(null)
  }

  function onToggleIncomeRow(id: number) {
    setExpandedIncomeId((cur) => (cur === id ? null : id))
  }

  // Same pair as the income card's, for the Pre-tax card.
  function onTogglePreTax() {
    setExpandedPreTax((e) => !e)
    setExpandedPreTaxId(null)
  }

  function onTogglePreTaxRow(id: number | 'uncategorised') {
    setExpandedPreTaxId((cur) => (cur === id ? null : id))
  }

  function onSortPress(key: SortKey) {
    // Pressing the inactive chip switches field; pressing the active one flips
    // direction.
    const next: Sort =
      sort.key === key ? { key, dir: sort.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'desc' }
    setSort(next)
    sortRef.current = next
    // Reordering happens here, not during render — still no refetch.
    setOrder(sortTransactions(transactions, next).map((t) => t.id))
    setExpandedId(null)
  }

  // No refetch after a write, on purpose: the list must not reshuffle under the
  // user. A reload, or stepping to another month and back, picks up the truth.
  function onSaved(updated: Transaction) {
    setTransactions((ts) => ts.map((t) => (t.id === updated.id ? updated : t)))
    setExpandedId(null)
  }

  function onDeleted(id: number) {
    setTransactions((ts) => ts.filter((t) => t.id !== id))
    setOrder((o) => o.filter((x) => x !== id))
    setExpandedId(null)
  }

  // The default is derived rather than pushed into state by an effect: an
  // explicit pick wins, otherwise the most recent categorised transaction,
  // otherwise the first category alphabetically. All of it from data already in
  // memory — no extra column, no extra request.
  // Plain function, not useMemo: it scans a handful of rows, and memoising it
  // costs more than it saves.
  //
  // Every branch checks against `addCategoryOptions`, not `categories`: the
  // pre-tax checkbox narrows the picker to one side of the line, so a
  // selection held over from the other side has to fall through to the next
  // branch rather than naming an option that is no longer on offer. That is
  // also what makes toggling the checkbox self-correcting — the id is simply
  // re-derived, with no effect watching for the change.
  const addCategoryOptions = categories.filter((c) => c.preTax === addPreTax)
  const selectedCategory = ((): number | null => {
    if (categoryChoice !== null && addCategoryOptions.some((c) => c.id === categoryChoice.id)) {
      return categoryChoice.id
    }
    const lastUsed = transactions.find(
      (t) => t.categoryId !== null && addCategoryOptions.some((c) => c.id === t.categoryId),
    )?.categoryId
    if (lastUsed !== undefined) return lastUsed
    return addCategoryOptions[0]?.id ?? null
  })()

  // The single source of truth for "this form can be submitted", read both by
  // `onSubmit`'s guard and by the Add button's `disabled`. Keeping it one
  // expression is the point: while the two were separate the button stayed
  // live where the guard returned, so a tap did nothing and said nothing.
  // It has to sit below `selectedCategory`, which it reads; `onSubmit` is
  // hoisted and only reads it on an event, so the order costs nothing there.
  //
  // `selectedCategory` is the term that bites. Checking Pre-tax narrows the
  // picker to the pre-tax side (`addCategoryOptions`), and a user with no
  // pre-tax category yet has an empty list — so the id falls through to null
  // and the entry genuinely cannot be filed until they create one. That part
  // is correct; being silent about it was not.
  const canAdd = Boolean(merchant.trim() && amount.trim() && date) && selectedCategory !== null

  // **The one place the pre-tax filter lives.** A pre-tax row is money that
  // never passed through the take-home figure Income records, so it must be
  // absent from every net number on this screen — the month total, the
  // transaction count, the per-category spend, and the Sankey's hub. Deriving
  // both lists once and having every aggregate below read from them is what
  // stops the next aggregate someone adds from quietly counting it.
  const netTransactions = transactions.filter((t) => !t.preTax)
  const preTaxTransactions = transactions.filter((t) => t.preTax)

  const spent = spendByCategory(netTransactions)
  // Shown for a category with a limit or with spending — one with neither is
  // noise in a month it played no part in. Ordered by spend, because the
  // question this list answers is where the money went.
  //
  // Pre-tax categories are excluded outright: they take no limit (the server
  // 400s on one) and their spending is not scored against take-home, so a row
  // here would read as a category that saw no money. The Pre-tax card is where
  // they appear instead.
  const budgetRows = categories
    .filter((c) => !c.preTax)
    .map((c) => ({ category: c, spent: spent.get(c.id) ?? 0, budget: budgets.find((b) => b.categoryId === c.id) }))
    .filter((r) => r.spent > 0 || r.budget)
    .sort((a, b) => b.spent - a.spent || a.category.name.localeCompare(b.category.name))
  // Spending with no budget row above to sit on — surfaced rather than
  // dropped: it is real money, and without it the rows visibly fail to add up
  // to the month total. Same predicate the drill-down uses, so the two agree.
  let uncategorised = 0
  for (const [categoryId, amount] of spent) {
    if (!hasBudgetRow(categoryId)) uncategorised += amount
  }

  // The Pre-tax card's own breakdown — budgetRows' shape minus the limit,
  // deliberately built the same way so the two cannot drift. Its Uncategorised
  // bucket is load-bearing for the reason budgetCalc.ts documents: a pre-tax
  // row whose category was deleted keeps `preTax: true` but loses its
  // `categoryId`, and dropping it would make these rows stop summing to the
  // card's own total.
  const preTaxSpent = spendByCategory(preTaxTransactions)
  const preTaxRows = categories
    .filter((c) => c.preTax)
    .map((c) => ({ category: c, spent: preTaxSpent.get(c.id) ?? 0 }))
    .filter((r) => r.spent > 0)
    .sort((a, b) => b.spent - a.spent || a.category.name.localeCompare(b.category.name))
  let preTaxUncategorised = 0
  for (const [categoryId, amount] of preTaxSpent) {
    if (!hasBudgetRow(categoryId)) preTaxUncategorised += amount
  }

  const receiptFor = (id: number | null) => receipts.find((r) => r.id === id)
  const total = sumMoney(netTransactions.map((t) => t.amount))
  const preTaxTotal = sumMoney(preTaxTransactions.map((t) => t.amount))
  // Both owners' rows summed — this is the one place Income is combined, and
  // it is display arithmetic only: the rows behind it stay separate and
  // attributed, nothing is merged server-side.
  const totalIncome = sumMoney(incomes.map((i) => i.amount))
  const byId = new Map(transactions.map((t) => [t.id, t]))
  const rows = order.flatMap((id) => byId.get(id) ?? [])
  // **Derived from `rows`, never from `order`.** `order` is state precisely so
  // that saving an edit leaves a row where it was; rebuilding it from the
  // query would hand that guarantee back. Filtering the already-ordered list
  // instead keeps all three properties at once — the ranking decides between
  // tiers, the active sort decides within one, and an edit still moves
  // nothing. An empty query returns `rows` itself, so List view's own
  // rendering is untouched when the field is closed.
  const searchRows = searchTransactions(rows, searchQuery)

  return {
    accessToken,
    user,
    month,
    changeMonth,
    goToCurrentMonth,
    sort,
    onSortPress,
    receipts,
    transactions,
    order,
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
    preTaxTotal,
    preTaxRows,
    preTaxUncategorised,
    expandedPreTax,
    onTogglePreTax,
    expandedPreTaxId,
    onTogglePreTaxRow,
    addingIncome,
    setAddingIncome,
    incomeError,
    onAddIncome,
    onUpdateIncome,
    onUpdateRecurringIncome,
    onDeleteIncome,
    hasAnyBudgets,
    editingBudgets,
    setEditingBudgets,
    onToggleBudgetEditor,
    refreshBudgets,
    share,
    sharingOpen,
    setSharingOpen,
    onPreviewShare,
    onLeaveShare,
    invite,
    inviteStatus,
    shareError,
    setShareError,
    onCreateInvite,
    onCancelInvite,
    onJoinWithCode,
    themePref,
    onThemeChange: (pref: ThemePreference) => {
      applyThemePreference(pref)
      setThemePref(pref)
    },
    refresh,
    addingTransaction,
    setAddingTransaction,
    addStatus,
    highlightedId,
    merchantInputRef,
    merchant,
    setMerchant,
    amount,
    setAmount,
    date,
    setDate,
    recurringType,
    setRecurringType,
    addPreTax,
    setAddPreTax,
    addCategoryOptions,
    recurringEndMonth,
    setRecurringEndMonth,
    selectedCategory,
    setCategoryId,
    merchants,
    onAcceptMerchant,
    canAdd,
    onSubmit,
    onSaved,
    onDeleted,
    loading,
    error,
    budgetRows,
    uncategorised,
    receiptFor,
    total,
    rows,
    /** `rows` filtered and ranked by the search field. Equal to `rows` by
     *  identity whenever the query is empty, so List view can render this
     *  unconditionally. */
    searchRows,
    searching: searchOpen,
    searchQuery,
    setSearchQuery,
    openSearch,
    closeSearch,
    cents,
  }
}
