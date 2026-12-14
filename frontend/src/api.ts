// Base URL of the backend running in docker-compose. Override with VITE_API_URL
// in frontend/.env.local if you expose the backend on a different port/host.
const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:3000'

/** The user as the API returns it. `googleId` is deliberately not included —
 *  the backend strips it. */
export type UserProfile = {
  id: number
  firstName: string
  lastName: string
  email: string
  phoneNumber: string | null
  location: string | null
  yearOfBirth: number | null
  createdAt: string
}

export type Session = {
  /** Short-lived. Held in React state only — never localStorage, where any XSS
   *  could read it and where it would outlive the tab. */
  accessToken: string
  user: UserProfile
}

export type Receipt = {
  id: number
  userId: number
  date: string // YYYY-MM-DD
  totalAmount: string // DECIMAL(10,2) — a string so cents never round through a float
  receiptFileName: string | null
  createdAt: string
}

export type Category = {
  id: number
  userId: number
  name: string
  /** True when spending filed here comes out of *gross* pay rather than the
   *  take-home figure `Income` records — a 401k contribution, an HSA. A
   *  category is one side or the other and never both, so "Retirement" and
   *  "Pre-tax Retirement" are two separate rows. Set at creation and not
   *  patchable; a pre-tax category also takes no budget limit. */
  preTax: boolean
  createdAt: string
}

/** A spending limit *in effect* for one category in one month — not
 *  necessarily a row set for that month. `month` is the month the limit was
 *  set for and `inherited` says whether that differs from the month asked
 *  about, because editing an inherited limit writes a new row for the viewed
 *  month rather than rewriting history. */
export type Budget = {
  categoryId: number
  amount: string // DECIMAL(10,2), see Receipt.totalAmount
  month: string // YYYY-MM
  inherited: boolean
}

export type Transaction = {
  id: number
  userId: number
  receiptId: number | null
  date: string // YYYY-MM-DD — when the money was spent, not when the row was made
  merchantName: string
  amount: string // DECIMAL(10,2), see Receipt.totalAmount
  categoryId: number | null
  /** The category's name, flattened from the relation. Null means the category
   *  was deleted — the API requires one on create, so this is never "the user
   *  didn't pick". Render it as "Uncategorised". */
  category: string | null
  /** The transaction's author, flattened from the relation. Always present —
   *  it's the caller's own first name when there's no active share, and
   *  whichever household member actually entered the row when there is. */
  ownerName: string
  /** Non-null on a row the server generated from a RecurringTransaction
   *  template — see that type. A plain edit on this row (updateTransaction)
   *  only ever touches this one occurrence; it is never overwritten by later
   *  generation. */
  recurringTransactionId: number | null
  /** Mirrors its category's `preTax` as of when it was filed, and is kept as
   *  its own field rather than read through `categoryId` precisely so it
   *  survives the category being deleted. **Every net figure on the dashboard
   *  excludes these rows** — see `netTransactions` in useDashboard.ts, which is
   *  the one place the filter lives. */
  preTax: boolean
  createdAt: string
}

/** A recurring spending commitment — the template behind a chain of generated
 *  Transaction rows (see Transaction.recurringTransactionId). Unlike Income's
 *  recurring amount, which is summed live and never materialized, each
 *  month's occurrence here is a real Transaction row, because a transaction
 *  has to stay individually editable/deletable/receipt-attachable.
 *  `startMonth`/`endMonth` mirror Income's closed-range, forward-only-edit
 *  shape; unlike Income, `endMonth` may be set at creation. */
export type RecurringTransaction = {
  id: number
  userId: number
  merchantName: string
  amount: string // DECIMAL(10,2), see Receipt.totalAmount
  categoryId: number | null
  day: number // 1-31, the day-of-month occurrences post on
  startMonth: string // YYYY-MM
  endMonth: string | null // YYYY-MM; null means ongoing
  /** Stamped onto every occurrence the server generates from this series. */
  preTax: boolean
  createdAt: string
}

