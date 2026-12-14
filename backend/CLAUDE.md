# Backend + database guide

Express 5 + TypeScript (ESM) + Prisma 7 against PostgreSQL 16. The database is
owned by this directory: `prisma/schema.prisma` is the single source of truth,
and `docker-compose.yml` at the repo root runs the Postgres container.

## Commands

```bash
npm run dev              # tsx watch; needs Postgres up (docker compose up -d db)
npm run build            # prisma generate && tsc  → dist/
npm start                # node dist/index.js
npm run migrate:dev      # create + apply a migration after editing the schema
npm run migrate:deploy   # apply pending migrations (what the container runs)
npm run seed             # prisma db seed → prisma/seed.ts
npm test                 # vitest run; needs Postgres up. See § Testing
npm run test:watch       # the same suite, in watch mode
npm run typecheck        # BOTH tsconfigs — prefer this over a bare tsc --noEmit
```

`npm run typecheck` rather than `npx tsc --noEmit`: the base config excludes
tests so they stay out of `dist/`, so a bare `tsc --noEmit` silently skips
every test file. See § Testing.

Run them **inside the container** for anything that touches the containerised DB
in its normal state: `docker compose exec backend npm run seed`.

## Prisma 7 — read this before touching anything Prisma

Prisma 7 is materially different from 5/6. Most StackOverflow/blog answers you
recall are for the old layout and will be wrong here.

- **Versions are pinned deliberately: `prisma` and `@prisma/client` at 7.10.0.**
  `npm i prisma@latest` currently resolves to `8.0.0-rc.x` (an RC) while
  `@prisma/client@latest` is 7.10.0 — installing "latest" silently splits the
  majors and breaks generation. Upgrade both together or not at all.
- **No bundled query engine.** The client talks to Postgres through the
  `@prisma/adapter-pg` driver adapter, wired in `src/prisma.ts`. A `PrismaClient`
  constructed without `{ adapter }` will not work.
- **`?schema=` in `DATABASE_URL` does not reach the adapter on its own**, and
  it fails silently. The adapter opens a plain `pg` connection and `pg` ignores
  query parameters it does not recognise, so a URL ending `?schema=test`
  connects to `public` and every query runs there. The schema has to be passed
  as `new PrismaPg({ connectionString }, { schema })` — `src/prisma.ts` parses
  it out of the URL so there is still one source of truth. `prisma migrate`
  *does* honour the URL, which is exactly what hid this: the test schema was
  created and migrated correctly while the suite read and wrote dev data in
  `public`. Found by asserting `current_schema()` from a spec; if anything
  about the connection changes, assert it again rather than trusting the URL.
- **The generated client is TypeScript, not JS**, emitted to
  `src/generated/prisma/` (gitignored; recreated by `npm run build` and by the
  Docker build). Import from `./generated/prisma/client.ts`.
- Its internal imports carry explicit `.ts` extensions, which is why
  `tsconfig.json` sets `allowImportingTsExtensions` + `rewriteRelativeImportExtensions`.
  **Our own relative imports use `.ts` extensions too** (`import { env } from './env.ts'`)
  — tsc rewrites them to `.js` on emit. Match that; a bare specifier will fail.
- Config lives in **`prisma7.config.ts`**, not in a `prisma` key in `package.json`.
  The seed command is registered there (`migrations.seed`).
- Prisma does **not** auto-load `.env`. `prisma7.config.ts` and `src/env.ts` both
  call `dotenv` with `path: ['.env', '../.env']` so host runs pick up the
  repo-root `.env` while the container's compose-injected vars win untouched.
- `prisma` and `tsx` are **runtime `dependencies`, not devDependencies** — on
  purpose. The container runs `prisma migrate deploy` on startup and
  `prisma db seed` on demand, so they must survive `npm ci --omit=dev`.

## Data model

Ten models. See `prisma/schema.prisma` for the authoritative definition.

- **User** — Google OAuth is the only auth method, so there is **no password
  column**; `googleId` holds the Google `sub` claim. `email` and `googleId` are
  both unique.
- **Receipt** — belongs to a User. `date` is a calendar `DATE`, `totalAmount` is
  `DECIMAL(10,2)`.
- **Transaction** — belongs to a User, and *optionally* to a Receipt. `date` is
  a calendar `DATE`: **when the money was spent**, which is not `createdAt` (when
  the row was entered). A budget period is a calendar month, so those diverging
  puts spending in the wrong month. `DATE` and not a timestamp because a calendar
  date has no timezone — "which month is this in" then has exactly one answer.
  Required on POST unless a `receiptId` supplies it; the server never falls back
  to its own "today", which would be a timezone guess about the user.
  The `add_transaction_date` migration is hand-written for this reason: Prisma's
  generated `ADD COLUMN ... NOT NULL` cannot run against a populated table, so it
  adds nullable, backfills from `receipt.date` where there is one and
  `createdAt::date` otherwise, then sets `NOT NULL`.

  **`preTax` duplicates `Category.preTax`, and the duplication is
  load-bearing.** `categoryId` is nullable so deleting a category cannot
  delete the spending — and a pre-tax row that lost its flag with its label
  would silently rejoin the month's net total as "Uncategorised" spending.
  **It is never read from a request body**: `POST` derives it from the
  resolved category, `PATCH` re-derives it whenever `categoryId` changes, and
  `PATCH` deliberately leaves it alone when the category is cleared to `null`.
  That makes "a transaction and its category agree" an invariant rather than a
  check, and makes re-filing a row the one thing that ever moves the flag.
