import type { Category, Share, SharePreview, Transaction } from '../api'

/** `Category` fixtures for the component specs. A helper rather than literals
 *  in each file so a new required field is one edit here, not six. */
export const aCategory = (over: Partial<Category> = {}): Category => ({
  id: 31,
  userId: 1,
  name: 'Groceries',
  preTax: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  ...over,
})

/** A live share. Carries only `id` and `partner` now — `budgetOwnerUserId` and
 *  `showBothBudgets` are gone, because a share has one merged set of
 *  categories that both members edit. */
export const aShare = (over: Partial<Share> = {}): Share => ({
  id: 7,
  partner: { id: 2, firstName: 'Bea', lastName: 'Rivera', email: 'bea@example.com' },
  ...over,
})

/** What `POST /api/shares/preview` returns: the merge the joiner is asked to
 *  accept before any of it happens. */
export const aSharePreview = (over: Partial<SharePreview> = {}): SharePreview => ({
  partner: { id: 2, firstName: 'Bea', lastName: 'Rivera', email: 'bea@example.com' },
  merged: [],
  limitsReplaced: [],
  kept: [],
  ...over,
})

/** One transaction as the API serializes it. Twelve fields, of which a search
 *  or ordering spec cares about three — so the rest live here rather than in
 *  every literal, same reason `aCategory` exists. `id` defaults are left to
 *  the caller: specs that assert on order compare ids, so they want to choose
 *  them. */
export const aTransaction = (over: Partial<Transaction> = {}): Transaction => ({
  id: 1,
  userId: 1,
  receiptId: null,
  date: '2026-12-01',
  merchantName: 'Costco',
  amount: '48.75',
  categoryId: 31,
  category: 'Groceries',
  ownerName: 'Test',
  recurringTransactionId: null,
  preTax: false,
  createdAt: '2026-12-01T00:00:00.000Z',
  ...over,
})
