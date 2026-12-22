# Frontend guide

React 19 + Vite 8 + TypeScript, built as a **static SPA**. No SSR, no Next.js —
`npm run build` must keep producing a plain `dist/` that any static host serves.

**This app is not containerised and must stay that way.** It has no Dockerfile
and is absent from `docker-compose.yml`; it runs natively so HMR stays fast. The
backend is a separate origin (`:3000` vs `:5173`), which is why CORS exists.

## Commands

```bash
npm run dev        # http://localhost:5173 with HMR
npm run build      # tsc -b && vite build → dist/
npm run typecheck  # tsc -b && the specs (tsconfig.test.json) — see Testing
npm run test       # vitest run (jsdom + Testing Library) — see Testing
npm run preview    # serve the production build
npm run lint       # oxlint (NOT eslint — see below)
```

`npm run dev` needs the backend up (`docker compose up` at the repo root) or
every request fails and the UI shows an error banner.

## Tailwind v4 — there is no config file

Tailwind is v4 via the `@tailwindcss/vite` plugin. **v4 is CSS-first: there is no
`tailwind.config.js`, and creating one will not do anything.** Configuration —
theme tokens, custom utilities — goes in `src/index.css` next to
`@import "tailwindcss"`, using `@theme`/`@utility`. The plugin scans sources
itself; there is no `content` array to maintain.

If you find yourself reaching for `tailwind.config.js`, you are following v3
instructions and they do not apply.

Styling is utility classes inline in JSX. No CSS modules, no styled-components,
and `src/App.css` was deliberately deleted — don't reintroduce per-component
stylesheets. The one thing that *does* belong in `src/index.css` is the design
system: the `@theme` token block and the dark-mode overrides described under
Design language below.

## Design language — Apple HIG

The UI follows Apple's **Human Interface Guidelines**. Not "inspired by": when a
question comes up — how big is the tap target, how heavy is the divider, what
does a pressed button do — the answer is whatever iOS/macOS does. Clean and
elegant over decorative. Content first, chrome last.

The five rules everything else follows from:

1. **Deference.** The interface recedes; the user's numbers are the loudest
   thing on screen. No gradients on text, no glows, no borders drawn just to
   show where a box ends.
2. **Clarity through hierarchy, not decoration.** Separate things with
   whitespace and type weight before reaching for a rule, a card, or a colour.
3. **One accent colour.** Orange is the app's tint and it appears sparingly —
   interactive things, the current selection, one key figure. A screen where
   three things are orange has no accent.
4. **Depth is subtle.** Elevation is a soft, low-opacity shadow and a lighter
   surface, never a hard border plus a drop shadow.
5. **Every control is at least 44×44 px** of hit area, whatever its visual size.

### Two themes, both first-class

| | Bright (daylight) | Dark (night) |
|---|---|---|
| Base background | `#FFFFFF` | `#000000` |
| Grouped page background | `#F2F2F7` | `#000000` |
| Elevated surface (cards, sheets) | `#FFFFFF` | `#1C1C1E` |
| Surface above that | `#F2F2F7` | `#2C2C2E` |
| Primary text | `#000000` | `#FFFFFF` |
| Secondary text | `rgb(60 60 67 / 0.60)` | `rgb(235 235 245 / 0.60)` |
| Tertiary text | `rgb(60 60 67 / 0.30)` | `rgb(235 235 245 / 0.30)` |
| Separator | `rgb(60 60 67 / 0.29)` | `rgb(84 84 88 / 0.65)` |
| **Accent (orange)** | `#FF9500` | `#FF9F0A` |
| Accent, text-safe | `#B45309` | `#FF9F0A` |
| Destructive / over budget | `#FF3B30` | `#FF453A` |
| Positive / income | `#34C759` | `#30D158` |
| Link / info | `#007AFF` | `#0A84FF` |

These are Apple's system colours, including the deliberate light/dark pairs —
dark mode is **not** the light palette dimmed. Apple brightens and desaturates
accents for dark backgrounds because a saturated colour on black vibrates; use
the dark column's values, not `opacity`.

Dark mode's base is true black on purpose: it is an OLED-friendly phone-first
app, and it makes `#1C1C1E` cards read as elevated without any border.

**The orange trap.** `#FF9500` on white is ~2.1:1 — it fails text contrast
badly. Orange is for **fills, glyphs, and accents**, not for body copy or small
labels on a light background. When orange must *be* the text in bright theme,
use the text-safe value. This is the single most likely way to make the app look
cheap and be inaccessible at the same time.

### Tokens, not hex

All of the above lives as CSS custom properties in an `@theme` block in
`src/index.css` (Tailwind v4 is CSS-first — see above). Components use the
**semantic** name, never the raw colour:

```
--color-bg, --color-bg-grouped, --color-surface, --color-surface-raised
--color-label, --color-label-secondary, --color-label-tertiary
--color-separator, --color-accent, --color-accent-text, --color-on-accent
--color-danger, --color-danger-text, --color-success, --color-link
```

so `className="bg-surface text-label-secondary"`, not `bg-white text-slate-500`.
Adding a colour means adding a token; a bare hex or a stock Tailwind palette
class (`slate-900`, `sky-400`) in a component is a bug.

The `-text` / `on-` pairs exist because orange and system red are **fill**
colours: white-on-orange is ~2:1 and red-on-white is ~3.1:1. A label *on* an
accent fill uses `text-on-accent` (dark, ~10:1); accent-coloured *text* on a
page uses `text-accent-text`. Reaching for `text-accent` on a light background
is the bug this pair prevents.

**Theme switching is explicit, not OS-following.** There is no
`prefers-color-scheme` media query anywhere in this scheme — the app always
renders a theme it chose, defaulting to **light**, and only the user's own
pick in `AccountMenu` (see § Account menu below) ever changes it. This was a
deliberate reversal of an earlier design that tried to follow the OS by
default: that version had a bug where an explicit choice didn't survive a
reload, and the fix was to stop trying to track two sources of truth (OS state
+ stored override) and make the app's own default the only fallback. Define
the light values on plain `:root` — they **are** the default now, not a
"bright theme" alternative to some OS-driven baseline — and override them
under `:root[data-theme='dark']`. Because the tokens carry the theme,
components mostly need **no** `dark:` variants at all — reach for one only
when the *shape* differs, not the colour.

**The toggle lives in `AccountMenu`**, and it is the only thing that ever sets
`data-theme`. `src/theme.ts` owns the contract: `ThemePreference` is just
`"light" | "dark"`, `getStoredThemePreference()` reads `localStorage`'s
`piggy-theme` key and falls back to `"light"` for anything missing or invalid,
and `applyThemePreference()` always sets both `data-theme` and the storage key
— there is no "clear the override" branch, because there is no OS state to
fall back to. An inline `<script>` in `index.html`, placed before anything
else in `<head>`, mirrors that same default-to-light logic and applies it
synchronously before first paint — without it, a reload would flash light for
one frame before React mounts and re-applies a stored dark choice. Keep that
script and `theme.ts`'s contract in agreement if it ever changes.

Two supporting pieces that are easy to forget when changing colours:
`index.html` carries a static `<meta name="color-scheme" content="light dark">`
(so native controls don't assume light before CSS loads; the CSS `color-scheme`
property, which *is* theme-aware, wins once it does) and a single
`id="theme-color-meta"` `theme-color` tag that `theme.ts` updates alongside
`data-theme` — not a `prefers-color-scheme` media pair, since the mobile
browser chrome now follows the same explicit choice as the page, not the OS.
The manifest's own `theme_color` in `vite.config.ts` still just holds the
light base `#FFFFFF`, since that's the app's default.

One Tailwind v4 detail the whole scheme rests on: the mapping block is
`@theme inline`, not plain `@theme`. `inline` compiles `bg-surface` to
`background: var(--p-surface)` instead of baking today's hex into the utility —
without it, a class would be frozen to one theme and every component would need
`dark:` variants.

### Type