- **Category** — a spending label, `@@unique([userId, name])`. `userId` records
  who created the row; under a share it confers **no permission** — both
  members read and write every category in `visibleUserIds`, and a household
  holds one category per name. That household-wide rule is narrower than any
  index can express across two user ids, so `POST`/`PATCH /api/categories`
  enforce it case-insensitively over `visibleUserIds`, and redeeming an invite
  merges any pair that already collides (`src/household.ts`).

  **`Transaction.categoryId` is nullable in the database but required by the
  API.** Those are not in conflict: "every transaction is categorised" is a
  creation-time rule, while NULL is reserved for a row whose category was later
  deleted. Do not "fix" the column to `NOT NULL` — it would make deleting a
  category impossible without deleting the spending.

  **`Category.preTax` says which side of the take-home line the category
  sits on**, and a category is one side or the other — never both. `Income`
  rows are *net*, so a 401k contribution or an HSA is money committed out of
  gross that the income figure never contained. That is a product rule, not
  storage convenience: one category holding both would have to be scored two
  ways at once. "Retirement" and "Pre-tax Retirement" are therefore two rows,
  which `@@unique([userId, name])` already keeps distinct — and `POST`'s
  find-or-create lookup stays keyed on the **name alone**, so asking for a
  pre-tax category whose name a net one already holds is a 409 rather than a
  second row the picker would show twice. **It is not patchable**: flipping it
  would retroactively reclassify every transaction already filed here. Full
  reasoning in `docs/income.md`.

  **Category deliberately has no `budget` column.** A single limit per category
  is retroactive: raising the groceries cap in June would silently re-score
  January as under budget. Limits are per-month rows in `Budget` — below, and in
  `docs/budgets.md`.

  `add_category_table` is hand-ordered for the same class of reason as
  `add_transaction_date`: Prisma's diff dropped `Transaction.category` in the
  same statement that added `categoryId`, which would have discarded every
  existing value. The written migration adds, backfills (promoting distinct
  strings to rows, then giving every existing user the starter set), and only
  then drops. The literal `'Uncategorised'` is *excluded* from the promotion —
  it is the absence of a category, and a row for it would have collected a
  budget line of its own once budgets landed.

