import { Router } from 'express'
import { badRequest, HttpError, optionalBoolean, parseIdParam, requiredString } from '../http.ts'
import { authedUserId, requireAuth } from '../middleware/auth.ts'
import { prisma } from '../prisma.ts'
import { budgetScope, effectiveBudgetOwnerId } from '../sharing.ts'

export const categoriesRouter = Router()

// As everywhere else: userId comes from the access token, so a caller can only
// ever see and create their own categories — unless they're in an active
// share, in which case every handler below resolves to the share's canonical
// budgetOwnerUserId instead, so both members read and write the same rows.
categoriesRouter.use(requireAuth)

// GET /api/categories
// Alphabetical, because this list is a picker rather than a feed — a user
// scanning for "Transport" wants it where the alphabet says it is, not wherever
// it happened to be created.
categoriesRouter.get('/', async (req, res, next) => {
  try {
    const categories = await prisma.category.findMany({
      // Both members' rows when the share shows both; each row carries its
      // `userId`, which is how the client groups them. Writes below stay on
      // the budget owner alone.
      where: { userId: { in: (await budgetScope(authedUserId(req))).userIds } },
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
// The lookup stays keyed on the **name alone**, deliberately not on
// (name, preTax). A category is net or pre-tax and never both, so a name match
// with the opposite flag is a real collision the user has to resolve by
// choosing another name ("Pre-tax Retirement" beside "Retirement") — not a
// second row the picker would show twice. @@unique([userId, name]) forbids
// that row regardless; answering 409 here says *why* instead of leaking a
// constraint name.
categoriesRouter.post('/', async (req, res, next) => {
  try {
    const userId = await effectiveBudgetOwnerId(authedUserId(req))
    const name = requiredString(req.body, 'name')
    const preTax = optionalBoolean(req.body, 'preTax') ?? false

    const existing = await prisma.category.findFirst({
      where: { userId, name: { equals: name, mode: 'insensitive' } },
    })
    if (existing) {
      if (existing.preTax !== preTax) {
        throw new HttpError(
          409,
          `You already have a ${existing.preTax ? 'pre-tax' : 'non-pre-tax'} category named "${existing.name}" — pick a different name`,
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
// as on POST: @@unique([userId, name]) only catches exact duplicates, so
// renaming "Dining" to "groceries" while "Groceries" exists would otherwise
// create two categories the picker shows as the same thing. A concurrent pair
// of renames could still slip past it — the index then answers with P2002,
// which the error middleware already maps to the same 409.
categoriesRouter.patch('/:id', async (req, res, next) => {
  try {
    const userId = await effectiveBudgetOwnerId(authedUserId(req))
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
      where: { userId, id: { not: id }, name: { equals: name, mode: 'insensitive' } },
      select: { id: true },
    })
    if (clash) throw new HttpError(409, `You already have a category named "${name}"`)

    // updateMany, not update: the userId sits in the WHERE clause, so a caller
    // cannot rename another user's category by guessing its id.
    const { count } = await prisma.category.updateMany({ where: { id, userId }, data: { name } })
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
    // deleteMany for the same reason PATCH uses updateMany, above.
    const { count } = await prisma.category.deleteMany({
      where: { id: parseIdParam(req.params.id), userId: await effectiveBudgetOwnerId(authedUserId(req)) },
    })
    if (count === 0) throw new HttpError(404, `No category with id ${req.params.id}`)
    res.status(204).end()
  } catch (err) {
    next(err)
  }
})
