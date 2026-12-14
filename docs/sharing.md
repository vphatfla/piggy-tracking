# Household sharing: the invite flow

Why the invite code is shaped the way it is. The *mechanics* of sharing — what
pools, what merges, what stays private — are in `backend/CLAUDE.md` and the
`Share` doc-comment. This file is about the part that is a security argument
rather than a product decision, because that part is easy to undo by accident.

## The problem it solves

`POST /api/shares` used to take `{ partnerEmail }` and create a **live share
immediately**. Two things wrong with that:

1. **Nobody was asked.** One user could pool another user's entire financial
   history by typing their email address. The other person found out by
   noticing their dashboard had changed.
2. **It was an email-enumeration oracle.** It returned 404 on an unknown
   address, so anyone with an account could test whether a given email was
   registered.

The frontend's "Invite someone — coming soon" button was a deliberate no-op
precisely because wiring it up would have shipped exactly that.

Now: one user mints a code, passes it over out-of-band, the other redeems it.
**Redeeming is the consent**, and it is the only way a `Share` row is ever
created.

## Why `Invite` is a separate model and not a `status` on `Share`

`visibleUserIds` in `src/sharing.ts` is the function that decides what every
request can see. A `status` column on `Share` would mean it, and every place
that queries a share, need to remember a third state. Miss one and the app pools real financial data on an invite
nobody accepted. That is the worst available failure, so the design makes it
unrepresentable instead: **a `Share` row exists only after consent**, so its
mere presence is the whole of the state. Nothing in either resolver had to
learn anything new.

## Why 8 digits, and why the rate limiter is not optional

An 8-digit code is 10⁸ = 100,000,000 possibilities (~26.6 bits). That is small
enough that the arithmetic matters.

Probability of a successful blind guess over a period `T` is roughly:

```
(attempts per hour) x (how many codes are live) x T / 10^8
```

Two things fall out of that, and they are the two levers:

- **The limiter bounds the first factor.** `POST /api/shares` is capped at 5
  attempts per user per hour and **30 globally** per hour. The global cap is
  the one doing the security work: a per-user cap is defeated by registering
  more Google accounts, which costs an attacker nothing.
- **Short lifetimes bound the second.** A code lives one hour at most, and is
  **deleted the moment it is redeemed** rather than lingering until expiry. In
  practice a code is live for the few minutes between sending it and the
  recipient typing it.

At the global cap with three codes permanently live, that is ~0.8% per *year*
of continuous attack — and realistic usage is far below that, because `k` is
near zero almost always. Safe.

Three things that would break this, in descending order of likelihood:

1. **Removing or loosening the global cap.** Without it, 8 digits is not safe.
   See `src/middleware/rateLimit.ts`.
2. **Raising `INVITE_EXPIRY_MINUTES` a long way.** It is a security parameter,
   not a convenience knob. An invite valid for a week is ~170× the exposure of
   one valid for an hour.
3. **Shortening the code.** 6 digits is 100× worse — at the same caps it is
   ~54% per year of sustained attack, which is only survivable because real
   usage keeps `k` near zero. That makes the safety rest on a usage
   assumption rather than on the design. 8 digits does not need the assumption.

### Why not TOTP

Considered and rejected. A TOTP code's output space is the same 10⁶–10⁸
however it is derived — deriving it from a secret and a timestamp buys
statelessness and rotation, not guess-resistance. Worse, rotation actively
breaks the use case: a code you text someone has to stay valid while they read
it and type it, and widening the acceptance window to cover that makes *many*
codes valid at once, which is strictly worse than one static code. TOTP also
presumes both parties already share a secret, and here the recipient is
precisely the person who does not have one yet.

MFA gets away with 6 digits because it is a *second* factor behind a password
**and** is aggressively rate-limited — not because of how the digits are
computed.

## How "one active share per user" is actually enforced

This is the subtlest part of the feature, and the first design of it was
wrong, so the reasoning is worth keeping.

The rule spans two columns — a user may be in `userLoId` *or* `userHiId` — so
no unique index over `Share` expresses it, which makes the obvious
implementation a read: *"is there a share naming either of us?"*