- **Budget** — one spending limit for one `(categoryId, month)`. Rows are
  sparse and **inherit forward**: the limit in force for month M is the row with
  the greatest `month <= M`. That is the entire reason this is a table rather
  than a column on Category — a past month keeps the number it was actually
  judged against instead of being re-scored when the user changes their mind.
  Editing an inherited limit **inserts a row for the viewed month**; it never
  rewrites the older one.

  Two things here must not be "simplified":

  - **`categoryId` is `NOT NULL`.** A nullable one meaning "the overall budget"
    looks like a free extension and is not: Postgres treats NULLs as distinct in
    a unique index, so the unique would accept two overall budgets for the same
    month and enforce nothing. An overall cap needs a separate model or a
    partial index.
  - **`month` is `VARCHAR(7)`** (`"2026-09"`), not a `DATE`. It sorts
    lexicographically and compares with `<=` exactly as the inheritance lookup
    needs, and carries no timezone to convert wrongly.

  **The unique is `(categoryId, month)`, not `(userId, categoryId, month)`.**
  It was the triple until either member of a share could set a limit — at which
  point the triple admitted one row per member for the same category-month and
  the inheritance lookup picked between them by whichever the `ORDER BY` landed
  on. `categoryId` already determines the owner, so this says "one limit per
  category per month" and means it. **`userId` must stay equal to the
  category's owner**: `GET` filters on `userId IN visibleUserIds`, so a row
  written under the *caller* reads fine while the share lasts and then goes
  invisible to the category's owner the moment it ends. `PUT` therefore takes
  the id from the resolved category, never from the token, and two specs pin
  it.

  Inheritance is resolved **in JS, not in one clever query**: greatest-per-group
  is a Postgres `DISTINCT ON`, which Prisma's `distinct` is not, and the row
  count is one per category per time the user changed their mind. Revisit only
  if that stops being tiny. The full design record, including what was
  considered and rejected, is `docs/budgets.md`.

  **A pre-tax category cannot have a limit**: `PUT` answers 400. A limit caps
  spending out of take-home, and that money never was — such a category's
  spend is excluded from the budget arithmetic entirely, so the row would be a
  limit nothing could score against. It still appears in the frontend's budget
  editor (name field and delete button, no limit input), because that editor
  is the app's only place to rename or delete a category.

  **`GET /api/budgets/exists`** answers "has this user ever set a budget, at
  all" — independent of which month is asked about, unlike `GET /?month=`,
  which only proves a budget exists at-or-before that month. It backs the
  frontend's first-run nudge and is the only budgets route with no `month`.

  **"Only this month"** (the frontend's forward-vs-once edit choice) is not a
  route or a schema change — it's the client issuing a second `PUT` at next
  month with the pre-edit value, so that month keeps scoring what it scored
  before. See `docs/budgets.md` for why that's enough and what it can't do
  (revert a category's very first-ever budget, since there's no earlier value
  to write back).

- **Share** — pairwise household sharing; its existence *is* the active state.
  There is no pending/accepted status because the pending half lives in
  `Invite`: a Share row is only ever created by redeeming a code, so a row
  means both people agreed. **`visibleUserIds(userId)` is the only resolution
  point** every share-aware route calls through — see `src/routes/shares.ts`
  and the model's own doc-comment in `schema.prisma` for the full shape.

  **A share has ONE set of categories, and both members write it.** Category
  and Budget are scoped by `visibleUserIds` for reads *and* writes, exactly as
  Transaction is. `Category.userId` records who created a row and confers no
  permission: either member may rename, delete and budget any of them.

  This replaced a `budgetOwnerUserId` naming whose rows were canonical plus a
  `showBothBudgets` that widened reads to both while writes still went to the
  owner alone. That asymmetry was the whole source of the feature's
  complexity — the partner's categories rendered read-only, a three-way
  "whose budgets are shown" setting, owner labels on every category — and
  both columns are gone. **Creating and ending a share therefore migrate
  data**, which no earlier version did: see `src/household.ts` and
  `docs/sharing.md` § The merge.

  **The two members are stored normalized** — `userLoId` always holds the
  lesser user id — so `@@unique([userLoId, userHiId])` means "these two share
  at most once" instead of catching only one of the two orderings. Neither
  column means anything alone: there is **no initiator column**, because
  nothing needed one. Which member sent the code survives only in the merge,
  where their categories win every name collision.

  **A user may be in at most one share, and the pair constraint does not
  enforce that** — `(A,B)` and `(A,C)` are different keys. It is enforced on
  **`User.activeShareId`**. The equivalent check over `Share` cannot work:
  a user may sit in either column so no single-column unique expresses it, and
  checking with a read matches rows that do not exist yet, which takes no lock
  under READ COMMITTED — two concurrent redemptions both passed it.
  `POST /api/shares` instead claims both `User` rows with a conditional
  `updateMany` (rows that exist *can* be locked) and treats `count !== 2` as a
  409. Same idiom as every other scoped write here.

  Three things to preserve:
  - **`activeShareId` is a write guard only.** `activeShare()` still reads
    `Share`, which stays the single source of truth for what a user's share
    *is*. Keep it that way: if the two ever disagree, the worst case is
    wrongly refusing a new share, never wrongly pooling someone's data.
  - **Ending a share deletes the row**, deliberately unlike `RefreshToken`,
    whose `revokedAt` is load-bearing for replay detection. Nothing here ever
    read an ended share — every use was a `revokedAt IS NULL` filter — and
    keeping dead rows would force the pair constraint to be a *partial* index,
    which Prisma cannot declare. It also means the handler needs no second
    write: `User.activeShareId` is `ON DELETE SET NULL`, so Postgres releases
    both members' claims by itself.
  - `POST /api/shares` catches `P2002` and rethrows the 409, so the pair
    constraint firing never surfaces as `conflictingField()`'s "a record with
    that userLoId_userHiId already exists".

- **Invite** — a short-lived 8-digit code one user hands another out-of-band;
  redeeming it creates the Share, and **redeeming is the consent**. Several
  things about it run against the conventions elsewhere in this schema, each
  on purpose:
  - **The code is plaintext**, not a hash like `RefreshToken.tokenHash`, so the
    sender can reopen the Share screen and reread it. Never log one.
  - **Dead rows are hard-deleted**, not soft-revoked — same call `Share` makes,
    and for an extra reason of its own: a kept row would hold a code out of a
    10⁸-wide space. Expired rows are collected lazily on the next create; that
    is the whole garbage collector.
  - **`creatorId` is unique**, so "one live code per user" is a real database
    constraint, unlike the one-active-share rule above.
  - `POST /api/invites` is **idempotent while a code is live** — asking again
    returns the same code. There is no refresh, only cancel.
  - Unknown, expired and already-redeemed codes all answer with the **same**
    404, so the endpoint cannot be used to probe which codes exist.

  `POST /api/shares` is the redeem route and the **only** path that creates a
  Share — which is what lets the claim described above enforce the invariant
  at all. It is rate-limited (`src/middleware/rateLimit.ts`, the app's only
  limiter). **Read `docs/sharing.md` before touching the code length, the
  expiry, the caps or the claim**; all four are load-bearing and the reasoning
  does not fit here.

- **Income** — a user's income, `ONE_TIME` or `RECURRING`. Deliberately does
  **not** merge under a Share the way Category/Budget do: both partners'
  income stays separate and attributed (`ownerName`, same convention as
  `Transaction`), only *visibility* is pooled via `visibleUserIds` — a third
  sharing behavior, and now the *only* one that differs: Category/Budget and
  Transaction both read and write through `visibleUserIds`, while Income reads
  through it and writes through `authedUserId` — visible, never partner-editable. **Income's write routes check `userId ===
  authedUserId(req)` directly, never `visibleUserIds`** — a share partner
  can see the row but never edit or delete it.

  A `RECURRING` row's amount edit is **forward-only**, same reasoning as
  Budget's inheritance, different mechanism: instead of "latest row at or
  before," editing sets `endMonth` on the current row to the month before
  the change and creates a new row from the effective month. `month` and
  `endMonth` are `VARCHAR(7)`, same reason as `Budget.month`. Unlike
  `Budget`, there is no `@@unique` — more than one income source can be
  in effect for the same user in the same month, so `GET` sums across every
  matching row rather than resolving to one winner. Full design record:
  `docs/income.md`.

- **RecurringTransaction** — the template behind a recurring transaction;
  deliberately *not* Income's shape all the way through. Income's recurring
  amount is summed live, with no per-month row ever created — a transaction
  can't work that way, since it has to stay individually editable,
  deletable, and receipt-attachable, which budgets' spent calculation,
  receipts, sharing, and the Money Flow view all depend on reading from real
  `Transaction` rows. So each month's occurrence here is a real
  `Transaction` row, tagged `recurringTransactionId` (`onDelete: SetNull` —
  deleting the series detaches its history, never the spending that already
  happened), generated **lazily from `GET /api/transactions`** — the only
  place generation happens, since this repo has no cron. `day` (1-31)
  clamps to a shorter month's last day. `startMonth`/`endMonth` mirror
  Income's closed-range, forward-only-edit shape, but **`endMonth` may be
  set at creation** — a lease or a financed purchase usually has a known
  end date up front, where an income source usually doesn't.
  `preTax` is the series' copy of the category's flag, stamped onto every
  occurrence `ensureGenerated` materializes — **the easiest line in that
  feature to forget**, since missing it leaves only the first month pre-tax
  while every generated month after it counts as take-home spending.
  `generatedThroughMonth` bounds generation to never get ahead of the real
  calendar month and lets the sweep skip already-generated months instead
  of rescanning a series' whole history on every request. Full design
  record, including the forward-edit reassignment subtlety: `docs/recurring-transactions.md`.

Referential behaviour is intentional and load-bearing:

| Delete | Effect |
|---|---|
| a User | **cascades** — their receipts, transactions, and income are removed |
| a Receipt | its transactions **survive** with `receiptId` set to `NULL` |
| a Category | its transactions **survive** with `categoryId` set to `NULL`, but its budgets **cascade** |
| a Share | no effect on Income, Category, Budget, or Transaction rows — sharing never migrated ownership, so ending it has nothing to undo |
| a RecurringTransaction | its generated Transaction rows **survive** with `recurringTransactionId` set to `NULL` |

The rationale: a transaction is a record of money spent and stays true even if
the receipt image, or the label someone filed it under, is deleted. Do not
"simplify" either to a cascade. The asymmetry on the last row is deliberate —
money spent stays true without its label, but a limit for a category that no
longer exists is meaningless.

Indexed on `Receipt.userId`, `Transaction.userId`, `Transaction.receiptId`,
`Transaction.categoryId`, `Category.userId`, and `Transaction.(userId, date)` —
the composite is what month and range queries hit. `Budget` has
`@@index([userId, month])` for the same reason, plus the unique triple.
`Income` has `@@index([userId, month])` too, with no unique constraint — see
above for why. `RecurringTransaction` has `@@index([userId, startMonth])`, and
`Transaction.(recurringTransactionId, date)` is a **unique** index, not a plain
one — it is the upsert key `ensureGenerated` uses to never double-post a
month; nullable is deliberate, the opposite of `Budget.categoryId`'s
reasoning, since Postgres treats every NULL as distinct and most
transactions aren't part of a series.

**RefreshToken** backs the session layer — see Auth below.
Deleting a User cascades to it as well, so removing an account also removes
every live session.

## Auth

`POST /api/auth/google` verifies a Google ID token, finds-or-creates the User on
`googleId`, and starts a session. `/refresh`, `/logout`, `/logout-all` manage it.

`GOOGLE_CLIENT_ID` is **format-validated at boot** (`src/env.ts`): the container
refuses to start unless it ends in `.apps.googleusercontent.com` and is not the
`.env.example` placeholder. Without that check a misconfigured client ID is
indistinguishable from a bad token — both come back as the same opaque 401 from
`verifyGoogleIdToken` — so the failure is moved to startup where the log says why.

**The access token is the only source of identity.** `requireAuth`
(`src/middleware/auth.ts`) verifies the `Authorization: Bearer` JWT and hangs
`{ userId }` off the request; `authedUserId(req)` reads it and throws if the
middleware was not mounted, so a route that forgets it fails loudly instead of
quietly serving unscoped rows. Every route under `/api/users`, `/api/receipts`,
and `/api/transactions` mounts it router-wide. **A new user-data route must do
the same and filter by `authedUserId(req)`** — `?userId=` and body `userId` were
removed deliberately; do not bring them back as a convenience.

`GET /api/transactions` takes optional `?from=` and `?to=`, **inclusive at both
ends**, and applies neither when both are absent so a bare GET still means
"everything". There is deliberately no `?month=` endpoint: the month view is a
preset over this one filter and a multi-month range is the same call with wider
bounds, whereas two endpoints computing the same window would drift.
`optionalDate` is reused against `req.query` — it only indexes a field off an
object, so query params validate through the same path as bodies, and a repeated
`?from=a&from=b` arrives as an array and fails its `typeof` check.

Before the query, it also calls **`ensureGenerated` (`src/recurring.ts`) for
every id in the caller's `visibleUserIds`**, not just themself — materializing
any due-but-not-yet-generated `RecurringTransaction` occurrence, so a share
partner's rent shows up the moment *either* member opens the app. This is the
only place generation happens; see `docs/recurring-transactions.md`.

`GET /api/transactions/merchants` returns `[{ merchantName, categoryId }]` —
one row per distinct merchant in the pooled history, carrying the category it
was **last** filed under, for the add form's autocomplete. Three things about it
are deliberate and easy to break:

- **The whole list, with no `?q=` filter.** It is one row per distinct name and
  the client fetches it once per session, so filtering on the client is instant
  where a round trip per keystroke is not.
- **Grouped in JS, not in SQL** — the same reasoning `GET /api/budgets` records:
  greatest-per-group is a Postgres `DISTINCT ON`, which Prisma's `distinct` is
  not. It needs no index on `merchantName` either, because nothing filters on
  that column; the predicate is `userId`. Revisit when the row count stops being
  one household's spending history.
- **A NULL `categoryId` does not overwrite an earlier non-NULL one.** NULL means
  the category was deleted — `POST` requires one — so plain last-write-wins
  would let deleting a single category permanently blank out a merchant with
  years of good history behind it.

It is declared **above `POST '/'` and below `GET '/'`**. There is no
`GET '/:id'` today; if one is added it must go *below* this route, or
`parseIdParam` would 400 on `"merchants"` rather than let it fall through.

**`PATCH` and `DELETE /api/categories/:id`** follow the same `updateMany` /
`deleteMany`-with-`userId` rule as the transactions routes, and `PATCH` rejects
a name that already belongs to another of the caller's categories, **compared
case-insensitively** — the same rule `POST` matches on when it does its
find-or-create. `@@unique([userId, name])` only catches exact duplicates, so
renaming to "groceries" while "Groceries" exists would otherwise produce two
categories the picker shows as the same thing; a concurrent pair of renames can
still reach the index, which answers `P2002` and maps to the same 409.

Deleting a category deletes the label, never the spending: the schema does the
rest (transactions `SetNull`, budgets `Cascade`), so the route needs no cleanup
of its own — see the referential table above for why that asymmetry is right.

Ownership the FK cannot enforce needs an explicit check. `POST /api/transactions`
verifies that both the supplied `receiptId` **and** `categoryId` belong to the
caller, because a foreign key only proves the row exists, not whose it is.
Every future route taking a caller-supplied id of a user-owned row needs the
same two lines — the happy path works fine without them, which is exactly why
they get forgotten.

**Scope a write by putting `userId` in the WHERE clause, not in a check before
it.** `PATCH` and `DELETE /api/transactions/:id` use `updateMany` / `deleteMany`
with `where: { id, userId }` and treat `count === 0` as a 404. The obvious
`prisma.transaction.delete({ where: { id } })` would delete **any** user's row
by id — the id alone is the primary key, and nothing else constrains it. A
find-then-write pair would be correct but leaves a window between the two
statements; this leaves none.

**A PATCH body distinguishes an absent field from an explicit null.** The
`optional*` helpers cannot: `optionalInt(body, 'receiptId')` returns `null` both
when the field is missing and when it is `null`. On POST those mean the same
thing, so the helpers are fine there. On PATCH they mean "leave it alone" and
"detach the receipt", so every field is guarded by `'field' in body` and then
parsed with the **required*** validator — an edited amount gets exactly the
validation a created one does. An empty patch is a 400 rather than a no-op.

There is **no `POST /api/users`**. Users are created exclusively by the Google
flow, where `googleId` comes from a verified token. A create route taking a
caller-supplied `googleId` would let anyone squat an identity before its real
owner first signs in.

### Refresh tokens

`src/auth/tokens.ts` owns the whole lifecycle. What is load-bearing:

- The cookie value is a JWT signed with `JWT_REFRESH_SECRET` whose only payload
  is 32 random bytes. The signature lets a forged cookie be rejected before it
  reaches the database; the random id is what makes the stored hash unguessable.
  `JWT_ACCESS_SECRET` is separate on purpose — leaking the access secret must not
  also mint refresh tokens.
- **The database stores `sha256(token)`, never the token.** The raw value leaves
  the process only in a `Set-Cookie` header. Do not log it or return it in a body.
- Cookie flags: `httpOnly; Secure; SameSite=Strict; Path=/api/auth`. `Secure` is
  fine in dev — browsers treat `http://localhost` as a trustworthy origin. The
  `Path` keeps the cookie off ordinary API calls, and **set and clear must use
  the same path** or the clear silently does nothing.
- **Rotation.** `consumeRefreshToken` revokes and validates in one atomic
  `updateMany` on `(tokenHash, revokedAt: null, expiresAt > now)`. A read-then-write
  would let a replayed cookie and the real one both win a race; this way the
  loser gets a 401. Callers must issue a replacement immediately.
- Every rejection — missing, forged, expired, revoked, already rotated — returns
  the same `401 Invalid or expired refresh token`, so the endpoint cannot be used
  to probe token state. Keep it that way.

Because rotation invalidates on use, **two concurrent refreshes lose one
session**. The frontend guards its mount effect against React StrictMode's double
invocation for exactly this reason. Multiple real tabs refreshing simultaneously
would hit the same edge; a production system would add reuse detection (revoke
the whole family on replay) rather than loosening the rotation.

Access-token payload is `{ userId }` and must stay that way — a JWT is signed,
not encrypted, so anyone holding one can read it.

## Changing the schema

```bash
docker compose up -d db                              # Postgres must be running
npm run migrate:dev -- --name your_change            # creates + applies migration
docker compose up --build -d backend                 # rebuild so the image has it
```

Two things that will bite you:

- `prisma migrate dev` is **interactive** and aborts with "environment is
  non-interactive" whenever it wants to confirm data loss (e.g. dropping a
  non-empty table). Clear the offending rows first, or use
  `migrate dev --create-only` and then `migrate deploy`.