/** A distinct merchant name out of the pooled history, carrying the category
 *  it was last filed under — what the add form's autocomplete runs on.
 *  `merchantName` is the most recent spelling: the column is trimmed but never
 *  case-folded, so "Costco" and "costco" collapse to whichever was typed last. */
export type Merchant = {
  merchantName: string
  categoryId: number | null
}

/** A short-lived code the holder passes to someone out-of-band; the other
 *  person redeeming it is what creates the Share. Readable for its whole life,
 *  so the Share screen can show it again — there is deliberately no way to
 *  refresh one, only to cancel it. */
export type Invite = {
  code: string
  /** ISO timestamp. Rendered as an absolute wall-clock time, never a
   *  countdown — see SharePage. */
  expiresAt: string
}

/** A household sharing relationship. Its existence *is* the active state: the
 *  pending half lives in `Invite`, and a Share row only ever comes from
 *  redeeming a code, so a row means both people agreed.
 *
 *  Nothing else to configure, deliberately. There used to be a
 *  `budgetOwnerUserId` naming whose categories were canonical and a
 *  `showBothBudgets` widening reads to both — the pair that made a partner's
 *  categories visible but not editable. Both are gone: a share now has one set
 *  of categories, merged when the code was redeemed, which both members edit.
 *  See `SharePreview`. */
export type Share = {
  id: number
  /** The *other* member, resolved server-side per request — the two are stored
   *  as a normalized pair, so neither column is "the partner" on its own. */
  partner: { id: number; firstName: string; lastName: string; email: string }
}

/** What joining a household would do, from `POST /api/shares/preview`.
 *  Redeeming rewrites data — same-named categories collapse into the sender's
 *  and the joiner's limits on them are discarded — so this is shown and
 *  confirmed first. Previewing neither creates the share nor consumes the
 *  code. Names, not ids: it is read by a person deciding whether to join. */
export type SharePreview = {
  partner: { id: number; firstName: string; lastName: string; email: string }
  /** Collapsed into the partner's row of the same name. */
  merged: { name: string; preTax: boolean }[]
  /** Limits the caller loses, beside the partner's that replaces each.
   *  `theirs` is null when the partner has no limit on that category — the
   *  caller's cap goes either way, which is the point of showing it. */
  limitsReplaced: { name: string; yours: string; theirs: string | null }[]
  /** The caller's categories with no counterpart, kept as they are. */
  kept: { name: string; preTax: boolean }[]
}

/** One source of income, one-time or recurring — the counterpart to spending.
 *  Deliberately does not merge under a share the way Budget/Category do: both
 *  partners' income is visible together (for a household total) but stays
 *  attributed and separate, never combined into one row. `ownerName` follows
 *  the same always-present convention as Transaction's. `endMonth` is only
 *  ever non-null on a RECURRING row a later edit has closed off — see
 *  `updateIncome`. */
export type Income = {
  id: number
  userId: number
  source: string
  amount: string // DECIMAL(10,2), see Receipt.totalAmount
  type: 'ONE_TIME' | 'RECURRING'
  month: string // YYYY-MM
  endMonth: string | null
  ownerName: string
  createdAt: string
}