System font stack, so the app renders in SF on Apple platforms and the native UI
face elsewhere:

```
-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', system-ui, sans-serif
```

Use Apple's text styles rather than inventing sizes. Sizes in px, line height
after the slash:

| Style | Size/leading | Weight | Used for |
|---|---|---|---|
| Large Title | 34/41 | 700 | screen title, the big balance |
| Title 2 | 22/28 | 600 | section headers |
| Headline | 17/22 | 600 | row primary text |
| Body | 17/22 | 400 | default |
| Subheadline | 15/20 | 400 | row secondary text |
| Footnote | 13/18 | 400 | metadata, timestamps |
| Caption | 12/16 | 400 | the smallest thing allowed |

Tighten tracking on Large Title (`tracking-tight`); leave everything else alone.
Never go below 12px. Weight and colour carry hierarchy — do not use ALL CAPS
except for a grouped-list section header (Footnote, secondary colour).

**Money is tabular.** Amounts use `font-variant-numeric: tabular-nums` so
columns of figures line up. It is still a string end to end (see Backend calls);
formatting is a display concern and lives in `src/format.ts` — `formatMoney`
wraps `Intl.NumberFormat` (currency is a single constant there, currently USD,
because the API carries no currency code) and `sumMoney` adds in integer cents
so a total never drifts through float addition. Never feed their output back
into a request.

`formatDate` and `todayIso` live there too, and both exist because of the same
trap: `new Date('2026-09-02')` parses as **UTC midnight**, so formatting it
anywhere west of Greenwich renders the previous day. `formatDate` builds the
date from split parts to stay local, and `todayIso` reads the user's own clock —
the date input must default to *their* today, not the server's.

### Layout, shape, motion

- **8px rhythm**, 4px for tight pairs. Screen gutter 16px on phone, 20–24px on
  wide. List rows are 44px minimum, 60px when they carry two lines.
- **Continuous-feeling corners**: 10px on controls and inputs, 14px on cards and
  sheets, full pill on segmented controls and chips. Never square, never
  circles-for-cards.
- **Elevation** = surface colour change + `0 1px 3px rgb(0 0 0 / 0.08)` in
  bright, and surface colour change *only* in dark (shadows are invisible on
  black — a raised surface there is a lighter grey).
- Grouped lists are the default structure for data: rounded container, hairline
  separators **inset to the text**, not full-bleed.
- **Motion is 200–300ms, ease-out**, and only ever explains a change of state.
  Honour `prefers-reduced-motion: reduce` by dropping to an opacity fade.
- Interactive states are required, not optional: hover (pointer devices only),
  a visible pressed state, a `:focus-visible` ring in the accent colour, and a
  disabled state at reduced opacity that still passes contrast.

### Accessibility floor

4.5:1 for text under 18px, 3:1 for large text and for the boundary of any
control, in **both** themes — check the dark one separately, it is where this
usually breaks. Colour is never the only signal (an over-budget row needs a word
or a glyph, not just red). Everything reachable and operable by keyboard.

### Chart palette — scoped exception to "one accent"