- Migrations are append-only history. Never edit an applied migration — add a
  new one. `prisma/migrations/20260831013831_init` still creates the old `Note`
  table and `..._replace_note_with_core_models` drops it; that is correct and
  replays fine from an empty database.

Check for drift with `npx prisma migrate status` — expect
"Database schema is up to date!".

## HTTP layer

- `src/app.ts` builds the app: CORS → json → cookies → routes → 404 → error
  middleware. CORS runs with `credentials: true`, which the browser only honours
  against an explicit origin allowlist — `CORS_ORIGIN` must name the frontend
  exactly, never `*`, or the refresh cookie is silently dropped.
- `src/routes/{auth,users,receipts,transactions,recurringTransactions,categories,budgets,shares,invites,incomes}.ts`
  — one router per concern. Note the one split that is not obvious: minting and
  cancelling an invite live in `invites.ts`, but **redeeming** one is
  `POST /api/shares`, because the thing being created is a Share and the
  serializer and the one-active-share predicate live there. Another:
  `usableCategory`, the category-ownership check, is defined in
  `transactions.ts` and exported for `recurringTransactions.ts` to reuse rather
  than duplicating it.
- `src/recurring.ts` — the generation sweep (`ensureGenerated`) and its pure
  month-arithmetic helpers, called from `transactions.ts`'s `GET`. No route
  logic of its own; see `docs/recurring-transactions.md`.
