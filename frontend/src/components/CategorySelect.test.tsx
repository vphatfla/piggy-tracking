import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ApiError, type Category } from '../api'
import { aCategory } from '../test/factories'
import { CategorySelect } from './CategorySelect'

const netCategory = aCategory()

function renderSelect(onCreate: (name: string) => Promise<Category>) {
  const onChange = vi.fn()
  render(<CategorySelect categories={[netCategory]} value={31} onChange={onChange} onCreate={onCreate} />)
  return { onChange }
}

/** Open the inline name field via the picker's "+ New category…" sentinel, the
 *  only way a user reaches it. */
async function startDraft(name: string) {
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Category' }), 'new')
  const field = screen.getByRole('textbox', { name: 'New category name' })
  await userEvent.type(field, name)
  return field
}

const saveButton = () => screen.getByRole('button', { name: 'Save' })
const draftField = () => screen.queryByRole('textbox', { name: 'New category name' })

describe('CategorySelect inline create', () => {
  it('creates and selects a category', async () => {
    const created = aCategory({ id: 40, name: 'Pre-tax 401k', preTax: true })
    const { onChange } = renderSelect(vi.fn(async () => created))

    await startDraft('Pre-tax 401k')
    await userEvent.click(saveButton())

    expect(onChange).toHaveBeenCalledWith(40)
    // The draft closes only on success — it is how the user sees it landed.
    expect(draftField()).not.toBeInTheDocument()
  })

  // The second silent failure. `createCategory` is find-or-create, so the only
  // real rejection is the 409 for a name the other side of the pre-tax line
  // already holds. With no catch it threw straight past the draft teardown: the
  // field stayed open, nothing was said, and creating a category looked like it
  // had quietly done nothing.
  describe('on a 409', () => {
    const conflict = () =>
      vi.fn(async () => {
        throw new ApiError(409, 'POST /api/categories failed: 409 — name already in use')
      })

    it('explains the collision instead of failing silently', async () => {
      renderSelect(conflict())
      await startDraft('Groceries')
      await userEvent.click(saveButton())

      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent(/already used by a category on the other side of the pre-tax line/i)
      // Not the raw developer-facing message from `failure()`.
      expect(alert).not.toHaveTextContent('POST /api/categories')
    })

    it('keeps the draft open so the name can be edited', async () => {
      renderSelect(conflict())
      await startDraft('Groceries')
      await userEvent.click(saveButton())

      await screen.findByRole('alert')
      expect(draftField()).toHaveValue('Groceries')
      expect(saveButton()).toBeEnabled()
    })

    it('does not select anything', async () => {
      const { onChange } = renderSelect(conflict())
      await startDraft('Groceries')
      await userEvent.click(saveButton())

      await screen.findByRole('alert')
      expect(onChange).not.toHaveBeenCalled()
    })

    it('clears the message once a retry succeeds', async () => {
      const created = aCategory({ id: 41, name: 'Pre-tax Groceries', preTax: true })
      let attempt = 0
      renderSelect(
        vi.fn(async () => {
          if (attempt++ === 0) throw new ApiError(409, 'conflict')
          return created
        }),
      )

      await startDraft('Groceries')
      await userEvent.click(saveButton())
      await screen.findByRole('alert')

      await userEvent.type(screen.getByRole('textbox', { name: 'New category name' }), ' two')
      await userEvent.click(saveButton())

      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(draftField()).not.toBeInTheDocument()
    })

    it('does not carry the message into a fresh draft', async () => {
      renderSelect(conflict())
      await startDraft('Groceries')
      await userEvent.click(saveButton())
      await screen.findByRole('alert')

      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
      await startDraft('Anything')

      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })
  })

  it('surfaces a non-409 failure too', async () => {
    renderSelect(vi.fn(async () => { throw new Error('network down') }))
    await startDraft('Pre-tax 401k')
    await userEvent.click(saveButton())

    expect(await screen.findByRole('alert')).toHaveTextContent('network down')
  })

  it('treats an empty save as a cancel', async () => {
    const onCreate = vi.fn()
    renderSelect(onCreate)
    await startDraft('   ')
    await userEvent.click(saveButton())

    expect(onCreate).not.toHaveBeenCalled()
    expect(draftField()).not.toBeInTheDocument()
  })
})