**That read does not work.** It matches rows that do not exist yet, and a read
matching nothing takes no lock, under READ COMMITTED — which is what Prisma
opens an interactive transaction with. Two concurrent redemptions both see "no
conflict" and both insert.

### The two races

**Mutual redemption.** Ada and Bea each generate a code and send it to the
other, neither realising. Both tap Join at once. Both reads return zero rows;
both insert. Two active shares for the same pair — and `activeShare()` is a
`findFirst` with no `ORDER BY`, so every share-aware read resolves against
whichever row Postgres returns that time. Both redemptions also run a merge,
so the two category sets are collapsed twice. No error, nothing logged.

**Two codes, one redeemer.** Bea and Cal both send codes to Ada; Ada redeems
both at once (two tabs, or a retry on a slow network). Ada ends up in two
shares with two different people, while Bea and Cal cannot see each other.

### The fix: claim the User rows

`User.activeShareId` moves the invariant onto rows that **always exist**.
Redemption creates the Share, then:

```ts
const claimed = await tx.user.updateMany({
  where: { id: { in: [invite.creatorId, userId] }, activeShareId: null },
  data: { activeShareId: created.id },
})
if (claimed.count !== 2) throw alreadyShared()
```

A second concurrent redemption blocks on the row lock, re-evaluates
`activeShareId: null` against the newly committed row, stops matching, comes
back with `count < 2`, and rolls the whole transaction back. This is the same
`updateMany`-with-count idiom `backend/CLAUDE.md` already mandates for scoped
writes, and the same one that makes the invite claim and the refresh-token
claim safe.

Verified under real concurrency, not just by reasoning: firing both mutual
redemptions simultaneously yields one 201 and one 409, with exactly one active
share and both users pointing at it.

Three properties to preserve:

- **`activeShareId` is a write guard only.** `activeShare()` still reads
  `Share`, which remains the single source of truth for what a user's share
  *is*. That asymmetry is deliberate: if the two ever desync, the worst
  outcome is wrongly *refusing* a new share — it fails closed, and can never
  wrongly pool somebody's data.
- **Ending a share deletes the row**, and that is what releases the claims:
  `User.activeShareId` is `ON DELETE SET NULL`, so Postgres clears both
  members by itself and the handler needs no second write. See below.
- **Redemption stays the only path that creates a Share.** That is a further
  reason the `{ partnerEmail }` endpoint had to go: a second creation path
  that skipped the claim would reopen the hole.

### Why ending a share deletes the row

`Share` used to soft-revoke, with a `revokedAt` column, by resemblance to
`RefreshToken`. That was wrong, and the giveaway is that **nothing ever read
it** — every single use was a `revokedAt IS NULL` filter. `RefreshToken` needs
its `revokedAt` because the column *is* the replay-detection mechanism
(`tokens.ts` claims a token by flipping it and checking the count). `Share` has
no analogue.

Keeping dead rows cost three things:

- The pair constraint had to be a **partial** index (`WHERE revokedAt IS NULL`),
  or a pair that had ever shared could never share again. Prisma cannot declare
  a partial or expression index, so it lived in raw migration SQL and
  `prisma migrate dev` would offer to drop it on every run — a standing trap.
- The revoke handler had to clear both `activeShareId`s **in the same
  transaction** as stamping `revokedAt`, or a stale pointer would lock both
  members out of sharing forever. Two writes to keep in step.
- A nullable column and five filters threaded through `sharing.ts` and three
  handlers.

Deleting instead removes all three. The constraint becomes a plain
`@@unique([userLoId, userHiId])` that lives in `schema.prisma` like every other
one; the foreign key releases the claims; the filters disappear. And nothing is
lost that anything read.

What *is* given up: the ability to answer "did these two ever share?". No
feature wanted it.

### The pair constraint, and what it does not do

```prisma
@@unique([userLoId, userHiId])
```

The members are **stored normalized** — `userLoId` always holds the lesser id —
so `(Ada,Bea)` and `(Bea,Ada)` are the same row and one plain unique catches
both orderings. Redemption sorts the pair on the way in.