- `src/auth/` — `google.ts` (ID-token verification) and `tokens.ts` (access +
  refresh token lifecycle). `src/sharing.ts` and `src/invites.ts` hold the
  domain logic for their routers, the same split `auth/tokens.ts` has from
  `routes/auth.ts`.
- `src/middleware/auth.ts` — `requireAuth`. `src/middleware/rateLimit.ts` — the
  app's only rate limiter, mounted on invite minting and, load-bearingly, on
  redemption; see `docs/sharing.md`.
- `src/http.ts` — shared parsing/validation helpers and the response serializers.
  **Use these rather than hand-rolling validation in a route**, so error shapes
  stay consistent. Throw `HttpError(status, message)` for client errors; the
  error middleware turns it into `{ "error": message }`.
- Every handler is `async` and wraps its body in `try/catch (err) { next(err) }`.
  Express 5 does forward rejected promises, but the explicit form is what the
  existing routes do — match it.

### Serialization contract

Never return a raw Prisma row for a model with money or dates on it.

- `Decimal` → a fixed-2dp **string** (`"48.75"`). Floats lose cents.
- `Receipt.date` and `Transaction.date` (both `DATE`) → `"YYYY-MM-DD"`, not a
  timestamp.
- An included relation is **flattened**, not nested: `serializeTransaction`
  turns `category: { name }` into `category: string | null` alongside the raw
  `categoryId`. Every other field on this contract is flat, and a client that
  wants to group by category has the id without parsing an object. `null` means
  the category was deleted — never "the user didn't pick one".

