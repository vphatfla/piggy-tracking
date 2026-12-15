# Piggy Tracking — repo guide

Expense/receipt tracker. Full-stack TypeScript monorepo, npm only (no yarn/pnpm).

Area-specific guides load automatically when you touch those directories:
- `backend/CLAUDE.md` — Express + Prisma + **the database/schema/migrations**
- `frontend/CLAUDE.md` — React + Vite + Tailwind + PWA, and **the Apple-HIG
  design language**: the two themes, the colour tokens, type scale and spacing

## Layout

```
frontend/            React 19 + Vite 8 SPA. Runs NATIVELY — never containerised.
backend/             Express 5 + Prisma 7 API. Containerised.
  prisma/            schema.prisma, migrations/, seed.ts  ← the database lives here
docker-compose.yml   Two services only: db + backend. Used in dev and, with a
                     separate ops repo's overlay on top, in production too.
.github/workflows/   CI only (ci.yml, every PR). There is no CD — deployment is
                     driven from outside this repo. See § Production below.
docs/                Design records: the reasoning behind a decision, kept
                     whether or not it is built yet.
.env                 Gitignored. Copy from .env.example.
```

**The central asymmetry: the frontend is deliberately outside Docker.** It is not
in `docker-compose.yml` and has no Dockerfile, so Vite's HMR stays fast. This
means two processes and two terminals, and it is why the backend needs CORS.
Do not "helpfully" containerise the frontend.

## Running it

```bash
cp .env.example .env                  # first time only
cd frontend && npm install            # first time only; backend deps live in its image

docker compose up --build             # terminal 1 → db :5432, API :3000
cd frontend && npm run dev            # terminal 2 → UI :5173

docker compose exec backend npm run seed    # example data (user 1, 7 categories, receipt, 2 txns, 3 budgets)
```

`docker compose up` runs `prisma migrate deploy` before the server starts, so the
schema is applied on every boot.

Docker on this machine is **Colima**. If `docker` reports it cannot reach the
daemon, run `colima start` (it takes ~1 min) — Docker Desktop is not installed.

## Config

