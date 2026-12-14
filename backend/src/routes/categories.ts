import { Router } from 'express'
import { badRequest, HttpError, optionalBoolean, parseIdParam, requiredString } from '../http.ts'
import { authedUserId, requireAuth } from '../middleware/auth.ts'
import { prisma } from '../prisma.ts'
import { visibleUserIds } from '../sharing.ts'

export const categoriesRouter = Router()

// As everywhere else: userId comes from the access token, never the request.
// Under a share every handler below resolves to `visibleUserIds` — both
// members read *and* write the same categories, exactly as they do
// transactions. There is no owner and no read-only half any more; redeeming
// the invite already merged the two sets into one (src/household.ts).
categoriesRouter.use(requireAuth)

// GET /api/categories
// Alphabetical, because this list is a picker rather than a feed — a user
// scanning for "Transport" wants it where the alphabet says it is, not wherever
// it happened to be created.
categoriesRouter.get('/', async (req, res, next) => {
  try {
    const categories = await prisma.category.findMany({
      // Both members' rows under a share, and the merge at redemption is what
      // guarantees no two of them are the same category under two spellings.
      where: { userId: { in: await visibleUserIds(authedUserId(req)) } },
      orderBy: [{ name: 'asc' }, { userId: 'asc' }],
    })
    res.json(categories)
  } catch (err) {
    next(err)
  }
})

// POST /api/categories  { name, preTax? }
//
// Find-or-create, not create: typing "groceries" when "Groceries" already
// exists should select the existing one, not fail with a 409 the user has no
// way to act on. 200 means "you already had this", 201 means "made you one".
//
// The case-insensitive lookup is the real uniqueness rule; the
// @@unique([userId, name]) index only catches exact duplicates. Two concurrent
// creates differing only in case could therefore both insert. For a
// single-user app driven by a dropdown that is not worth defending against —
// the fix, if it ever is, is a citext column rather than a lock.
//
// **The lookup spans the household, the create does not.** Searching
// `visibleUserIds` is what keeps one name to one category when two people
// share: without it each member would make their own "Groceries" and the
// picker would show it twice, which is exactly what the merge at redemption
// exists to undo. The row itself is created under the caller, because somebody
// has to own it and the choice is now immaterial — both members may rename and
// delete it either way.
//
// The lookup stays keyed on the **name alone**, deliberately not on
// (name, preTax). A category is net or pre-tax and never both, so a name match
// with the opposite flag is a real collision the user has to resolve by
// choosing another name ("Pre-tax Retirement" beside "Retirement") — not a
// second row the picker would show twice. @@unique([userId, name]) forbids
// that row within one user regardless; answering 409 here says *why* instead
// of leaking a constraint name, and is the only thing covering the pair
// across a share.
categoriesRouter.post('/', async (req, res, next) => {
  try {
    const userId = authedUserId(req)
    const name = requiredString(req.body, 'name')
    const preTax = optionalBoolean(req.body, 'preTax') ?? false

    const existing = await prisma.category.findFirst({
      where: {
        userId: { in: await visibleUserIds(userId) },
        name: { equals: name, mode: 'insensitive' },
      },
    })
    if (existing) {
      if (existing.preTax !== preTax) {
        throw new HttpError(
          409,
          `There is already a ${existing.preTax ? 'pre-tax' : 'non-pre-tax'} category named "${existing.name}" — pick a different name`,
        )
      }
      res.json(existing)
      return
    }

    const category = await prisma.category.create({ data: { userId, name, preTax } })
    res.status(201).json(category)
  } catch (err) {
    next(err)
  }
})

// PATCH /api/categories/:id  { name }
//
// Rename. The case-insensitive lookup below is the real uniqueness rule, same
// as on POST, and it spans the household for the same reason: renaming
// "Dining" to "groceries" while either member holds "Groceries" would create
// two categories the picker shows as the same thing. A concurrent pair of
// renames could still slip past it — the index then answers with P2002, which
// the error middleware already maps to the same 409, though only for a clash
// within one member's own rows.
//
// Either member may rename any household category. There is no owner to defer
// to any more, which is the point: the previous design made the partner's rows
// read-only and offered "switch the owner" as the way to edit them.
categoriesRouter.patch('/:id', async (req, res, next) => {
  try {
    const scope = await visibleUserIds(authedUserId(req))
    const id = parseIdParam(req.params.id)
    const name = requiredString(req.body, 'name')
    // Refused rather than ignored. Flipping `preTax` would retroactively
    // reclassify every transaction already filed here — moving historical
    // money in or out of months that were already scored — and silently
    // accepting the field would make that look like it worked. Renaming
    // across the boundary is the supported path.
    if ('preTax' in (req.body ?? {})) {
      throw badRequest('preTax cannot be changed on an existing category')
    }

    const clash = await prisma.category.findFirst({
      where: { userId: { in: scope }, id: { not: id }, name: { equals: name, mode: 'insensitive' } },
      select: { id: true },
    })
    if (clash) throw new HttpError(409, `There is already a category named "${name}"`)

    // updateMany, not update: the scope sits in the WHERE clause, so a caller
    // cannot rename a category outside their household by guessing its id.
    const { count } = await prisma.category.updateMany({
      where: { id, userId: { in: scope } },
      data: { name },
    })
    if (count === 0) throw new HttpError(404, `No category with id ${id}`)

    res.json(await prisma.category.findUniqueOrThrow({ where: { id } }))
  } catch (err) {
    next(err)
  }
})

// DELETE /api/categories/:id
//
// Deletes the label, never the spending. The schema does the rest: this
// category's transactions survive with `categoryId` set to NULL (they surface
// as "Uncategorised" and stop counting against any limit), while its budget
// rows cascade away — in every month, not just the one the caller happens to
// be looking at. That asymmetry is deliberate; see backend/CLAUDE.md.
categoriesRouter.delete('/:id', async (req, res, next) => {
  try {
    // deleteMany for the same reason PATCH uses updateMany, above. Either
    // member may delete a household category, and it takes both members'
    // spending down to "Uncategorised" with it — which is why the frontend's
    // confirmation says so rather than naming only the caller's rows.
    const { count } = await prisma.category.deleteMany({
      where: {
        id: parseIdParam(req.params.id),
        userId: { in: await visibleUserIds(authedUserId(req)) },
      },
    })
    if (count === 0) throw new HttpError(404, `No category with id ${req.params.id}`)
    res.status(204).end()
  } catch (err) {
    next(err)
  }
})