`serializeReceipt` / `serializeTransaction` / `serializeIncome` /
`serializeRecurringTransaction` in `src/http.ts` do this. A new model with a
`Decimal` or `DATE` column needs its own serializer.

`Budget` is the exception that proves the rule: it has no serializer because a
`GET /api/budgets` row is never a Prisma row. It is an *effective* limit —
`{ categoryId, amount, month, inherited }` — where `month` is the month the
limit was **set for**, which is not the month asked about when `inherited` is
true. Returning a bare amount would lose the difference between "set for
September" and "carried over from March", and the UI needs it: editing an
inherited limit writes a new row rather than editing history.

### Database errors → HTTP statuses

The error middleware maps Prisma's known-request errors so integrity failures
are not blanket 500s: `P2002` → **409**, `P2003` → **400**, `P2025` → **404**.

Note `conflictingField()` in `src/app.ts`: with the pg driver adapter, `P2002`
reports the constraint index at
`meta.driverAdapterError.cause.constraint.index` (e.g. `"User_email_key"`),
**not** in Prisma's older `meta.target` array. Both shapes are handled. If you
add error mapping, verify the real payload rather than assuming the old shape.

## Logging

`src/logging/` + `src/middleware/requestContext.ts`. Pino, writing structured
JSON lines to both stdout (`docker compose logs backend`) and a rotating file
— the file is the primary consumer, meant for an agent to `cat`/`grep`, not
for a human tailing a terminal.

- **Rotation** (`src/logging/logger.ts`, via `rotating-file-stream`): daily
  (UTC boundary) or past `LOG_MAX_SIZE` (default `20M`), whichever comes
  first. Files are named `piggy-backend_YYYYMMDDHHmm.log` — UTC, same reason
  `recurring.ts`'s month arithmetic avoids server-local time.
- **Retention** is a custom age-based sweep, not `rotating-file-stream`'s own
  `maxFiles` — that caps a file *count*, and a size-triggered rotation on a
  busy day would silently shave time off the window instead of a clean
  `LOG_RETENTION_DAYS` (default 7). The sweep parses the timestamp back out
  of the filename and deletes anything older, run on every `'rotated'` event
  and once at boot (to catch days the process was simply down) — no cron,
  same "sweep lazily" shape as `ensureGenerated` in `recurring.ts`.
- **Trace + user correlation** (`src/logging/context.ts`): an
  `AsyncLocalStorage<{ traceId, userId?, email? }>`, opened by
  `withRequestContext` before anything else runs (so even a rejected CORS
  preflight or a 401 logs with a trace id), and fed into the shared logger's
  `mixin()` — every `logger.*()` call anywhere, and pino-http's own
  access-log line, pick up the current request's fields automatically, with
  no `req`/`log` threading through call sites. `traceId` is reused from an
  inbound `x-request-id` header when present (else `crypto.randomUUID()`)
  and echoed back on the response, so a bug report can be matched to a log
  line afterward.