It is a **backstop covering the mutual-redemption race only.** It does nothing
for the second race above, because `(Ada,Bea)` and `(Ada,Cal)` are different
keys. The claim column is the mechanism; this is belt and braces. Verified by
experiment: inserting a *different* active pair directly is accepted.

`POST /api/shares` catches `P2002` and rethrows the 409, so the constraint
firing never surfaces as `conflictingField()`'s *"a record with that
userLoId_userHiId already exists"*.

Note it is a `UNIQUE` constraint and not the primary key. `Share.id` has to
stay a single-column key: `PATCH`/`DELETE /api/shares/:id` take it from the
URL, and `User.activeShareId` is a foreign key to it. A composite primary key
would have broken both.

### What was rejected

- **`pg_advisory_xact_lock` on both user ids** — the original implementation,
  and correct. Replaced because it was the only raw SQL in the codebase to do
  something the schema can now express natively. If you ever reach for it
  again, note the trap: lock each **user id** separately, never the pair, or
  `(A,B)` and `(A,C)` take different locks and exclude nothing.
- **`isolationLevel: 'Serializable'`** plus a retry loop. Postgres would catch
  the write skew, but a `40001` abort needs a branch in `app.ts`'s error
  middleware that does not exist, so it would surface as a 500.

## Smaller decisions worth not re-litigating

- **The code is stored in plaintext**, unlike `RefreshToken`'s SHA-256 hash,
  because the sender has to reopen the Share screen and reread it; a hash can
  only ever be shown once. The cost is that a database leak exposes live
  codes — bounded by the one-hour expiry, and each code buys one household.
  **Never log one.**
- **Dead invites are hard-deleted, not soft-revoked** — the same call `Share`
  makes, and the opposite of `RefreshToken`, whose `revokedAt` is its
  replay-detection mechanism rather than a history log. There is no
  history worth keeping: the `Share` row a redemption produces already carries
  both user ids and a `createdAt`. Expired rows are collected lazily on the
  next create, which is the entire garbage collector.
- **`creatorId` is unique**, so "one live code per user" *is* a database
  constraint — note the contrast with the one-active-share rule above, which
  cannot be.
- **`POST /api/invites` is idempotent while a code is live.** Asking again
  returns the same code. There is deliberately no refresh: a code already
  passed to someone must not stop working because its sender reopened the
  screen. Removing it is the deliberate act.
- **Error messages are opaque on purpose.** Unknown, expired and
  already-redeemed all return the same 404, so the endpoint cannot be used to
  probe which codes exist. The two specific messages — "that is your own code"
  and "one of you is already sharing" — are about the *caller's* own state and
  leak nothing about anyone else's code. The caller-already-sharing check
  deliberately runs *before* the code lookup for that reason.
- **The invite is refetched when the Share sheet opens**, not once per session
  like every other resource in `useDashboard`. It is the only thing in the app
  that dies on a clock, and `Sheet` stays mounted while closed — so a
  fetch-once would have the user reopen the screen an hour later and read a
  code that no longer works.
- **The expiry is rendered as an absolute wall-clock time**, never a countdown.
  A countdown needs a timer inside a sheet that stays mounted, and would still
  be read stale.

## The merge: one household, one set of categories

**Superseded design.** `Share` used to carry `budgetOwnerUserId` — whichever
member's Category/Budget rows were canonical — plus a `showBothBudgets` flag
that widened the category/budget GETs to both members while every *write* still
resolved through the owner. Both columns are gone, and this section records why,
because the replacement costs a data migration and that has to look deliberate.

### What was wrong with an owner

The owner model made reads and writes disagree, and every consequence of that
landed on the user:

- The partner's categories rendered **read-only**, with "switch the owner on the
  Share screen" as the documented way to edit them.
- A three-way **You | Partner | Both** setting existed to choose between them,
  which required understanding that the app had two category sets at all.
- Both people normally have a "Groceries", so showing both sets meant showing
  the same word twice. Two surfaces then disambiguated it *differently*: the
  budget editor labelled each row with its owner (it needs an unambiguous
  rename/delete target) while the transaction picker merged same-named rows into
  one option (there nobody cares which of two identical rows it resolves to).
