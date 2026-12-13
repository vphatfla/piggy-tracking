import type { Category } from '../api'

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