`--color-chart-red` through `--color-chart-brown` (12 tokens, `index.css`) are
Apple's own named **system colours**, in HIG's documented order — the palette
Apple itself uses for telling calendars, tags, or chart series apart, as
distinct from the single app-wide accent. They exist only for Money Flow's
Sankey nodes (`sankeyCalc.ts`'s `CHART_PALETTE`); nothing else in the app
should reach for them; use the semantic tokens above for everything else.
Five of the twelve alias an existing semantic token at the same hex
(`chart-red` → `--p-danger`, `chart-orange` → `--p-accent`, `chart-yellow` →
`--p-budget-yellow`, `chart-green` → `--p-success`, `chart-blue` →
`--p-link`) rather than repeating the value — same colour today, different
*meaning*, so they're named and may need to diverge later. The other seven
(mint, teal, cyan, indigo, purple, pink, brown) have no existing token and
carry fresh `--p-chart-*` hex in both themes.

## PWA

`vite-plugin-pwa` is configured in `vite.config.ts` with `registerType: 'autoUpdate'`
and `devOptions.enabled` (so the service worker is live in dev too).
**Confirmed installable in production** — valid manifest (correct MIME type,
`no-cache`), service worker registered with the right scope, both required
icon sizes present, served over HTTPS. Installs from Safari's Share sheet
(iOS) or Chrome's Install-app prompt (Android); see root `CLAUDE.md`'s
Production section for how it's served.

- **`base` is conditional on `command`, not a fixed value** — production
  (`vite build`) serves from `/app/piggy-tracking/` (see root `CLAUDE.md`'s
  Production section for why: the production reverse proxy routes that path
  prefix to this build, it is not its own domain), dev stays at `/`. The manifest's
  `start_url` and `scope` are both derived from that same `base` constant
  rather than hardcoded, so they can't drift from it independently.
- `public/pwa-192x192.png` and `pwa-512x512.png` are **still flat-colour
  placeholders** in production right now — functionally valid (real PNGs,
  correct sizes, satisfy every installability check), just not real branding.
  Replace them whenever; the manifest already references them, no other
  change needed.
- Dev builds emit `dev-dist/`. It is ignored by the **root** `.gitignore`, not
  this directory's — don't be surprised when it appears.
- A stale service worker is the usual reason a change "doesn't show up" in dev.
  Hard-reload or unregister it before debugging further.

### Cache headers: the rule is the filename

The build is served by a **reverse proxy on the production host** — its
config lives in a separate ops repo, not here. This section is the rule that
config has to keep, because it was learned the hard way in production and
the knowledge does not live in the file that implements it.

The rule is **is this filename content-hashed?** — not a list of exceptions:

- `assets/*` and `workbox-*.js` carry a hash, so their content can never
  change under a given name: `public,max-age=31536000,immutable`.
- **Everything else in `dist/` keeps its name across builds** — `index.html`,
  `sw.js`, `manifest.webmanifest`, `registerSW.js`, the icons — so all of it
  is `no-cache`, meaning "revalidate before reusing", not "never cached".

`index.html` is the one that bites, and it did: it was on the immutable side
for a while because the old deploy listed exceptions instead of stating the
rule. It is the file that names the hashed bundles, so a frozen copy of it
pins the entire app to an old build — and if the deploy also prunes
superseded assets, the bundles that copy asks for eventually stop existing
and the live page 403s on its own JavaScript. State the rule by filename
pattern; a new unhashed file then lands on the `no-cache` side by default,
which is the safe direction to be wrong in.

Don't relax any of the `no-cache` paths to a long TTL "for performance" — for
`sw.js` in particular that is how a PWA update stops reaching installed
clients, and it is the opposite of the win it looks like.

**There is no CDN in front of production any more**, so the headers above are
the whole story: the host serves the build through a reverse proxy and a
deploy that reaches the host reaches the browser. What is left between the two
is the browser's own cache and, more often, **a stale service worker** — the
same thing that makes a change "not show up" in dev. Hard-reload or unregister
it before looking further.

This paragraph used to describe a CloudFront distribution that kept serving
what it had until it was purged, where a deploy reaching the origin had *not*
necessarily reached anyone. If a CDN is ever reintroduced, that failure comes
back with it: compare `curl -sI` against the live URL, and an `age:` or
`last-modified:` disagreeing with the file on the origin means a purge is
needed, not another deploy.

## Backend calls

All HTTP goes through `src/api.ts`. **Add a typed function there rather than
calling `fetch` from a component.** Base URL is `import.meta.env.VITE_API_URL`,
defaulting to `http://localhost:3000`; override in `frontend/.env.local`.

Types in `src/api.ts` mirror the backend's serialization contract, so:

- **Money is a `string`, not a `number`** (`amount: "48.75"`). It is
  `DECIMAL(10,2)` in Postgres and stays a string end to end so cents can't drift
  through float rounding. Convert with `Number(...)` only for display arithmetic,
  and send strings back on POST.
- `Receipt.date` and `Transaction.date` are `"YYYY-MM-DD"`, not ISO timestamps.
  A transaction's `date` is when the money was spent; `createdAt` is only when
  the row was made, and is not what the UI shows.

Error bodies are `{ error: string }`; `request()` already unwraps them into the
thrown `ApiError`, which carries `.status` — the mount effect uses it to tell a
routine "no session" 401 from a real failure.

**Every data call takes the access token as its first argument.** None of them
take a `userId` any more: the backend derives it from the token, so there is no
id to pass and no way to ask for someone else's rows.

Three layers, and a new call should pick the right one rather than reaching for
`fetch`: `send()` performs the request and owns the 401 retry below, `request()`
adds `res.json()`, and `requestVoid()` is `send` with no body parse. **A 204
route must use `requestVoid`** — `request()` always parses a JSON body, so an
empty response throws *after* the write has already happened, which reads as a
failed delete that actually succeeded.

**An expired access token is retried, not surfaced.** The token lives 15 minutes
and the session behind it lives 30 days, so mid-session expiry is routine: on a
401 from an authed call, `send()` renews once and replays the request. Three
rules hold it together:

- **The renewal is single-flight.** Refreshing *rotates*, so two concurrent
  renewals revoke each other and end the session — the same race `App.tsx`'s
  mount-effect ref guards. `useDashboard.refresh()` fires three calls at once and
  they all expire together, so they must share one renewal.
- **`/api/auth/*` is excluded from the retry**, or renewing recurses into itself.
- **Retried once, never twice.** A second 401 is a real one, and a failed
  renewal means the session is over: `api.ts` calls the `onSessionLost` callback
  and `App.tsx` lands on `<SignIn />` rather than banner-ing an error over a
  dashboard that can no longer load anything.

The live token is held in a module variable in `api.ts`, and that is deliberate:
`Session.accessToken` is a dependency of the dashboard's fetch, so writing each
renewal back into React state would refetch the month and collapse whatever the
user had open, twice an hour, for nothing. Callers keep passing the token they
were handed; `send()` prefers the renewed one. `App.tsx` is the only thing that
calls `setSessionToken` — on sign-in, on restore, and with `null` on sign-out.

`ApiError` declares `status` as a field and assigns it in the constructor rather
than using a parameter property — `tsconfig.app.json` sets `erasableSyntaxOnly`,
which rejects the shorthand.

## Auth

`src/App.tsx` owns the session as a three-state machine: `restoring` →
`authenticated` | `anonymous`.

- On mount it calls `refreshSession()` (`POST /api/auth/refresh` with
  `credentials: 'include'`). A 401 is the normal "nothing to restore" answer, not
  an error — it just renders `<SignIn />`.
- **`credentials: 'include'` is mandatory on every `/api/auth` call.** Without it
  the browser neither sends nor stores the httpOnly refresh cookie, and sessions
  silently stop surviving a reload.
- **The access token lives in memory only** — React state plus the module
  variable in `api.ts` that renewals update (see § Backend calls). Never
  `localStorage` or `sessionStorage`: anything an XSS can read, it can
  exfiltrate, and the token would outlive the tab.
- **Expiry is invisible to the user.** `api.ts` renews on a 401 and replays the
  call; the only way that surfaces is `onSessionLost`, which means the refresh
  cookie itself is gone or already rotated, and the app returns to sign-in.
- The mount effect is guarded by a `useRef` flag. This is not cosmetic:
  refreshing **rotates** the token, so StrictMode's double-invoked effect would
  present an already-revoked cookie on the second call and log the user out. Do
  not remove the guard.
- `src/google.ts` injects Google Identity Services from its CDN on demand and
  memoises the promise. `VITE_GOOGLE_CLIENT_ID` must equal the backend's
  `GOOGLE_CLIENT_ID`; when it is unset, `<SignIn />` says so rather than
  rendering a button that cannot work.
- Sign-out calls `google.accounts.id.disableAutoSelect()` before clearing state,
  or One Tap signs the user straight back in.

## The month is the unit of the screen

`src/month.ts` owns month arithmetic — `currentMonth`, `addMonths`,
`monthBounds`, `formatMonthLabel`. Months are `"YYYY-MM"` strings and every
helper does string/number maths: **nothing here parses a date out of a string**,
because `new Date('2026-09-01')` is UTC midnight and slides to the previous day
west of Greenwich. Same trap `formatDate` documents; `currentMonth` reads the
user's clock for the same reason `todayIso` does.

`monthParts` and `monthOf` are the same arithmetic in component-friendly form,
and `MONTH_SHORT_NAMES` holds twelve locale abbreviations from one module-level
`Intl.DateTimeFormat` — all three exist for `MonthField`.

**Every month-and-year field is `MonthField`, never `<input type="month">`.**
That native control is only fully implemented on mobile and on desktop Chrome:
desktop Safari and Firefox draw a bare text box with no picker, showing the raw
`yyyy-mm` string beside a `type="date"` field that *does* get one. `MonthField`
is that control drawn by us — a 12-cell grid with year arrows, identical in
every browser — and it is used twice: the "Ends" field in `AddTransactionSheet`
(optional, so `clearable`, and `min`-bounded to the entry's own spending month
so the backend's "endMonth before the start month" 400 is unreachable) and
"From" in a recurring `IncomeRow` (required, unbounded). `type="date"` needs no
such treatment — every current browser gives it a real picker.

The grid is an **inline expanding panel, not a floating popover**, and that is
not a style choice: `IncomeRow` sits inside a card wrapper with
`overflow-hidden`, which clips an absolutely positioned panel at the card edge.
Inline is also the idiom `Sheet.tsx`'s comment names for anything editing
something already on screen. Dismissal is the shared `usePopoverMenu`; `viewYear`
is set from the trigger's own click handler rather than an effect keyed on
`open`, for the reason § Budgets vs List gives. Every button inside it is
`type="button"` — the field lives in `AddTransactionSheet`'s `<form>`, where a
bare button would post an incomplete entry, and a spec pins that.

`monthBounds` feeds `getTransactions(token, { from, to })`, so the fetched list
*is* the month and the header total is simply `sumMoney` over it. That stays
true only while the fetch is month-scoped — a total over a partially-fetched
list would be silently wrong.

**Sorting is client-side on purpose.** The list is already bounded to one month,
so reordering is instant, costs no round trip, and leaves the API with exactly
one canonical order (`date desc, id desc`). Amount sorts on integer cents to
match `sumMoney`, and ties break on `id` descending so rows do not shuffle
between renders. **Move sorting server-side the day a month's rows get
paginated** — at that point the client no longer holds everything it is
ordering.

## Search — List view only

A magnifier beside the sort chips swaps the whole view-toggle row for a search
field (`components/SearchField.tsx`), filtering the month's transactions by
merchant name as the user types. `src/search.ts` owns the matching;
`useDashboard` owns the query.

**Matching is tiered, not a plain filter.** `matchTier` scores a name exact
(1) → prefix (2) → a later word's prefix (3) → contains anywhere (4), and the
tiers are exclusive so a name qualifying for several appears once. Both sides
are folded — lowercased, then NFD with combining marks stripped — so `cafe`
finds `Café`. **Nothing builds a RegExp from the query**: it is user input, so
a `.` would match any character and a `(` would throw.

Four rules hold the rest together:

- **The filter reads `rows`, never `order`.** `order` is state precisely so
  that saving an edit leaves a row where it was (see § Editing a row);
  rebuilding it from the query would hand that guarantee back.
  `searchTransactions` partitions the already-ordered list into tier buckets
  and concatenates, so the ranking decides *between* tiers while the active
  sort still decides *within* one — the sort chips keep working with the field
  open. An empty query returns `rows` itself, by identity, so List view's
  rendering is untouched when nobody is searching.
- **An open search suppresses the month-change view reset.**
  `changeMonth`/`goToCurrentMonth` normally drop back to Budgets; search lives
  only in List, so the reset would close the field and discard the query the
  moment the user stepped. Keeping both is the point — stepping walks one
  merchant backwards month by month. `resetViewForMonthChange` is the one
  place that decides.
- **There is no debounce, deliberately.** One month is tens of rows, so a pass
  costs microseconds, and waiting out a timer is exactly the lag the field
  exists to avoid. Its absence looks like an omission, hence the comment in
  `search.ts`.
- **A successful add clears the search**, in the same 600ms effect that flips
  the view to List and sets `highlightedId`. A new row whose merchant does not
  answer the live query would be filtered straight back out, leaving the
  confirmation scrolling to a row that is not rendered.

**The layout is the hard part of this feature, not the matching.** The field,
its results and the keyboard have to be legible together, and this page has no
inner scroll container to pin anything against — `<main>` is a bare
`min-h-screen` and the page itself scrolls. So: the row goes `sticky top-0`
while active, `useDashboard` scrolls `#transactions-section` to the top of the
viewport when the field opens (by DOM id, same precedent as the post-add
highlight scroll), and `usePullToRefresh` adds `searching` to its `disabled`
expression — the gesture arms at `scrollY === 0`, which is exactly where the
field now sits.

Search is **scoped to the month in view**, because the client only holds one
month; the placeholder says which. A wider search needs the server, next to
the `GET /api/transactions/summary` work in the root guide.

**Deferred on purpose**: search in the Budgets view, and matching a category
name. Budget rows carry `spent` vs `limit`, and recomputing `spent` from a
search would draw a bar scored against a limit it can no longer be compared
to — so that version needs a matched-subtotal line of its own rather than a
reused row.

## Categories

`GET /api/categories` is fetched **once per session, in its own effect keyed on
the access token** — not inside `refresh()`. Categories do not change when the
month does, and folding them into the month fetch would put a third request
behind every press of the stepper.

The picker is a native `<select>`. On iOS that renders the system wheel picker,
which is both the HIG-correct control and free keyboard/VoiceOver support; the
only custom part is the chevron, because Tailwind's reset strips the platform
one. Its last option is a `+ New category…` sentinel that swaps the select for
an inline text field — Escape or an empty save cancels, and Enter is
intercepted so it saves the category rather than submitting the transaction
form it sits inside.

**This dropdown no longer dedupes, and that is deliberate.** It used to
collapse same-named categories into one option and pick a representative,
because a share returned both members' rows and each person had made their own
"Groceries". The server now merges them when the share is created
(`docs/sharing.md` § The merge), so one name is one row by the time this
renders. A duplicate arriving anyway is *shown* rather than masked — visible
and fixable beats silently hidden. The only grouping left is pre-tax vs net.

**The selected category is derived during render, not stored by an effect:** an
explicit pick wins, otherwise the most recent categorised transaction in the
fetched list, otherwise the first category alphabetically. That is why adding a
transaction does *not* reset the picker — consecutive entries are usually the
same kind of spending, and re-picking every time is the friction that stops
people logging at all.

`createCategory` is find-or-create on the server, so a name that already exists
**on the same side of the pre-tax line** comes back as itself — no duplicate
error to handle there.

**It is not error-free, though, and that line used to say it was.** A name held
by a category on the *other* side of the line is a real `409` (see
`docs/income.md`), and `CategorySelect.save()` had no `catch`: the rejection
threw straight past the draft teardown, so the name field stayed open with
nothing said and creating a category looked like it had silently done nothing.
It now renders the reason inline (`role="alert"`, the same
`bg-danger/10` + `text-danger-text` idiom as `AddIncomeSheet` and
`BudgetEditor`) and **keeps the draft open on purpose**, since the name is the
thing the user has to change. A 409 is reworded for the user; anything else
shows its message. `closeDraft()` clears the error alongside the draft so a
stale collision message cannot reappear over the next name typed.

A transaction whose `category` is `null` renders as "Uncategorised". That means
its category was deleted, never that the user skipped the field — the API
requires one on create. Such a row can be re-categorised by tapping it; see
below.

## Editing a row: the pinned order

Tapping a transaction expands it in place — there is no per-row edit icon
beyond the chevron affordance, and no detail route, because the app has no
router. The row is a real `<button>` with `aria-expanded`/`aria-controls`, so
keyboard activation comes for free; `EditPanel` renders only while open,
which is what makes Cancel and closing discard the drafts with no reset
logic. This row (`components/TransactionRow.tsx`) is shared verbatim by List
view and a budget drill-down (see Budgets below) — the two must never drift
apart, so a change to one is a change to both by construction.

**The render order is state, not derived.** `order: number[]` holds the ids and
is recomputed *only* on a fetch and on a sort press — never during render:

```
saving an edit  → setTransactions only  → the row stays exactly where it was
```

If `sorted` were still computed from `transactions` on every render, editing a
date under the date sort would re-sort the list and throw the row out from under
the finger. `refresh()` reads the active sort through `sortRef`, which
`onSortPress` keeps in step, so `sort` never becomes a dependency of the fetch —
pressing a sort chip still must not refetch.

**Nothing refetches after a write.** A save PATCHes and patches local state; a
delete DELETEs and splices. Two consequences, both accepted rather than
overlooked:

- Editing a date across a month boundary leaves the row in the month it was
  fetched for, showing its new date, while the header total still counts its
  money. September's total can therefore include a row dated August until a
  reload or a month step refetches. Rare, self-correcting, and the alternative
  is a row that vanishes mid-edit.
- Editing an amount *does* move the total, since the total is `sumMoney` over
  `transactions`.

**State updates only after the server confirms.** With no refetch to correct it,
an optimistic update that failed would leave a wrong value on screen looking
saved. On error the panel stays open with the edits intact.

Delete is a two-step inline confirm rather than `window.confirm` — a native
modal blocks the page, and it is not the iOS idiom.

## Budgets vs List — the view toggle

The section header row is `ViewControls` (`components/ViewControls.tsx`): the
toggle on the left, the active view's own controls on the right, and — while
search is open — the search field in place of both.

**That row wraps, and must.** Its widest state is List's: the three-option
toggle plus Date, Amount and the magnifier, about 460px of controls against
343px of content width on a 375px phone. Nothing in it may shrink instead —
every child is a 44px tap target with a label that has to stay readable — so
the controls drop to a second line, right-aligned with `ms-auto`, and rejoin
the toggle's line once the viewport can hold both. It shipped as one
`justify-between` line of `shrink-0` children, which put the magnifier past
the right screen edge where no phone could tap it. `ViewControls.test.tsx`
pins the rule as a class assertion, since jsdom has no layout to measure.
The row is therefore two lines tall on a phone and one when search opens; the
scroll-to-top that comes with opening the field hides the shift.

The section under the month total is one `<section>` with two views, switched
by `ViewToggle` (`components/ViewToggle.tsx`) — **Budgets is the default**;
List is the old always-visible transaction list, now opt-in. The toggle is
not persisted like theme: `useDashboard`'s `changeMonth` resets it to Budgets
on every month change, done from the stepper's own handler rather than a
`useEffect` keyed on `month` — the latter is a real `setState`-in-effect
lint trip, not just a style preference, since the reset is a response to the
event that changed the month, not a synchronization with an external system.

**Tapping a budget row drills into that category's transactions inline** —
same disclosure idiom as everything else here, no modal, no route. Only rows
with `spent > 0` are interactive (a limit with nothing spent this month has
nothing to drill into, so it stays a plain, non-tappable line); "Uncategorised"
drills in the same way, keyed by the sentinel `'uncategorised'` since it has
no real category id. Only one row's drill-down is open at a time
(`expandedCategoryId`), and three things collapse it: switching to List view,
opening a different row's drill-down, and opening the whole-section budget
editor (`onToggleBudgetEditor`) — the last because rows become input fields
while editing, so a drill-down open at the same time makes no sense. A
drill-down's own transaction list is always date-desc, no sort chips — it's
already a small, filtered subset, and List view is one tap away for anyone
who wants the full sortable list.

The section under the month total does two jobs at once: it is the per-category
breakdown of the month, and it is where limits are set.

**Pre-tax rows are excluded from every net figure, and `useDashboard` is the
one place that filter lives.** `netTransactions` and `preTaxTransactions` are
derived once; the month total, the transaction count, `spendByCategory`,
`budgetRows` and the Sankey all read from one of them, never from the raw
list. That is the whole mitigation for the flag's real cost — a flag on a
transaction means every future aggregate has to remember to filter, and the
one that forgets fails *silently*. Add an aggregate here, not against
`transactions`. (`transactionsForCategory` takes a `preTax` argument for the
same reason: a drill-down scanning the unfiltered list would show rows its own
parent row never counted.) `docs/income.md` has the reasoning.

**Spending per category is computed in the client**, by `spendByCategory` over
the month's transactions, which are already in memory — aggregating one bounded
month on the server would be a round trip for nothing. **Move it to
`GET /api/transactions/summary` the day a month's rows get paginated**, which is
the same day `sortTransactions` has to move server-side and for the same reason.
Nothing else in the code will hint at that.

The `null` key in that map is load-bearing. Spending whose category was deleted
sits outside every budget line, and it renders as an "Uncategorised" row with no
limit. Drop it and the rows visibly fail to add up to the month total.

`GET /api/budgets?month=` **does** ride along in `refresh()`, unlike categories:
the limit in force genuinely differs month to month, and in the `Promise.all` it
costs no extra latency.

### What the editor must keep true

One icon in the section header toggles the whole section into edit mode — every
category at once, rather than an edit control per row, because setting limits is
an occasional act that wants one screen. Every category gets a field including
ones with no limit, since this is the only place a budget can be added.

**It is also the only place a category can be renamed or deleted**, for the same
reason: these rows are the app's one full list of them, and a category with no
limit and no spending appears nowhere else. Each row is a leading red minus
(iOS's own list-editing affordance), a name field, and the limit field.

- **A rename is a draft like the amount is**, applied on Save, and an untouched
  or blanked one is never written — a blank name field is a mistake, not a
  request to erase the name. Renames deliberately **skip** the forward-vs-once
  sheet below: a name is not month-scoped, so no later month can inherit it or
  fail to. `onRenameCategory` also rewrites the name flattened onto each
  transaction in memory, which `serializeTransaction` put there.
- **A delete applies immediately, once confirmed** — not batched into Save. It
  removes the row being edited, so deferring it would mean carrying a tombstone
  through every draft. The confirmation is a destructive `Sheet` action sheet,
  and its wording has to stay honest about two things the API cannot soften:
  the transactions **survive** and become Uncategorised, and the limits are gone
  in **every** month, not the one on screen.
- **`onDeleteCategory` re-points that category's transactions to
  `categoryId: null` in local state**, and that is load-bearing rather than
  tidiness: `spendByCategory` keys its Uncategorised bucket on
  `categoryId === null`, so rows left pointing at a category that no longer
  exists would drop their money out of the breakdown entirely and the rows would
  visibly stop summing to the month total. Its budget rows are dropped from
  state too — the server cascaded them.

Three more rules, all of them protecting the inheritance chain:

- **An inherited limit is seeded into its field as a real value**, not a
  placeholder. It *is* the number in force and should read as one.
- **An untouched field is not written.** Re-saving an inherited amount would pin
  it to the viewed month and silently break the chain it was inheriting through
  — the row would stop tracking later edits to its source. This is the rule
  most likely to be lost in a refactor, so it is asserted by comparing cents,
  not strings.
- **Clearing a field only deletes a row set for *this* month.** Blanking an
  inherited value has nothing local to delete; the limit lives in an earlier
  month, and a blank field is not a request to erase history.

**Saving a changed limit that has a previous value asks forward-vs-once**, in
a `Sheet`-chrome action sheet styled like Calendar's own "This event / All
future events" prompt: "This month onward" is today's default insert
behavior; "Only {month}" writes a second row at next month carrying the
pre-edit value, so a one-off bump doesn't silently become the new baseline.
The choice is asked **once per Save press, for the whole batch** — not per
category — since `BudgetEditor` already saves every changed row in one action;
per-category confirmation would mean rebuilding it as row-by-row editing. The
sheet is skipped entirely when every changed field is a category's first-ever
budget (nothing to choose between — see `docs/budgets.md`'s "Only this
month" section for what "once" can't do in that case, and why).

Saving refetches budgets only — not `refresh()`, which would reshuffle the
pinned row order and collapse an open editor for a write that cannot touch a
transaction. The editor is keyed on `month`, so stepping months while it is open
re-seeds the drafts instead of carrying the old month's numbers into a new one.

**A first-run user sees a different empty state.** `hasAnyBudgets` (from
`useDashboard`, backed by `GET /api/budgets/exists`) is independent of which
month is in view — unlike `budgetRows.length === 0`, which is a normal state
for *any* month with nothing set. Only when `!hasAnyBudgets` does the section's
empty state swap its plain "No budgets set for {month}" line for a nudge plus
a button straight into the editor. This is a soft nudge, not a gate: the
dashboard renders as usual either way, and nothing blocks using the app
without ever setting a budget.

The bar is `aria-hidden`: it is a redraw of the two numbers directly above it,
so announcing it again is noise. It clamps at 100% when over budget — the "$620
over" line already says how far.

## Money Flow — the third view

`ViewToggle`'s third option, a Sankey diagram of the month's income sources
fanning into a single hub, then into spending categories and (if there's a
surplus) Savings. Like the Budgets breakdown, it's a pure client-side reshape
of data `useDashboard` already fetched for the month — `sankeyCalc.ts`'s
`buildMoneyFlowData(incomes, budgetRows, uncategorised, labelFor)` — so there
is **no new backend endpoint**, same reasoning as `spendByCategory`.

**`recharts` (`^3.11.2`) is the one chart dependency in this app**, and
`MoneyFlowChart.tsx` is the only file that imports it. `Dashboard.tsx` loads
it via `lazy(() => import('./MoneyFlowChart'))` + `Suspense` — **the first,
and so far only, use of `React.lazy` in this codebase** — specifically so
Budgets and List never pay for recharts' bundle size; `sankeyCalc.ts` itself
imports nothing from `recharts`, which is what keeps the `{nodes, links}`
data crossing that lazy boundary as a plain object. If a second lazy-loaded
view is ever added, this is the precedent to follow, not a one-off.

**Node colour is categorical identity, not budget status.** Each income
source and each category gets a distinct, stable hue from the 12-colour
`CHART_PALETTE` in `sankeyCalc.ts` (see § Chart palette above), round-robin
by position — a separate pass per side of the diagram, so income and spend
nodes are never compared to each other by colour, only within their own
side, which is where a collision would actually be confusing. This
deliberately does **not** reuse `budgetBarColorClass`'s 5-step spend
spectrum: an early version did, and once more than a couple of categories
were under budget they all rendered the same green — a Sankey's job is
telling entities apart, the Budgets view already owns the status signal.
Uncategorised stays `fill-label-tertiary` (a sentinel, not a real category —
see `budgetCalc.ts`); the hub and Savings stay `fill-success`.

**Pre-tax deductions bypass the hub, and sit above everything net.** A
`Pre-tax` source node links straight to its destination categories, skipping
the hub's column entirely — that money was earned and committed without ever
passing through take-home, so routing it through the pool everything else is
spent out of would re-merge exactly what the flag exists to separate. It
cannot hang off an income source either (those carry *net* amounts, and with
two of them nothing knows which paycheck a deduction came out of), and there
is no "Gross" node to hang it off, because gross is genuinely unknown here —
withheld tax is missing, so net + pre-tax is not it. The flow conserves
exactly and never touches the hub, so it does not worsen the imbalance below.

recharts lays the skipped column out by itself: a node with no incoming links
sits at depth 0, and `align: 'justify'` (its default) pushes any node with no
outgoing links to the last column.

Three rules this adds, each easy to break:

- **`MoneyFlowChart` passes `sort={false}`, so `sankeyCalc`'s node emission
  order *is* each column's vertical order.** That is the only lever recharts
  exposes for "pre-tax on top"; with sort on, d3 packs it wherever its
  crossing-minimisation lands. The cost is that the net side loses that
  minimisation too — acceptable because both columns are already emitted in a
  deliberate order (spend-descending, income in fetch order). Read the
  ordering comment in `sankeyCalc.ts` before reordering anything there.
- **Pre-tax destinations share one palette counter with the net spend
  categories**, unlike the income-vs-spend split above — they land in the
  *same* terminal column, so giving each its own pass from the top put
  "Pre-tax Retirement" and the largest spend category in identical red side by
  side. The `Pre-tax` node itself takes a fixed `fill-label-secondary`: like
  the hub, it is structure, not one of the entities the palette tells apart.
- **The hub is conditional.** A month with deductions and nothing else has
  nothing flowing into or out of one, and an empty hub lays out as a dangling
  zero-value node. `Savings` is net income minus *net* spend only — a 401k is
  savings in life, but it is already its own terminal flow, and counting it
  twice would show the same money twice.

**Known v1 limitation**: if spend exceeds income, the category links simply
sum to more than the hub's inflow — recharts/d3-sankey lays out whatever
values it's given and does not enforce flow conservation. There is no
"overspent" node for the deficit; the Budgets view's "$X over" per category
already carries that number.

Three more small rules, each avoiding a dangling or ambiguous node:
- No income this month → the hub is labelled "Spending" instead of "Income"
  rather than being a zero-value node with nothing feeding it.
- Nothing at all this month (`totalIncomeCents === 0 && totalSpendCents ===
  0`) → `Dashboard.tsx` renders the same empty-state text pattern used
  elsewhere, and never mounts the chart (an empty Sankey has nothing to lay
  out).
- More than 12 categories or income sources active in one month → the
  palette wraps and two entries share a hue. Not solved; Apple's own system
  colours top out at 12 too.

**Each node's amount is a second line under its name**, not just a tooltip —
`MoneyFlowChart.tsx`'s `FlowNode` draws it in `fill-label-secondary`
directly below the name, same position (left of terminal nodes, right of
everything else) rather than inside the coloured bar: text rotated into a
thin bar was tried and is hard to read, which is why this is two ordinary
horizontal lines next to the bar instead. Skipped (name only, no second
line) when the bar's own height drops below ~24px — `nodePadding` is a flat
gap regardless of how many nodes share a column, so a sliver that thin has
no real room for a second line without crowding the next node's label.

**Sizing is viewport-relative, not a flat 360×(margin 120) like v1 shipped
with.** The chart's wrapping div is `h-[min(70vh,640px)]` (floored at
`min-h-[360px]`) instead of a fixed pixel height, and the left/right margins
reserved for name labels scale off the container's own measured width (via
a `ResizeObserver`, clamped 56–120px) instead of a flat 120px that was tuned
for desktop and, measured against a phone's width instead, ate most of the
screen.

**On desktop, the Money Flow panel breaks out of the dashboard's `max-w-xl`
column**, up to `max-w-5xl`, rendered in `Dashboard.tsx` as a sibling of that
column rather than nested inside it — the header and `ViewToggle` row stay
narrow, only the diagram widens. Budgets and List deliberately stay inside
`max-w-xl`; a Sankey is the one view that benefits from the extra width to
spread its columns out.

## The Pre-tax card

Money committed out of *gross* pay — a 401k, an HSA — sits in its own
tap-to-expand card below the Income card, never as a row inside it: the
Income figure is **net** and never contained this money. Hidden entirely at
zero, unlike Income which always renders, because a household with no
deductions should never meet the concept.

Expanded, it is a per-category breakdown reusing `BudgetRow` (with
`limitNote={null}` — a pre-tax category *cannot* take a limit, so the default
"No limit set" would offer something that is not on the table) drilling down
into `TransactionRow`, so editing, deleting and the recurring-scope choice all
work here with no code of their own. Its Uncategorised bucket is load-bearing
for the reason `budgetCalc.ts` documents, inverted: a pre-tax row whose
category was deleted keeps its flag but loses its id, and dropping it would
make these rows stop summing to the card's own figure.

**The Budgets breakdown stays net-only** — this card *is* the pre-tax group,
and a second marked group among the budget rows would say the same thing
twice.

Two more touchpoints:

- **`AddTransactionSheet` has a "Pre-tax" checkbox**, default off, directly
  under the category select it narrows. A checkbox rather than a second
  segmented control, since the sheet already carries One-time/Recurring and
  this is a binary most entries never touch. Checking it swaps
  `addCategoryOptions` to the pre-tax side; with none yet the only option left
  is `+ New category…`, which is the correct first-run path. Every branch of
  `selectedCategory` checks against that filtered list rather than
  `categories`, which is what makes toggling the box self-correcting with no
  effect watching for it.
- **`CategorySelect` groups pre-tax options separately, but only when handed
  both sides** — the add form hands over one at a time, so the label would be
  noise there; an edit panel hands over everything, and there it is the only
  thing telling the user which side re-filing a row would move it to. Its
  merge-by-name key includes `preTax`: within one user the two sides can never
  share a name (the API 409s), but across a share they can, and merging those
  would file money on the wrong side.
- **`TransactionRow` carries a `· Pre-tax` caption** beside `· Receipt` and
  `· Recurring`. A row the month total excludes has to say so on its face.

## Account menu

The header's top-right corner is a single 44×44 initials avatar
(`AccountMenu`), replacing what used to be a bare name-text-plus-"Sign out"
button. It opens a popover that does four jobs: identity, appearance, Share,
and sign-out.

**Share is the one row that opens a screen**, `SharePage` — a full-screen
`Sheet`, not a route, since there is no router here. It holds the whole story
of sharing in one place: with an active share, who it is with, which budgets
are shown, and a way to leave; without one, both halves of starting one —
generate an 8-digit code to hand over, or enter a code somebody handed you.
Redeeming is what creates the share.

**There is nothing to configure on an active share**, which is a deliberate
reduction. This screen used to carry a three-way **You | Partner | Both** pick
for whose categories and budgets were shown, backed by `Share.budgetOwnerUserId`
and `Share.showBothBudgets`. Both columns are gone: a share has one merged set
of categories that both members edit. Deleted along with them —
`categoryOwners.ts` and its `labelFor`/`budgetOwnerId` context, the
`readOnlyCategories` half of `BudgetEditor`, and `CategorySelect`'s
merge-by-name pass. `docs/sharing.md` § The merge has the argument.

**Joining is now two steps: preview, then confirm.** Redeeming rewrites data —
same-named categories collapse into the sender's and the caller's limits on
them are discarded — so submitting a code calls `previewShare` and renders what
would happen (merged / limits replaced / kept) before `onJoinWithCode` runs.
Three details worth keeping:

- The panel is an **inline step in the same card**, not a second `Sheet`.
  Stacking overlays is not the idiom anywhere in this app, and this is a step
  in a flow the user is already inside.
- The confirmation holds the **code it was fetched for**, not the live input,
  so Confirm cannot redeem something the summary was not about.
- The limits section renders the actual numbers (`$300.00 → $400.00`, or
  `→ no limit`). "Your limits change" without them is not informed consent, and
  it is the one genuinely lossy part of joining.

Previewing does **not** consume the code, so backing out costs nothing — but it
does spend a rate-limit attempt, because the server mounts preview and redeem
on one limiter instance on purpose (`docs/sharing.md`).

Two things in there are deliberate and will look like oversights. The code's
expiry renders as an **absolute wall-clock time, never a countdown** — `Sheet`
stays mounted while closed, so a countdown needs a timer and would still be
read stale. And the invite is **refetched when the sheet opens** rather than
once per session like every other resource in `useDashboard`, because it is
the only thing in the app that dies on a clock. `docs/sharing.md` has the rest.

**"Account setting" is a read-only header inside the popover, not a screen.**
There is no router in this app — same reason the transaction edit panel is an
in-place disclosure rather than a detail route — so the menu's top rows just
show the signed-in name and email from data already in `Session`. Nothing
navigates.

**Appearance is a two-item `role="menuitemradio"` group** (Light / Dark, no
"System" — see § Two themes above for why), backed by `src/theme.ts`. Picking
an option calls `applyThemePreference` and does **not** close the menu, matching
how iOS keeps an inline radio group open
after a tap; only Sign out or a dismissal closes it.

**Dismissal is outside-click plus Escape**, both wired as `document` listeners
that exist only while `open` is true — the same "no listener while closed"
shape used everywhere else conditional effects appear in this file. Escape
returns focus to the trigger button rather than dropping it. The panel itself
renders only while open, so — like `EditPanel` and `BudgetEditor` — there is no
reset logic to write; closing it discards nothing because there's no draft
state to discard. That open/dismiss shape is `usePopoverMenu`, a small hook
factored out once `AddTransactionMenu` (below) needed the identical behaviour
— write a third popover against the hook, not by copying a component's
`useEffect`.

## App title and adding a transaction

The header's top row is `Piggy Tracking` on the left at `text-headline`
(17pt semibold — Apple's own compact nav-bar title size) paired with
`AccountMenu` on the right. It sits a full weight class below the Large Title
used for the month name just underneath, on purpose: the brand mark is a
quiet anchor, not competition for "the user's numbers are the loudest thing
on screen."

**A pull-to-refresh gesture sits right under that title row**, the standard
iOS answer to "nothing refetches after a write" (see the no-refetch rules
throughout this file): `usePullToRefresh` listens on `window`, not an inner
scroll container — the dashboard has none, `<main>` is a bare
`min-h-screen` and the page itself scrolls. It only arms at
`window.scrollY === 0` and is disabled whenever any `Sheet` is open, since a
drag behind one is aimed at the sheet. `PullToRefreshBanner` renders the
reload icon tracking the drag, spinning while `refresh()` (now exported
from `useDashboard` and returning a `boolean`) is in flight, swapping to a
green "Reloaded" pill on success — `false` (a genuine fetch failure) skips
the sticker, since the existing `error`/`ErrorNotice` banner already
surfaces that. `overscroll-behavior-y: contain` on `html`/`body` in
`index.css` stops Safari's native rubber-band from fighting the custom pull
visual.

**`AddTransactionMenu` sits immediately beside the month total**, not inside
the transaction list further down — it's the one action the dashboard exists
to support, so it doesn't wait behind a scroll. It's a `usePopoverMenu`
popover, same shape as `AccountMenu`, listing all three ways a transaction can
get into the app even though only one is built:

- **Add manually** — opens the entry form (see below).
- **Scan a receipt** / **Upload a receipt** — real `role="menuitem"` rows with
  a "Soon" tag, not hidden and not real `<button disabled>` elements. A
  disabled control is skipped by VoiceOver's rotor as if it weren't there,
  which would silently drop the "Soon" label along with it; `aria-disabled`
  keeps the row announced without making it actionable. Naming the other two
  methods up front, rather than shipping a plain "+" that would have to grow
  a menu later, is deliberate — it's the honest shape of the feature.

**The entry form (`AddTransactionSheet`) rises in a bottom sheet
(`components/Sheet.tsx`), not an inline disclosure.** This is the one
exception to "disclosure, not a modal": `EditPanel` and `BudgetEditor` edit
something already on screen, so a disclosure opening right under the tapped
row is the correct place for it to appear. Adding a transaction isn't tied to
any row — it's a global action launched from the header — so on a month with
enough budget rows to push the trigger off screen, an inline disclosure
appended after the whole section would open somewhere the user isn't looking.
`Sheet` is the app's one true overlay primitive, kept generic (scrim + a
slide-up panel, no form-specific logic) so a later Scan/Upload flow can reuse
it without copying the chrome. No focus trap: same "closes on outside
click/Escape, doesn't fight the browser's own tab order" shape the popover
menus already use.

**`Sheet` stays mounted while closed**, parked at `translate-y-full` behind a
transparent scrim, and that is what gives it a real dismissal — a sheet that
returns `null` when closed cannot animate *out*, because the element it would
animate is already gone. Staying mounted also makes both directions pure CSS off
one class: no `requestAnimationFrame`, no timers, and no state in the component
at all. Two things make it safe and must not be dropped: **`inert` while
closed**, which takes the whole subtree out of the a11y tree and out of the tab
order so an off-screen form can't be read out or tabbed into, and
**`pointer-events-none`**, which matters most under `prefers-reduced-motion` —
`index.css` collapses every transition to 0.01ms there, and an invisible scrim
that still ate taps would be worse than no animation at all.

**The Add button must never be live when the form cannot be submitted.**
`useDashboard`'s `canAdd` is the single expression for that, read both by
`onSubmit`'s guard and by the button's `disabled` — and it exists because the
two were once separate: the guard returned early on an incomplete form while
the button stayed enabled, so a tap did nothing and reported nothing. The
state a user actually reaches this way is the pre-tax one — checking Pre-tax
narrows `addCategoryOptions` to a side they may have no category on, which
drops `selectedCategory` to `null`. Refusing is right; being silent was the
bug. An empty picker also renders a line naming the missing side, because a
greyed-out button on its own reads as a fault rather than as a prerequisite.
`canAdd` has to be declared *below* `selectedCategory`, which it reads;
`onSubmit` is hoisted and only reads it on an event, so the order costs
nothing there.

The button therefore carries **two distinct disabled states, and they must
stay distinguishable**: an in-flight write keeps it at full strength reading
"Adding…" (the dimming is on the inner span), while an incomplete form dims
the button itself to `opacity-40`. Collapsing the two would make a normal
save look broken. That is why the dimming is applied conditionally on the
button rather than through a `disabled:` variant.

**Submitting confirms in a centered overlay, not the button.** `useDashboard`'s
`addStatus` (`idle` → `saving` → `saved`) still disables the Add button
through both busy states — still what stops a double tap entering the same
spending twice — but the confirmation itself is `AddStatusOverlay`, a
fixed, `backdrop-blur`-ed card centered over the whole page, at a higher
`z-index` than `Sheet`'s. **The sheet does not close on submit** — it stays
open and blurred underneath the overlay through `'saving'` and `'saved'`,
closing only when the overlay's hold ends (~600ms, the same
`clearTimeout`-cleaned effect that used to just dismiss the sheet). That is
what keeps the failure path untouched: a thrown `createTransaction` still
just sets `addStatus` back to `'idle'` with no sheet-close call, so the
overlay vanishes and the sheet is exactly as it was, draft intact, inline
error visible — closing the sheet up front would have needed a new way to
resurface that. On success the same effect also flips `view` to `'list'`
(if it wasn't already) and leaves `highlightedId` set, which a second effect
turns into `scrollIntoView({ block: 'center' })` plus a ~1.2s `bg-success/15`
fade on the new row, looked up by the DOM id every `TransactionRow` now
carries (`txn-row-{id}`) rather than a ref map, since the row is shared by
List view and a budget drill-down and only one of those is ever mounted.
Closing on success is still a **reversal** of this app's earlier "stay open
for the next entry" behaviour, and it still costs less than it looks: the
drafts and the category live in `useDashboard`, not in the sheet, so
reopening starts where the last entry left off (see § Categories) — one
extra tap, not a lost flow. The rest of the form is unchanged: same fields,
same close (×) button, same `merchantInputRef` + `requestAnimationFrame`
autofocus.

**`AddTransactionMenu`'s trigger is solid (`bg-accent`), not tinted.** Every
other icon-only action on the dashboard (`SlidersIcon` for the budget editor,
inactive `SortChip`s) uses the `bg-accent/12` tint reserved for secondary
actions; the "+" is the one primary action the screen exists to support, so
it keeps the filled-pill treatment `EditPanel`'s Save button and the form's
own Add button already use, rather than sharing a visual weight with
secondary controls.

## Recurring transactions

A transaction can be marked recurring at creation (rent, a subscription, a
loan payment) and, unlike income, given an end date. Full design record —
including why this isn't Income's shape despite looking similar —
is `docs/recurring-transactions.md`; this section is the two UI touchpoints.

**`AddTransactionSheet` gains a One-time/Recurring segmented toggle**, the
same component shape `AddIncomeSheet`'s already uses, but defaulting to
**One-time** — the opposite call from Income, where most households'
income actually is recurring. Recurring reveals an optional `MonthField`
"Ends" field (see § The month is the unit of the screen); Income's
equivalent never takes one at creation, only via a later edit, because a
lease or a financed purchase usually has a known end date up front where an
income source usually doesn't. Submitting branches to `createRecurringTransaction`, which
returns `{ series, transaction }` rather than a bare transaction — the
highlight-and-scroll behaviour in § App title needs the **occurrence's**
id, never the series'.

**`EditPanel` intercepts Save on a row with `recurringTransactionId` set.**
A merchant/amount/category change (not a date-only one — editing one
occurrence's date is inherently "just this one") swaps the Save/Cancel
footer for an inline two-button choice, "Just this month" vs. "This and
future months", the same disclosure-not-modal idiom Delete's "Confirm
delete?" already uses. "Just this month" is the pre-existing, unchanged
single-row `PATCH /api/transactions/:id` — it needed no new code at all,
because the backend's generation sweep never overwrites a row that already
exists. "This and future months" calls the new
`updateRecurringTransactionForward`, then locally rebuilds the shown
transaction from the same draft fields rather than a second round trip,
since the route's response is the series, not the transaction. A separate,
always-visible **"Stop recurring"** action — deliberately not folded into
Delete, so ending a series and deleting one occurrence are never
conflated — calls `endRecurringTransaction` with this occurrence's own
month.

A `· Recurring` caption suffix on `TransactionRow`, next to the existing
`· Receipt` one, is the only always-visible sign a row belongs to a series.

## File structure

`src/App.tsx` is just the session state machine now (`restoring` →
`anonymous` | `authenticated`) — everything Dashboard-shaped lives elsewhere:

```
src/
  App.tsx, SignIn.tsx          # session machine, sign-in screen
  api.ts, format.ts, month.ts, theme.ts, google.ts, sort.ts, search.ts,
  budgetCalc.ts, sankeyCalc.ts, ui.ts
  hooks/
    usePopoverMenu.ts          # open + outside-click/Escape dismissal, shared
    useDashboard.ts            # all of Dashboard's state, effects, and derived
                                # data — the requestId/sortRef guards live here
  components/
    Dashboard.tsx               # rendering only; calls useDashboard()
    AccountMenu.tsx, AddTransactionMenu.tsx, AddTransactionSheet.tsx,
    BudgetEditor.tsx, BudgetRow.tsx, CategorySelect.tsx, EditPanel.tsx,
    ErrorNotice.tsx, MoneyFlowChart.tsx, MonthField.tsx, SearchField.tsx,
    Sheet.tsx, SortChip.tsx, StepButton.tsx, TransactionRow.tsx,
    ViewControls.tsx, ViewToggle.tsx, icons.tsx
```

This split happened after the code had grown to one 1,390-line `App.tsx`
holding everything — the doc-comment history in git explains individual
pieces if a comment ever seems to be answering a question the surrounding
code doesn't ask. Keep new Dashboard-area UI in `components/`, cross-cutting
non-JSX logic in a root-level module (as `sort.ts`/`budgetCalc.ts` are), and
new Dashboard state/effects in `useDashboard.ts` rather than back in a
component body.

## App.tsx is a smoke screen, not the product

`src/App.tsx` plus `components/Dashboard.tsx` exist to prove the frontend →
backend → database path works end to end — sign in, list a month of your own
transactions, add one, edit or delete one, set a category budget, switch
appearance, sign out. `Dashboard.tsx` is placeholder UI and is meant to be
replaced; the session machinery in `App.tsx` around it is not. Its styling,
however, **is** the design language above — `Dashboard.tsx` and `SignIn.tsx`
are the reference for how the tokens, the grouped list and the 44px controls
are meant to be used, so extend that rather than starting a new visual idiom.
The seeded demo user cannot be logged into, because its `googleId` is a
made-up string rather than a real Google `sub`.

## Testing

`npm test` is **vitest + jsdom + Testing Library**, added when two silent-failure
bugs shipped at once (see § Categories' 409 note and § App title's `canAdd`
paragraph). Before that this directory had oxlint only, and neither bug was
catchable by a linter or by `tsc` — both were live code paths that did nothing.

Mirrors `backend/CLAUDE.md` § Testing deliberately: same runner, same vitest
major (`^5`), specs colocated as `*.test.ts`/`*.test.tsx` next to the code, and
the same **two-tsconfig split**. `tsconfig.app.json` *excludes* the specs so
`tsc -b` (and therefore `npm run build`) stays production-only; `tsconfig.test.json`
adds them back with vitest's globals. So **`npm run build` does not typecheck the
specs — `npm run typecheck` runs both**, exactly as the backend does.

- `vitest.config.ts` is separate from `vite.config.ts` on purpose: a jsdom run
  should not load the PWA plugin or the production `base`. Only the React
  plugin is needed, for JSX.
- `src/test/setup.ts` registers `@testing-library/jest-dom/vitest` and an
  `afterEach(cleanup)`. Without the cleanup a previous spec's DOM stays mounted
  and `getByRole` starts matching two nodes.
- `src/test/factories.ts` builds API-shaped fixtures (`aCategory`). Use it
  rather than object literals — `Category` gained a required `createdAt` while
  these specs were being written, and a factory makes that one edit, not six.
- **Assert on what the user can see** — roles, labels, visible text — not on
  internal state. The sheet spec checks that the button is *disabled* and that
  `onSubmit` is never reached, which is the actual contract; a spec asserting
  `canSubmit === false` would have passed against the broken build.
- A spec for a hook (`useDashboard.canAdd.test.ts`) stubs the whole `../api`
  module. `useDashboard` fires eight requests on mount, none of them relevant
  to a derived boolean.
- `search.test.ts` pins the tier order itself — including the two cases that
  look like over-testing and are not: that regex metacharacters stay literal,
  and that **the incoming order survives inside a tier**, which is the whole
  mechanism by which the sort chips keep working while the field is open. It
  was checked against a naive `includes` filter with the tiers removed: 13 of
  35 failed.
- `SharePage.test.tsx` covers the preview-then-confirm join flow: that
  submitting a code previews rather than joins, that the limits being replaced
  are rendered with their actual numbers, that confirming redeems the
  *previewed* code, and that an active share offers nothing to configure.
  `test/factories.ts` gained `aShare` and `aSharePreview` alongside
  `aCategory`.

**The bar: a new spec must fail against the unfixed code.** Both of these were
checked that way — reverting the source and leaving the specs in place failed
17 of 22, with only the happy-path baselines still green. A spec that passes
either way documents behaviour but pins nothing.

## Toolchain notes

- The linter is **oxlint**, not ESLint (`.oxlintrc.json`). It lints only; there
  is no formatter, so match surrounding style by hand — single quotes, no
  semicolons, 2-space indent. It is a linter, **not** the test runner — see
  Testing below.
- `npm run lint` exits 0 but has **one known standing warning**:
  `react(set-state-in-effect)` on the mount-time fetch in `hooks/useDashboard.ts`.
  It is expected — you did not introduce it. Any *other* diagnostic is yours to fix.
- `tsconfig.json` is a solution file with project references to
  `tsconfig.app.json` (browser code) and `tsconfig.node.json` (Vite config).
  Compiler options go in the referenced file, not the root one. `npm run build`
  runs `tsc -b`, so a type error fails the build.
- TypeScript is on the `~6.0.x` line and React on 19 — check the version before
  trusting older API guidance.