All config is in the **repo-root `.env`**, read by both docker-compose and by
host-run commands. There is no `backend/.env`. Keys: `POSTGRES_USER`,
`POSTGRES_PASSWORD`, `POSTGRES_DB`, `POSTGRES_PORT`, `BACKEND_PORT`,
`CORS_ORIGIN`, `DATABASE_URL`, `TEST_DATABASE_URL` (a separate schema on the
same instance, read by `npm test` in `backend/` — see `backend/CLAUDE.md` §
Testing), plus the auth block: `GOOGLE_CLIENT_ID`,
`JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `ACCESS_TOKEN_EXPIRY`,
`REFRESH_TOKEN_EXPIRY_DAYS`, and `INVITE_EXPIRY_MINUTES` for household
sharing (a security parameter — see `docs/sharing.md`), plus `LOG_MAX_SIZE`,
`LOG_RETENTION_DAYS`, and `LOG_LEVEL` for the backend's log files (see
`backend/CLAUDE.md`'s Logging section and § Production below).

The frontend has its own `frontend/.env.local` (template: `frontend/.env.example`)
for `VITE_API_URL` and `VITE_GOOGLE_CLIENT_ID`. **`VITE_GOOGLE_CLIENT_ID` and the
backend's `GOOGLE_CLIENT_ID` must be the same value** — the backend rejects any
ID token whose `aud` is not its own client ID, so a mismatch fails every login.

`DATABASE_URL` in `.env` points at `localhost:5432` and is only for commands you
run on the host. The backend **container** builds its own URL from the
`POSTGRES_*` vars using the compose hostname `db` — see `docker-compose.yml`.
Changing the database name/user means updating both places.

Never commit `.env`. When you add a key, add it to `.env.example` too.

## Production

The frontend (installable PWA) and the backend are deployed to infrastructure
outside this repo, served under the paths `/app/piggy-tracking/*` (frontend)
and `/api/*` (backend) on a production host this repo does not own or track.

**The reverse-proxy config, the production compose overlay, the real secrets,
and the deploy procedure all live in a separate ops repo, not here.** This
repo builds the two artifacts and nothing else:

```bash
cd frontend && npm run build          # base is /app/piggy-tracking/ automatically
docker build ./backend                # the backend image
```

Two facts worth knowing regardless of where it runs:

- **The path prefix is why `frontend/vite.config.ts` sets `base` to
  `/app/piggy-tracking/` on `vite build`**; the two must stay in sync by hand.
  `/app/piggy-tracking` with no trailing slash is a real URL people type, and
  a wildcard route for `/app/piggy-tracking/*` alone does not match it —
  whatever serves this app needs both.
- **There is no CDN in front of production any more.** The current host serves
  the build directly through a reverse proxy, so a deploy that reaches the
  host *has* reached the browser, modulo the browser's own cache and the
  service worker. That was not true under CloudFront (see § History below),
  and the cache-header rule in `frontend/CLAUDE.md` still matters regardless —
  it is about which filenames may be cached immutably, not about who caches
  them. If a CDN is ever put back, restore the purge step with it.

**The backend writes log files to `/app/logs` in its container
(`backend/CLAUDE.md` § Logging) — the ops repo's compose overlay needs its
own volume mount for them to persist or be reachable at all**, since nothing
here can add one to infrastructure this repo doesn't own. Either:
- a bind mount to a host path, matching dev's `./backend/logs:/app/logs` —
  the image pre-creates `/app/logs` owned by uid/gid `1000:1000` (the
  `node:22-alpine` `node` user), but **a real Linux host still enforces
  host-side ownership on a bind mount**, unlike Colima's dev-side
  translation, so the host path needs `mkdir -p <path> && chown 1000:1000
  <path>` before the first `docker compose up` over there; or
- a named volume instead — no host chown needed, at the cost of needing
  `docker cp`/`docker run` to read a file from outside the container rather
  than a plain `cat`.

Deliberately *not* in this repo any more: there is no CD workflow, no
registry push, and no infrastructure-as-code. A merge to main runs `ci.yml`
and stops there. Deploying is a step taken from the ops repo.

### History: this ran on AWS until November 2026

Until 2026-11, the frontend was an S3 bucket behind a CloudFront distribution
and the backend was a `t4g.nano` EC2 instance with a dedicated EBS volume for
Postgres, all provisioned by a `terraform/` directory in this repo and
deployed by three GitHub Actions workflows through ECR and SSM. All of it is
gone — the code, the workflows, and the AWS resources. The two traps above
are carried over from that era; they are about *this app*, not about AWS.

## The product shape

Four decisions that the schema and the UI both depend on. They are settled;
re-deriving them from the code is slower than reading this.

- **The budget period is a calendar month, and the month is the unit of the
  screen.** The dashboard opens on the current month and shows that month's
  transactions and total. Multi-month is the same API call with wider bounds —
  `GET /api/transactions` takes `?from=&to=`, and there is deliberately no
  `?month=` endpoint for the two to drift apart.
- **A transaction carries its own spending date**, `Transaction.date`, which is
  not `createdAt`. Diverging those puts money in the wrong month.
- **Every transaction the app creates is categorised.** `Transaction.categoryId`
  is nullable in the database only so deleting a category cannot delete the
  spending; the API requires one on create. NULL means "its category was
  deleted", never "the user skipped it".
- **An `Income` row is *net*, and pre-tax deductions are a separate thing.**
  What the user types as income is take-home, so a 401k contribution or an HSA
  — money earned and committed that never reached that figure — is marked
  `preTax` and kept out of every net number: the month total, the budget
  `spent`, and the Money Flow hub. The flag lives on the **Category** (a
  category is net or pre-tax, never both, so "Retirement" and "Pre-tax
  Retirement" are two rows) and is copied onto each transaction so it survives
  the category being deleted. `docs/income.md` carries the whole argument.
- **Budget limits are per-category and per-month, and they inherit forward.**
  Not one overall cap, and not a single `budget` column on the category — that
  would retroactively re-score past months. The limit in force for a month is
  the most recent row at or before it, so editing an inherited limit inserts a
  row for the month in view and leaves history scoring as it did. Built; the
  reasoning behind every part of it is `docs/budgets.md`, which is still the
  file to read before changing the model.

## Where this is going

Shipped: spending dates, the month view with optional sorting, categories with
an inline-create picker (renamed and deleted from the budget editor),
tap-to-expand editing and deletion, per-category monthly budgets with a
spent-vs-limit breakdown, household sharing (pairwise, with transactions,
categories *and* budgets all pooled and jointly editable through one
resolver — see the `Share` model, `src/sharing.ts`, `src/household.ts` and
`docs/sharing.md`), and income tracking — one-time or recurring,
visible to a share partner but never merged or partner-editable (the
opposite call from budgets; see `docs/income.md`), and merchant autocomplete in
the add form — suggestions drawn from the pooled history, where accepting one
also files the entry under the category that merchant was last filed under.

**The List view has a search field**, matching the month's transactions by
merchant name as the user types, ranked best-match-first. Client-side like
every other reshape on this screen — one month's rows are already in memory.
Two facts worth carrying: the filter reads the *already-ordered* list rather
than rebuilding the pinned render order, which is what lets the ranking and
the sort chips both apply at once; and an open search suppresses the
month-change reset back to Budgets, so stepping months walks one merchant
backwards. Search in the Budgets view is deliberately not built — a budget
row's bar is `spent` vs `limit`, and a filtered `spent` would be scored
against a limit it no longer matches. `frontend/CLAUDE.md` § Search has the
rest.

That last rule is why the add form's category state carries a
`source: 'user' | 'merchant'` next to the id rather than a separate "touched"
flag: a deliberate pick has to outrank a merchant's guess, and once a successful
add has re-seeded the field nothing else in the form can tell the two apart.
A successful add keeps the id and downgrades only its `source`, which is what
lets the category stay sticky between entries while still improving on itself.
This does **not** close item 1 below: the endpoint groups by merchant, not by
category, and the dashboard still totals spending client-side.

**Pre-tax deductions** are recordable as of this change — a checkbox on the
add form, defaulting off, which narrows the category picker to the pre-tax
side. They get their own header card below Income, stay out of the Budgets
breakdown and every net total, and Money Flow draws them as a flow that
**bypasses the hub** and sits above everything net. The two facts worth
carrying: `useDashboard`'s `netTransactions` is the *one* place the filter
lives (a flag like this fails silently in whichever aggregate forgets it), and
`MoneyFlowChart` now passes `sort={false}`, which makes `sankeyCalc`'s node
emission order the literal vertical order of every column. See
`docs/income.md`.

Sharing now has a **real consent step**. A share is created one way only: one
user generates an 8-digit code (`Invite`, one live code per user, one hour),
passes it over out-of-band, and the other redeems it — redeeming *is* the
consent. The `{ partnerEmail }` endpoint that used to create a live share on
the spot is gone; it asked nobody, and 404ing on an unknown address made it an
email-enumeration oracle. The pending state lives in `Invite` rather than as a
`status` on `Share`, which is what keeps `visibleUserIds` free of a third
state to check. There is deliberately
no way to refresh a live code — only to remove it — because a code already
handed to someone must not stop working when its sender reopens the screen.
`docs/sharing.md` carries the arithmetic behind the code length and the
rate limiter, and the locking argument; read it before changing either.

**A share is one household with one set of categories.** `Share` used to carry
a `budgetOwnerUserId` whose Category/Budget rows were canonical plus a
`showBothBudgets` that widened reads to both members while writes still went to
the owner — which is why the app once had owner labels on categories, read-only
rows in the budget editor, and a three-way "whose budgets are shown" setting.
Both columns are gone. Category and Budget are now scoped by `visibleUserIds`
for reads *and* writes, exactly as Transaction already was, so there is one
sharing resolver instead of three and `Category.userId` grants no permission.

Three consequences worth carrying:

- **Creating and ending a share migrate data**, which no earlier version did.
  Redeeming merges same-named categories into the *sender's* (key is
  `(lower(name), preTax)` — never the name alone, or pre-tax money files on the
  wrong side), re-pointing the other member's spending first and deleting the
  duplicate second; `ON DELETE SET NULL` makes the reverse order silently turn
  real spending into "Uncategorised". Ending a share duplicates the set back to
  both members and re-points each one's own rows, because otherwise a
  transaction would point at a category outside its owner's scope — in the
  database, absent from every read, its money missing from the month.
- **`Budget`'s unique is `(categoryId, month)`**, not the old triple including
  `userId`. Once either member can set a limit, the triple stores one row each.
  `Budget.userId` must stay equal to the category's owner, so `PUT` takes it
  from the resolved category rather than the token.
- **Joining shows a preview first** (`POST /api/shares/preview`), because
  redeeming discards the joiner's limits on every merged category. That route
  is mounted on the *same* rate-limiter instance as redeeming — a second
  instance would be a second brute-force budget against an 8-digit code.

A **Money Flow** view — a Sankey diagram, the third option on the dashboard's
Budgets/List toggle — shows the month's income sources flowing into a single
hub, then fanning out into spending categories and savings. Like the budget
breakdown, it is a pure client-side reshape of data already fetched for the
month; no new backend endpoint. Each income source and category gets a
distinct hue from Apple's 12 named system colours rather than the budget
view's status spectrum — a Sankey's job is telling entities apart, not
flagging danger, and reusing that spectrum here just produced duplicate
greens. `frontend/CLAUDE.md`'s "Money Flow" and "Chart palette" sections
have the rest, including the one new backend-adjacent fact: this is the
app's first use of `React.lazy`, so the chart library it pulls in doesn't
cost Budgets or List anything.

**Transactions can now be recurring** — rent, a subscription, a loan
payment — with an optional end date, unlike income's recurring amount,
which never takes one at creation. The two look alike but aren't the same
shape all the way through: income is summed live with no per-month row
ever created, while a recurring transaction's template
(`RecurringTransaction`) generates a real `Transaction` row per month
(lazily, from `GET /api/transactions`, since this repo has no cron),
because a transaction has to stay individually editable, deletable, and
receipt-attachable the way budgets/receipts/sharing/Money Flow all expect.
Editing one asks, in the UI, whether the change is "just this month" or
"this and future months" — the former needed no new code at all, since an
edited occurrence is simply never regenerated. `docs/recurring-transactions.md`
has the full reasoning, including the trickiest part: a forward edit
reassigns any already-generated future month to the new terms rather than
leaving it stranded under the old ones.

The two roadmap milestones were built in the other order, and that is worth
knowing: **budgets landed first, and the breakdown came with them** — the
dashboard already holds one month of transactions, so grouping them by category
in the client cost nothing and needed no endpoint.

What is left:

1. **Spending by category, on the server** — `GET /api/transactions/summary?from=&to=`
   aggregating in Postgres (`GROUP BY categoryId`, `SUM(amount)`), returning the
   `categoryId` as well as the name because budgets join on it, and **including
   a bucket for `categoryId IS NULL`** or the parts stop summing to the whole.
   It also has to **split on `preTax`**, or it hands back a total the client's
   own net figures contradict — see `docs/income.md`.
   Not urgent: it buys nothing while the client already has the rows. It becomes
   necessary the day a month's transactions are paginated, or the day a range
   wider than one month needs a total — which is also when the client-side sort
   has to move. Both are marked in `frontend/CLAUDE.md`.
2. **An overall monthly cap**, if it is ever wanted. Deliberately absent today:
   limits are per-category only, so the month header shows spending with nothing
   to compare it against. If it is added, read the NULL-`categoryId` trap in
   `docs/budgets.md` first — the obvious implementation silently enforces
   nothing. Income (below) is a spending-vs-income comparison, not a cap —
   the gap this item describes is still open.
## Auth

Google OAuth with rotating refresh tokens. The shape, in one paragraph so nobody
reinvents it: the frontend gets a Google **ID token**, posts it to
`POST /api/auth/google`, and receives a short-lived **access token** (JWT, payload
is `{ userId }` and nothing else) in the JSON body plus a **refresh token** in an
httpOnly cookie. The access token is held in memory — React state plus the
module variable in `api.ts` that renewals update — never `localStorage`.
`POST /api/auth/refresh` rotates: it revokes the presented token and issues a
replacement, and is also the silent-login call on page load — **and the retry
the frontend performs by itself whenever a call 401s mid-session**, so a
15-minute access token is never something the user sees expire. That renewal is
single-flight in `frontend/src/api.ts`, because rotation means two concurrent
refreshes revoke each other; details in `frontend/CLAUDE.md`.

Two rules that are easy to break:

- **Routes take their `userId` from the access token, never from the request.**
  `?userId=` and body `userId` are gone; `authedUserId(req)` is the only source.
  A new route touching user data mounts `requireAuth` and scopes by it.
- **Raw refresh tokens exist only in the `Set-Cookie` header.** The database
  stores a SHA-256 hash. Never log one, never put one in a response body.

Details — rotation, the cookie flags, reuse detection — live in `backend/CLAUDE.md`.

## Conventions

- TypeScript everywhere, `strict` on. No `any` — prefer a narrow type or `unknown`.
- There is **no Prettier or ESLint config**; match the surrounding style by hand:
  single quotes, no semicolons, 2-space indent, trailing commas in multiline.
  (`frontend/` has oxlint, which is a linter only — it does not format.)
- Comment the non-obvious *why*, not the *what*. Existing comments explain
  version quirks and cross-cutting decisions; keep that bar.
- Money is `DECIMAL(10,2)` in the DB and crosses the API as a **string**
  (`"48.75"`), never a float. See `backend/CLAUDE.md`.

## Definition of done

This repo is verified by actually running things, not by assuming. Before
claiming a change works:

1. `cd backend && npm run typecheck` (both tsconfigs — a bare `tsc --noEmit`
   skips the test files; see `backend/CLAUDE.md` § Testing)
2. `cd backend && npm test` — the Vitest suite, against a real Postgres test
   schema. Needs `docker compose up -d db`
3. `docker compose up --build -d backend` and check `docker compose logs backend`
4. `curl` the affected endpoints and confirm status codes and bodies
5. `cd frontend && npm run build` if you touched the frontend, plus
   `npm run typecheck` and `npm test` there — the frontend has its own Vitest
   suite now (jsdom + Testing Library; see `frontend/CLAUDE.md` § Testing).
   `npm run build` deliberately does **not** typecheck the specs, so the two
   commands are not redundant
6. For schema changes, also run the migration + seed and check the data in `psql`

A change to **either** side's behaviour that its suite does not cover should
come with a test. The suite deliberately pins the rules this file and `backend/CLAUDE.md`
call easy to break — the auth boundary, cross-user write scoping, budget
inheritance, recurring-generation idempotency, PATCH's absent-vs-null
semantics — so that changing them is a visible decision rather than an
accident.

A full clean-slate check is `docker compose down -v && docker compose up --build`,
which replays every migration from an empty database.

## Keeping these files current

These three files are the project's memory — agents read them before planning,
so a stale line here becomes a wrong decision later. Update them **in the same
change** that makes them stale, not afterwards:

| You changed | Update |
|---|---|
| a dependency major, or a pinned version | the relevant guide's version notes |
| `schema.prisma`, or relation/delete behaviour | `backend/CLAUDE.md` → Data model |
| routes, status codes, request/response shapes | `backend/CLAUDE.md` + `README.md` |
| `.env` keys, ports, compose services | this file + `.env.example` + `README.md` |
| auth: token lifetimes, cookie flags, what a route trusts | this file's Auth section + `backend/CLAUDE.md` |
| a settled product decision, or a milestone shipped | this file's Product shape / Where this is going |
| anything about budgets — the model, inheritance, the routes | `docs/budgets.md` |
| anything about income — the model, forward-only edits, the routes, or the pre-tax split | `docs/income.md` |
| how production is served or deployed | this file's Production section — and the ops repo, which owns the reverse-proxy/compose/secrets half |

Record the *why* and the traps — version quirks, non-obvious constraints,
decisions that look wrong but aren't. Do not restate what the code already says;
`README.md` is the human-facing setup doc and does not need duplicating here.