- Turning the flag back off did not un-file anything, so the client could hold a
  transaction whose category was no longer in its own list — spending with no row
  in the breakdown, which silently stopped adding up to the month total.
  Measured at 12.50 missing out of 17.50 on a two-user test.

None of that was a bug in the implementation. It was the owner concept being
visible, and the fixes were all mitigations for showing users something that
should never have been theirs to think about: **attribution belongs on the
transaction** (`ownerName` already carries it), not on the label it is filed
under.

### What replaced it

One set. Category and Budget are scoped by `visibleUserIds` for reads *and*
writes, exactly as Transaction is, so `visibleUserIds` is now the only sharing
resolver. `Category.userId` records who created a row and grants nothing.

Duplicates are removed **once, when the code is redeemed**, rather than papered
over on every read:

- The merge key is `(lower(name), preTax)`. `preTax` is in the key, never just
  the name: across a share one member's net "Retirement" and the other's pre-tax
  one are reachable, and merging them would file money on the wrong side of the
  take-home line — see `docs/income.md`.
- **The invite's sender wins every collision**: their spelling survives and
  their limits stay. The joiner's duplicate category is deleted after its
  spending is re-pointed, and `ON DELETE CASCADE` takes its budget rows with it.
- The joiner's categories with no counterpart are left alone. Both members see
  them from then on, limits intact.

Two ordering facts in `src/household.ts` that are easy to get wrong:

1. **Re-point before deleting.** `Transaction.categoryId` and
   `RecurringTransaction.categoryId` are `ON DELETE SET NULL`, so deleting a
   loser first blanks the very rows being moved — real spending becomes
   "Uncategorised" and a pre-tax row silently rejoins the month's net total.
2. **Budget rows are never re-pointed**, only cascaded away with their category.
   That is what "the sender's limits win" means mechanically, and it is also why
   the merge cannot violate `@@unique([categoryId, month])`: no budget row ever
   changes category.

### Ending a share migrates data too

This is the half that is easy to forget. While shared, a member's transactions
may be filed under a category the *other* member created. Once `visibleUserIds`
narrows back to one id, those rows point at a category outside the owner's
scope — present in the database, absent from every read, and their money
missing from the month. It is the same silent-shortfall failure the old
`showBothBudgets` flag produced, arriving by a different route.

So `splitHousehold` gives **each member their own copy of the whole set**,
limits included, and re-points their own spending onto it. Both people keep
every transaction either of them entered. Upserted on `(userId, name)`, so it is
idempotent.

The money-conservation assertion is the one that matters: sum every
transaction before a merge and after the split that follows it, and the totals
must match. `src/routes/householdMerge.test.ts` does exactly that.

### Before deploying the backfill

`docs/merge-preflight.sql` is a read-only report of what the
`20261213170000_merge_household_categories` migration would do to an existing
database: which categories merge, **which limits are discarded**, which
same-name/opposite-side pre-tax pairs are deliberately left alone, and the
totals to compare afterwards. Run it against the live database before the
deploy — it only works *before*, since it reads the column the migration drops.

Discarding the joiner's limits is the migration's one irreversible act, and the
worst sub-case is a month where the surviving category has no limit of its own:
the household loses that cap outright rather than having it replaced. The
report's section 2 lists exactly those rows so they can be re-entered by hand.

## Why the preview endpoint shares the redeem limiter

Redeeming now rewrites data, so the joiner is shown what will happen first:
`POST /api/shares/preview` returns the merge plan and consumes nothing.

**It is mounted on the same `rateLimit()` *instance* as `POST /api/shares`,
and that is a security requirement, not tidiness.** A second
`rateLimit({ perUser: 5, global: 30, ... })` call would create its own closure
with its own counters, handing an attacker a second independent budget against
the same 10⁸-wide code space and doubling the exposure the arithmetic above
assumes. Preview also answers the same opaque 404 for unknown, expired and
already-redeemed codes, for the same reason redeeming does.

A spec pins it: spend all five per-user attempts on preview, and redeeming must
already answer 429.