- **Identity**: the access token only ever carries `{ userId }` (see Auth
  above) and `User` has no `username` column — just `email`. `requireAuth`
  mutates the request's existing log context with `userId` (free) and
  `email` (`src/logging/userContext.ts`, one `prisma.user.findUnique` per
  user id, cached forever in-process — there's no route that edits a user's
  email today, so there's nothing to invalidate). That lookup sits **outside**
  `requireAuth`'s token-verification `try/catch`, so a DB hiccup there
  surfaces as a 500 rather than a misleading "invalid token" 401.
- **Where files live**: bind-mounted at `./backend/logs` → `/app/logs`
  (`docker-compose.yml`), deliberately a bind mount rather than a named
  volume — the point is a host path an agent can read directly, not storage
  durability. `LOG_DIR` defaults to the relative `logs` folder otherwise, so
  `npm run dev` on the host lands in the same `backend/logs/` with no
  extra config. The `Dockerfile` pre-creates `/app/logs` owned by `node`
  (uid/gid **1000:1000** on `node:22-alpine`) before `USER node` — load-bearing
  for a *named* volume (Docker seeds one from whatever already exists at that
  path in the image) and harmless otherwise. **A bind mount on a real Linux
  host enforces host-side UID ownership**, unlike Colima's dev-side
  translation — see root `CLAUDE.md`'s Production section for what that means
  for prod.

## Testing

`npm test` runs **Vitest** (`vitest run`); `npm run test:watch` for the watch
loop. Chosen over Jest specifically because this repo's relative imports carry
explicit `.ts` extensions under native ESM (`"module": "NodeNext"`, the same
Prisma-7-driven convention noted above) — Vitest resolves that without extra
config, where Jest needs `ts-jest`/babel to match.

Two layers, not one:

- **Pure unit tests** for DB-free logic — `src/http.test.ts`,
  `src/recurring.test.ts`, `src/sharing.test.ts` — colocated next to the file
  they cover, same as everywhere else in this repo (no separate `tests/` tree).
- **Integration tests** that call the real `createApp()` Express app through
  **Supertest**, against a **real** Postgres. Mocking Prisma was deliberately
  rejected: it would fight the `@prisma/adapter-pg` driver-adapter wiring in
  `src/prisma.ts` for no real benefit, and this repo's own culture already
  prefers exercising real behaviour (`backend-integration` in `ci.yml`, and
  the root `CLAUDE.md`'s "Definition of done").

What the integration specs exist to pin down — each one guards a rule this
file or a `docs/*.md` flags as easy to break, so read the spec before
changing the rule:

| Spec | Rule it guards |
|---|---|
| `src/middleware/auth.test.ts` | Identity comes from the access token only. Every token failure — garbage, wrong secret, expired, malformed payload — returns the *same* 401 message, so the endpoint cannot be used to probe token state. Also that a supplied `?userId=`/body `userId` is ignored. |
| `src/routes/crossUser.test.ts` | The `updateMany`/`deleteMany`-with-`userId`-in-WHERE scoping, on transactions, categories and budgets. Asserts the 404 **and** that the victim's row is unchanged — a regression here is silent cross-user tampering, not a visible error. |
| `src/routes/budgets.test.ts` | Forward inheritance: `month` names the month a limit was *set* for, editing an inherited limit inserts rather than rewrites, a not-yet-started category is **absent not zero**, and `/exists` is month-independent. See `docs/budgets.md`. |
| `src/recurring.integration.test.ts` | `ensureGenerated` is idempotent, never materializes a future month, stops at `endMonth`, and never regenerates an occurrence deleted by hand. Months are derived from `new Date()`, never hardcoded, so the suite cannot rot. |
| `src/routes/transactionsPatch.test.ts` | PATCH's absent-vs-null split: omitted means "leave alone", explicit `null` means "detach", an empty patch is a 400, and a patched field gets the same validation a created one does. |
| `src/household.test.ts` | The merge plan, as pure functions: same name + same `preTax` merges, the same name *across* the pre-tax line does **not**, case variants merge with the sender's spelling kept, and replanning a merged household is a no-op. No DB, no HTTP, no rate limiter — deliberately where most of the merge's rules live. |
| `src/routes/sharedCategories.test.ts` | What two sharing people may do: both read **and write** every household category and limit, duplicate names are refused household-wide and case-insensitively, one `Budget` row survives per category-month however many members write it, and `Budget.userId` follows the category rather than the caller. Also guards what sharing still does *not* merge — income stays visible-but-not-editable. |
| `src/routes/householdMerge.test.ts` | The two data migrations. Merging re-points transactions and recurring templates, discards the joiner's limits, keeps `preTax` agreeing with the new category, and **loses no money** (summed totals before and after). Splitting leaves both members the full set with their own rows re-pointed, and a share → unshare → re-share round trip still merges cleanly. |
| `src/routes/shares.test.ts` | The HTTP flow. `POST /preview` does not consume the invite, answers the same opaque 404 as redeeming, and **shares one rate-limit budget with it** — the security property. Also that `PATCH /api/shares/:id` is gone. |
| `src/routes/{categories,transactions}.test.ts` | Find-or-create with case-insensitive matching, per-user scoping, range filtering, the money-as-string contract, and the delete asymmetry (a category's transactions survive, its budgets cascade). Also the pre-tax rules: a cross-side name collision 409s, `preTax` is not patchable, `POST` derives it from the category and ignores a body-supplied one, and clearing a category does **not** clear the flag. |

**The test database is a separate Postgres *schema*, not a separate
container** — `TEST_DATABASE_URL` (see root `CLAUDE.md`'s Config section and
`.env.example`), pointed at the same `db` compose service with
`?schema=test` instead of `?schema=public`, so local dev data is never at
risk and nothing new needs adding to `docker-compose.yml`.

Route handlers import the `prisma` singleton from `src/prisma.ts` directly —
there is no dependency injection, and this does not add any to get tests
working. Instead, `src/test/setupEnv.ts` (Vitest's `setupFiles`, wired in
`vitest.config.ts`) sets `process.env.DATABASE_URL = TEST_DATABASE_URL`
**before any test file's imports resolve** — `env.ts`'s module-level
`required('DATABASE_URL')` and `prisma.ts`'s module-level `new PrismaPg(...)`
both read it fresh from `process.env` on that first import, so every route
test transparently talks to the test schema with zero production code
changes. (`env.ts`'s own `dotenv.config()` never overrides an already-set
`process.env` value, which is what lets `setupEnv.ts` win.) `setupEnv.ts` also
fills in test-only `GOOGLE_CLIENT_ID`/`JWT_ACCESS_SECRET`/`JWT_REFRESH_SECRET`
so `env.ts`'s boot-time validation passes without real secrets.

`src/test/globalSetup.ts` (Vitest's `globalSetup`) runs `prisma migrate
deploy` against `TEST_DATABASE_URL` once before the whole suite, so the
`test` schema is created and current — the same step `ci.yml`'s
`backend-integration` job runs, just against a different schema.

**`shareUsers(aId, bId)` puts two test users into an active share**, creating
the `Share` row and both `activeShareId` claims directly — what
`POST /api/shares` does after redeeming. It deliberately bypasses
invite/redeem: that path is rate-limited and its merge is the subject of its
own spec, so a test about *what sharing people can edit* should start from a
share rather than from the thing that creates one. It needs no cleanup, since
the row cascades from either User.

**`useTestUsers()` in `src/test/helpers.ts` is how a spec gets authenticated
callers.** Call it once at the top of a `describe`; the `newUser()` it returns
creates a `User` with a unique `test-<uuid>@...` email, mints a bearer token
directly with `signAccessToken` (`src/auth/tokens.ts` — no Google OAuth round
trip needed), and registers teardown. Deleting the `User` cascades to
`Receipt`, `Transaction`, `Income`, `RecurringTransaction`, `RefreshToken` and
— via `Category` — `Budget`, per the referential-behaviour table above, so one
delete per user clears everything that test created. Distinct random emails
make specs safe to run in parallel workers, which they do.

Three things about the harness that are deliberate:

- **A test user has no categories.** A real sign-up creates the seven
  `DEFAULT_CATEGORIES`, but that happens in `POST /api/auth/google`, which the
  helper bypasses. Specs create exactly the categories they assert on. Moving
  starter categories into the `User` create (or a DB default) would break the
  specs that count them.
- **Teardown uses `allSettled` with the reset in a `finally`.** One failed
  delete must not strand the rest of the list: a stale entry carried into the
  next test deletes an already-gone user and turns one real failure into a
  cascade of misleading `P2025`s.
- **The rate limiters are module-level in-process state**, so
  `resetRateLimits()` (`src/middleware/rateLimit.ts`) exists for tests and the
  share specs call it in a `beforeEach`. Without it the redeem limiter's
  *global* 30-per-hour cap is shared by every test in the worker and a full run
  starts answering 429 partway through, depending on file order. It is never
  called by application code — a window an attacker could clear is not a rate
  limit. Most specs avoid the limiter entirely by building shares with
  `shareUsers` (below) instead of redeeming a real code.

**Two tsconfigs, and the reason matters.** Tests live under `src/`, but the
`Dockerfile` copies both `dist/` and `src/` into the runtime stage, where
`vitest`/`supertest` are deliberately absent. So `tsconfig.json` — the config
`npm run build` and the Dockerfile's bare `npx tsc` use — **excludes**
`src/**/*.test.ts` and `src/test/**`, and `.dockerignore` excludes them again
for the `COPY src` path. That means a bare `tsc --noEmit` silently skips every
test file, so `tsconfig.test.json` adds them back (plus `vitest.config.ts`,
which sits outside `src/` and would otherwise never be typechecked at all).
**Run `npm run typecheck`, which does both halves**; `ci.yml`'s
`backend-typecheck` job does. `tsconfig.test.json` widens `rootDir` to `.`
because `vitest.config.ts` sits above `src/` and trips TS6059 otherwise —
safe only because that config never emits.

`npm test` also runs `logger.ts`'s retention sweep on import, which can delete
rotated files in `backend/logs/` older than `LOG_RETENTION_DAYS`. The sweep is
non-recursive with an anchored filename regex, so anything fetched under
`backend/logs/remote/` is untouched. Test traffic itself never reaches the log
file: `setupEnv.ts` sets `LOG_LEVEL=silent`.

CI runs the suite in its own job, `backend-test`, against a fresh
service-container Postgres (mirroring `backend-integration`'s, but running
`npm test` instead of booting the server) — see `ci.yml`. There it points
`TEST_DATABASE_URL` at `?schema=public`, since the container is thrown away and
there is no dev data to stay clear of.

## Docker

`Dockerfile` is 3-stage: `deps` (full `npm ci`) → `build` (`prisma generate` +
`tsc`) → `runtime` (`npm ci --omit=dev` + `dist/`). The runtime stage also copies
`src/` from the build stage, because `prisma db seed` runs `prisma/seed.ts`
through tsx and needs the TS sources including the generated client.

Startup command lives in `docker-compose.yml`:
`sh -c "npx prisma migrate deploy && node dist/index.js"`.

## Seeding

`prisma/seed.ts` is idempotent: it upserts the demo user on `googleId`, then
deletes and recreates that user's receipts and transactions. It seeds 1 user,
1 receipt, and 2 transactions — one attached to the receipt, one with
`receiptId: null`, so both relation paths are covered. Keep that property; the
frontend smoke screen relies on the seeded user being id `1` on a fresh database.