export class ApiError extends Error {
  // Declared and assigned rather than a constructor parameter property, which
  // the frontend's `erasableSyntaxOnly` tsconfig disallows.
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

// --- the live access token -------------------------------------------------
// The access token lives 15 minutes; the session behind it lives 30 days. This
// module holds the current one and renews it on the fly, so an expiry is never
// something a screen has to show the user.
//
// It is held *here* rather than pushed back into React state on every renewal:
// `Session.accessToken` is a dependency of the dashboard's fetch, so writing a
// new one into state would refetch the month and collapse whatever the user had
// open, twice an hour, for nothing. Callers keep passing the token they were
// given — `send` prefers this one when it has been renewed since.
let currentToken: string | null = null
let renewal: Promise<Session> | null = null
let onLost: (() => void) | null = null

export function setSessionToken(session: Session | null): void {
  currentToken = session?.accessToken ?? null
}

/** Called when a renewal fails, i.e. the refresh cookie is gone, expired, or
 *  already rotated: the session is over and only App.tsx can say so. */
export function onSessionLost(callback: () => void): void {
  onLost = callback
}

/** Single-flight, and that is load-bearing: refreshing *rotates*, so two
 *  concurrent renewals revoke each other and log the user out — the same race
 *  App.tsx's mount-effect ref guards against. The dashboard fires three calls
 *  in one Promise.all, so all three can expire together and must share one. */
function renew(): Promise<Session> {
  renewal ??= refreshSession()
    .then((session) => {
      currentToken = session.accessToken
      return session
    })
    .catch((e: unknown) => {
      currentToken = null
      onLost?.()
      throw e
    })
    .finally(() => {
      renewal = null
    })
  return renewal
}

const withAuth = (init: RequestInit, token?: string): RequestInit => ({
  ...init,
  headers: {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...init.headers,
  },
})

/** Every request goes through here. A 401 on an authed call means the access
 *  token expired mid-session: renew once and replay the request. Auth routes
 *  are excluded because renewing *is* one of them — retrying there would
 *  recurse. A failed renewal returns the original 401 so the caller still sees
 *  a real error rather than hanging. */
async function send(path: string, init: RequestInit, token?: string): Promise<Response> {
  const res = await fetch(`${API_URL}${path}`, withAuth(init, currentToken ?? token))
  if (res.status !== 401 || !token || path.startsWith('/api/auth')) return res

  try {
    const session = await renew()
    // Once, never twice: a second 401 is a real one.
    return await fetch(`${API_URL}${path}`, withAuth(init, session.accessToken))
  } catch {
    return res
  }
}

async function failure(path: string, init: RequestInit, res: Response): Promise<ApiError> {
  const detail = await res.json().catch(() => null)
  return new ApiError(
    res.status,
    `${init.method ?? 'GET'} ${path} failed: ${res.status}${detail?.error ? ` — ${detail.error}` : ''}`,
  )
}

async function request<T>(path: string, init: RequestInit = {}, token?: string): Promise<T> {
  const res = await send(path, init, token)
  if (!res.ok) throw await failure(path, init, res)
  return res.json() as Promise<T>
}

/** For the 204 routes. `request` always parses a JSON body, so routing an empty
 *  response through it throws *after* the write has already happened — which
 *  reads as a failed delete that actually succeeded. */
async function requestVoid(path: string, init: RequestInit, token: string): Promise<void> {
  const res = await send(path, init, token)
  if (!res.ok) throw await failure(path, init, res)
}

// --- auth ------------------------------------------------------------------
// `credentials: 'include'` is what makes the browser send and store the
// httpOnly refresh cookie across the :5173 -> :3000 origin boundary. Without
// it the cookie is silently dropped and every session lasts 15 minutes.
const authRequest = <T>(path: string, body?: unknown) =>
  request<T>(path, {
    method: 'POST',
    credentials: 'include',
    ...(body ? { body: JSON.stringify(body) } : {}),
  })

export const signInWithGoogle = (idToken: string) =>
  authRequest<Session>('/api/auth/google', { idToken })

/** Silent login: succeeds only if a valid refresh cookie survived from a
 *  previous visit. Throws ApiError(401) when there is no session to restore. */
export const refreshSession = () => authRequest<Session>('/api/auth/refresh')

export const logout = () => authRequest<{ ok: boolean }>('/api/auth/logout')

export const logoutEverywhere = (token: string) =>
  request<{ ok: boolean; revoked: number }>(
    '/api/auth/logout-all',
    { method: 'POST', credentials: 'include' },
    token,
  )

// --- data (all require an access token) ------------------------------------
// None of these take a userId any more: the backend scopes every query to the
// user the access token identifies.

export const getHealth = () => request<{ status: string; uptime: number }>('/api/health')

export const getMe = (token: string) => request<UserProfile>('/api/users/me', {}, token)

export const getReceipts = (token: string) => request<Receipt[]>('/api/receipts', {}, token)

/** `range` is inclusive at both ends and optional — omitting it still means
 *  "every transaction". The month view is a preset over this one filter. */
export const getTransactions = (token: string, range?: { from: string; to: string }) =>
  request<Transaction[]>(
    `/api/transactions${range ? `?from=${range.from}&to=${range.to}` : ''}`,
    {},
    token,
  )

export const createTransaction = (
  token: string,
  body: {
    merchantName: string
    amount: string
    categoryId: number
    date: string
    receiptId?: number | null
  },
) => request<Transaction>('/api/transactions', { method: 'POST', body: JSON.stringify(body) }, token)

/** Partial by design: only the fields present are written. Omitting a field
 *  leaves it alone; sending `receiptId: null` or `categoryId: null` explicitly
 *  clears it. Do not "helpfully" send the whole object. */
export const updateTransaction = (
  token: string,
  id: number,
  patch: Partial<{
    merchantName: string
    amount: string
    categoryId: number | null
    date: string
    receiptId: number | null
  }>,
) =>
  request<Transaction>(
    `/api/transactions/${id}`,
    { method: 'PATCH', body: JSON.stringify(patch) },
    token,
  )

/** 204, no body. Hard delete: there is no trash to restore from. */
export const deleteTransaction = (token: string, id: number) =>
  requestVoid(`/api/transactions/${id}`, { method: 'DELETE' }, token)

// --- recurring transactions --------------------------------------------------
// The template behind a recurring transaction's generated occurrences. See
// RecurringTransaction's own doc comment for how this differs from Income's
// recurring shape.

/** The caller's own series, independent of any month in view — used to seed
 *  the edit-scope prompt (EditPanel) with the series' current values. */
export const getRecurringTransactions = (token: string) =>
  request<RecurringTransaction[]>('/api/recurring-transactions', {}, token)

/** Creates the series and its first occurrence (a real Transaction row)
 *  together, returning both — the caller needs the occurrence's own id (to
 *  scroll to / highlight it), not the series'. Unlike `createIncome`,
 *  `endMonth` may be set here — see RecurringTransaction. */
export const createRecurringTransaction = (
  token: string,
  body: { merchantName: string; amount: string; categoryId: number; date: string; endMonth?: string | null },
) =>
  request<{ series: RecurringTransaction; transaction: Transaction }>(
    '/api/recurring-transactions',
    { method: 'POST', body: JSON.stringify(body) },
    token,
  )

/** A plain field correction — renaming the merchant. Only affects future,
 *  not-yet-generated months; an already-generated occurrence is its own
 *  Transaction row and is edited directly via `updateTransaction`. */
export const updateRecurringTransaction = (token: string, id: number, patch: { merchantName: string }) =>
  request<RecurringTransaction>(
    `/api/recurring-transactions/${id}`,
    { method: 'PATCH', body: JSON.stringify(patch) },
    token,
  )

/** Changes the series *going forward*: closes the current row at the month
 *  before `effectiveMonth` and opens a new one there with the new values.
 *  Anything already generated at or after `effectiveMonth` is reassigned and
 *  rewritten in place, not regenerated, so an edited/receipted occurrence
 *  there survives. Returns the new row. */
export const updateRecurringTransactionForward = (
  token: string,
  id: number,
  body: { merchantName?: string; amount?: string; categoryId?: number | null; effectiveMonth: string },
) =>
  request<RecurringTransaction>(
    `/api/recurring-transactions/${id}`,
    { method: 'PATCH', body: JSON.stringify(body) },
    token,
  )

/** "Stop recurring after this month" — closes the series with no
 *  replacement. Nothing is deleted: future months were never pre-generated. */
export const endRecurringTransaction = (token: string, id: number, endMonth: string) =>
  request<RecurringTransaction>(
    `/api/recurring-transactions/${id}`,
    { method: 'PATCH', body: JSON.stringify({ endMonth }) },
    token,
  )

/** 204. Deletes the series only — its already-generated Transaction rows
 *  survive with recurringTransactionId set to null, same rule category
 *  deletion already follows. */
export const deleteRecurringTransaction = (token: string, id: number) =>
  requestVoid(`/api/recurring-transactions/${id}`, { method: 'DELETE' }, token)

/** Every merchant ever used, with the category it was last filed under — the
 *  whole list, fetched once, filtered on the client. `categoryId` can name a
 *  category this user cannot see (a share whose budget owner changed) or one
 *  since deleted, so check it against `categories` before selecting it. */
export const getMerchants = (token: string) =>
  request<Merchant[]>('/api/transactions/merchants', {}, token)

export const getCategories = (token: string) => request<Category[]>('/api/categories', {}, token)

/** Find-or-create on the server: sending a name that already exists (in any
 *  case) returns the existing row rather than failing, so the caller can always
 *  treat the response as "the category to select". */
/** Find-or-create by name. 409 when the name already belongs to a category on
 *  the *other* side of the pre-tax line — a name match there is a real
 *  collision the user resolves by choosing a distinct one, not a second row
 *  the picker would show twice. */
export const createCategory = (token: string, name: string, preTax = false) =>
  request<Category>('/api/categories', { method: 'POST', body: JSON.stringify({ name, preTax }) }, token)

/** Rename. 409 when the name already belongs to another of your categories,
 *  compared case-insensitively — the same rule `createCategory` matches on. */
export const updateCategory = (token: string, id: number, name: string) =>
  request<Category>(
    `/api/categories/${id}`,
    { method: 'PATCH', body: JSON.stringify({ name }) },
    token,
  )

/** Deletes the label, not the spending: this category's transactions survive
 *  with `categoryId: null` (they read as "Uncategorised" from then on) while
 *  its limits are removed in *every* month. 204. */
export const deleteCategory = (token: string, id: number) =>
  requestVoid(`/api/categories/${id}`, { method: 'DELETE' }, token)

// --- budgets ---------------------------------------------------------------

/** Effective limits for `month`: one entry per category that has one, so a
 *  category absent from the result has no limit yet — which is not the same as
 *  a limit of zero. */
export const getBudgets = (token: string, month: string) =>
  request<Budget[]>(`/api/budgets?month=${month}`, {}, token)

/** Has this user ever set a budget, at all — independent of which month is in
 *  view. Used once for the first-run nudge; see the route's own comment for
 *  why `GET /?month=` can't answer the same question. */
export const getBudgetsExist = (token: string) =>
  request<{ exists: boolean }>('/api/budgets/exists', {}, token)

/** Upsert of one (categoryId, month) row. PUT, not POST: setting the same
 *  limit twice has to mean the same as setting it once. */
export const putBudget = (
  token: string,
  body: { categoryId: number; month: string; amount: string },
) => request<Budget>('/api/budgets', { method: 'PUT', body: JSON.stringify(body) }, token)

/** Removes the row set *for that exact month*. The category then falls back to
 *  whatever earlier month it inherits from — which may be another number, not
 *  "no budget". 204. */
export const deleteBudget = (token: string, categoryId: number, month: string) =>
  requestVoid(`/api/budgets/${categoryId}?month=${month}`, { method: 'DELETE' }, token)

// --- income ------------------------------------------------------------------

/** Income *effective* in `month` — every row in scope for the caller
 *  (including a share partner's, view-only), a ONE_TIME row set for exactly
 *  this month, or a RECURRING row whose range covers it. */
export const getIncomes = (token: string, month: string) =>
  request<Income[]>(`/api/incomes?month=${month}`, {}, token)

export const createIncome = (
  token: string,
  body: { source: string; amount: string; type: 'ONE_TIME' | 'RECURRING'; month: string },
) => request<Income>('/api/incomes', { method: 'POST', body: JSON.stringify(body) }, token)

/** A plain field correction — renaming the source, or fixing a ONE_TIME
 *  amount. Never use this to change a RECURRING amount; that goes through
 *  `updateRecurringIncomeAmount` so past months keep the value they actually
 *  had. */
export const updateIncome = (token: string, id: number, patch: Partial<{ source: string; amount: string }>) =>
  request<Income>(`/api/incomes/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }, token)

/** Changes a RECURRING income's amount *going forward*: the current row is
 *  closed off at the month before `effectiveMonth`, and a new one starts
 *  there with the new amount, so a raise doesn't silently change what an
 *  earlier month was actually compared against. Returns the new row, not the
 *  one that was closed. */
export const updateRecurringIncomeAmount = (
  token: string,
  id: number,
  body: { amount: string; effectiveMonth: string },
) => request<Income>(`/api/incomes/${id}`, { method: 'PATCH', body: JSON.stringify(body) }, token)

/** 204. Only ever your own row — a share partner's income is visible but not
 *  yours to delete. */
export const deleteIncome = (token: string, id: number) =>
  requestVoid(`/api/incomes/${id}`, { method: 'DELETE' }, token)

// --- sharing -----------------------------------------------------------------

/** The caller's active share, or null. */
export const getMyShare = (token: string) => request<Share | null>('/api/shares/me', {}, token)

/** Redeems an invite code, which is the only way a share is ever created — the
 *  redeeming *is* the consent. The caller becomes the partner; whoever made the
 *  code is the initiator and keeps their budgets canonical. Rate-limited
 *  server-side, so 429 is a real answer here; see `shareMessage`. */
export const createShare = (token: string, code: string) =>
  request<Share>('/api/shares', { method: 'POST', body: JSON.stringify({ code }) }, token)

/** The caller's live invite code, or null. Idempotent: if they already have a
 *  live code this returns that one rather than replacing it, so a code already
 *  passed to someone keeps working. */
export const createInvite = (token: string) =>
  request<Invite>('/api/invites', { method: 'POST' }, token)

/** The caller's live invite, or null. Carries the code itself — it is stored in
 *  plaintext so the sender can reopen the screen and reread it. */
export const getMyInvite = (token: string) => request<Invite | null>('/api/invites/me', {}, token)

/** Cancels the caller's invite. 204 whether or not there was one. */
export const cancelInvite = (token: string) =>
  requestVoid('/api/invites/me', { method: 'DELETE' }, token)

/** Turns an API rejection into something worth showing on the Share screen.
 *  The raw `ApiError.message` carries the method and path ("POST /api/shares
 *  failed: 404 — …"), which is right for the unexpected-error banner and wrong
 *  for a mistyped code. Every error this screen can actually produce has a
 *  sentence worth reading, so it gets one. */
export function shareMessage(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 404) return 'That code is not valid. Check it and try again.'
    if (e.status === 429) return 'Too many tries. Wait a few minutes and try again.'
    if (e.status === 409) return 'One of you is already sharing with someone else.'
    if (e.status === 400) return 'That code looks wrong — it should be eight digits.'
  }
  return e instanceof Error ? e.message : String(e)
}

/** What redeeming this code would merge, without redeeming it. Safe to call
 *  more than once: it does not consume the invite. Shares one rate-limit
 *  budget with `createShare` on the server, so a caller who burns their
 *  attempts previewing cannot then redeem. */
export const previewShare = (token: string, code: string) =>
  request<SharePreview>(
    '/api/shares/preview',
    { method: 'POST', body: JSON.stringify({ code }) },
    token,
  )

/** Ends the share. **Both members keep everything**: the server duplicates the
 *  household's categories and limits back to each of them and re-points their
 *  own transactions, so neither leaves with spending filed under a label the
 *  other owns. 204. */
export const deleteShare = (token: string, id: number) =>
  requestVoid(`/api/shares/${id}`, { method: 'DELETE' }, token)
