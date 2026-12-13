import { useState } from 'react'
import { ApiError } from '../api'
import type { Category } from '../api'
import { useCategoryOwners } from '../categoryOwners'
import { inputClasses } from '../ui'
import { ChevronDown } from './icons'

/** Sentinel option value. A string, because that is all a <select> carries, and
 *  one that cannot collide with a numeric id. */
const NEW_CATEGORY = 'new'

/** A native <select> rather than a custom listbox: on iOS this is the system
 *  wheel picker, which is the HIG-correct control and brings keyboard and
 *  VoiceOver support for free. The chevron is drawn by us because Tailwind's
 *  reset strips the platform one. */
export function CategorySelect({
  categories,
  value,
  onChange,
  onCreate,
}: {
  categories: Category[]
  value: number | null
  onChange: (id: number) => void
  onCreate: (name: string) => Promise<Category>
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const { labelFor, budgetOwnerId } = useCategoryOwners()

  /** Leaving the draft, by Cancel, Escape, or a save that landed. Clears the
   *  error with it so a stale collision message cannot reappear over the next
   *  name the user types. */
  function closeDraft() {
    setDraft(null)
    setError(null)
  }

  // Collapse same-named categories (both members tend to have a "Groceries")
  // into one option. The representative is whichever sibling is already
  // selected — so an in-flight pick (e.g. from merchant autocomplete, which
  // can hand back either duplicate's id) never goes blank — otherwise the
  // budget owner's copy, since that's what "+ New category" always resolves
  // to from here on. Unshared or showing one member's set, every name-group
  // has exactly one row, so this is a no-op.
  //
  // `preTax` is part of the key, not just the name. Within one user the two
  // sides can never share a name (POST /api/categories 409s), but across a
  // share they can — one member's net "Retirement" and the other's pre-tax
  // one — and merging those would file money on the wrong side of the line.
  const byName = new Map<string, Category[]>()
  for (const c of categories) {
    const key = `${c.preTax ? 'pre' : 'net'}:${c.name.toLowerCase()}`
    byName.set(key, [...(byName.get(key) ?? []), c])
  }
  const merged = [...byName.values()].map(
    (group) => group.find((c) => c.id === value) ?? group.find((c) => c.userId === budgetOwnerId) ?? group[0],
  )

  // Split pre-tax categories into their own labelled group — only when the
  // list actually holds both sides. The add form hands over one side at a
  // time (see `addCategoryOptions`), so there the label would be noise; an
  // edit panel hands over everything, and there it is the only thing telling
  // the user which side re-filing a row would move it to.
  const mixed = merged.some((c) => c.preTax) && merged.some((c) => !c.preTax)

  // Only populated while a share shows both members' categories; otherwise
  // every label is null and the list stays flat, exactly as before.
  const groups = new Map<string, Category[]>()
  for (const c of merged) {
    const owner = labelFor(c) ?? ''
    const label = mixed && c.preTax ? (owner ? `Pre-tax · ${owner}` : 'Pre-tax') : owner
    groups.set(label, [...(groups.get(label) ?? []), c])
  }

  async function save() {
    const name = draft?.trim()
    // An empty save is a cancel: there is nothing to create, and refusing with
    // an error would be pedantic about a field the user clearly abandoned.
    if (!name) {
      closeDraft()
      return
    }
    setSaving(true)
    setError(null)
    try {
      // The component selects the result itself rather than leaving that to the
      // parent: this select is used both by the add form and by an edit panel,
      // and only one of them wants the add form's selection to move.
      onChange((await onCreate(name)).id)
      closeDraft()
    } catch (e) {
      // `onCreate` is find-or-create, so almost nothing here fails — which is
      // exactly why this went unhandled. The one real case is the 409 for a
      // name the *other* side of the pre-tax line already holds, and without a
      // catch it threw past `setDraft(null)`: the draft stayed open with no
      // message, so creating a category looked like it silently did nothing.
      //
      // The draft stays open on purpose now. The name is the thing the user
      // has to change, so it must still be there to edit.
      setError(
        e instanceof ApiError && e.status === 409
          ? `“${name}” is already used by a category on the other side of the pre-tax line. Pick a different name.`
          : e instanceof Error
            ? e.message
            : String(e),
      )
    } finally {
      setSaving(false)
    }
  }

  if (draft !== null) {
    return (
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <input
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') closeDraft()
              if (e.key === 'Enter') {
                // The form's own submit would post a transaction; this Enter
                // means "save the category".
                e.preventDefault()
                void save()
              }
            }}
            placeholder="New category"
            aria-label="New category name"
            aria-invalid={error !== null}
            className={`${inputClasses} min-w-0 flex-1`}
          />
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving}
            className="flex min-h-11 shrink-0 items-center rounded-control px-3 text-body font-semibold text-accent-text transition-opacity duration-200 ease-out hover:opacity-70 disabled:opacity-40 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          >
            {saving ? 'Saving…' : 'Save'}
          </button>
          <button
            type="button"
            onClick={closeDraft}
            className="flex min-h-11 shrink-0 items-center rounded-control px-3 text-body text-label-secondary transition-opacity duration-200 ease-out hover:opacity-70 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          >
            Cancel
          </button>
        </div>
        {/* `role="alert"` so the reason is announced, not just drawn: the
            failure arrives after the tap, with focus still in the input. */}
        {error !== null && (
          <p role="alert" className="rounded-control bg-danger/10 px-3 py-2 text-footnote text-danger-text">
            {error}
          </p>
        )}
      </div>
    )
  }

  return (
    <div className="relative">
      <select
        value={value ?? ''}
        onChange={(e) => {
          if (e.target.value === NEW_CATEGORY) setDraft('')
          else onChange(Number(e.target.value))
        }}
        aria-label="Category"
        className={`${inputClasses} min-h-11 w-full appearance-none pr-9`}
      >
        {value === null && <option value="">Category</option>}
        {[...groups].map(([label, group]) => {
          const options = group.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))
          return label ? (
            <optgroup key={label} label={label}>
              {options}
            </optgroup>
          ) : (
            options
          )
        })}
        <option value={NEW_CATEGORY}>+ New category…</option>
      </select>
      <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-label-tertiary">
        <ChevronDown />
      </span>
    </div>
  )
}
