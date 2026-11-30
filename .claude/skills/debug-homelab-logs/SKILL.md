---
name: debug-homelab-logs
description: Pull piggy-backend production logs from the homelab server for a time window, find a user's or an error's lines without scanning file-by-file, decide bug vs. working-as-designed, and for a real bug draft a fix/test and hand back a PR compare URL.
---

# Debug homelab logs

Use this when the user wants to investigate production behavior on the
homelab server — "user X hit an error around 3pm", "check why this
transaction looks wrong", etc.

This skill never has the remote log path hardcoded; it discovers it live
each run, since that detail is owned by the separate ops repo, not this one.
It never calls `gh` and never opens a PR itself — see Step 7.

## Inputs

Needs, from the invocation or the user:
- a time window — a point or a range, in **NYC local time**
- an identity hint (`email` or `userId`) and/or an error-text string to
  search for

If either is missing, ask once before proceeding. Do not guess a time
window or an identity.

## Step 1 — SSH reachability

```
ssh homelab-remote true
```

If this fails or hangs (bad auth, no cached key/agent), tell the user:
"SSH to `homelab-remote` isn't authenticated — run `ssh homelab-remote`
yourself first, then ask me again." Stop. Do not attempt to supply
credentials or passphrases yourself.

## Step 2 — find where logs actually live, this run

```
ssh homelab-remote docker ps --format '{{.Names}}'
```

Pick the container whose name contains `backend`. Then:

```
ssh homelab-remote docker inspect <container> --format '{{json .Mounts}}'
```

Find the mount with `"Destination": "/app/logs"`:
- `"Type": "bind"` → `Source` is a real host directory. List/fetch it
  directly over SSH (`ls`, `rsync`).
- `"Type": "volume"` → there's no host path. Read files via
  `ssh homelab-remote docker exec <container> cat /app/logs/<file>`
  instead of touching the host filesystem.

Do not assume which one prod uses — detect it every run.

## Step 3 — pick candidate files

List filenames at the discovered location (bind: `ssh homelab-remote ls
<hostpath>`; volume: `ssh homelab-remote docker exec <container> ls
/app/logs`).

Convert the user's NYC window to UTC. Parse each filename against:

```
piggy-backend_(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(?:-\d+)?\.log
```

(same pattern the app's own retention sweep uses in
`backend/src/logging/logger.ts`) to get that file's UTC start timestamp. A
file's coverage runs from its own timestamp to the next file's timestamp
(sort by timestamp to find "next"). Select every file whose coverage
overlaps the requested window. Always include `piggy-backend_current.log`
when the window reaches "now" or very recent time — it has no timestamp in
its name because it's still being written.

## Step 4 — fetch into a local cache inside this repo

Destination: `backend/logs/remote/<utc-start>_<utc-end>/` (create it).
This is already covered by the repo's `backend/logs/` `.gitignore` rule —
do not pick a different location, since these files carry real user emails
and must never risk being committed.

- Bind mount: `rsync -az homelab-remote:<hostpath>/<file> <dest>/` per
  selected filename.
- Named volume: `ssh homelab-remote docker exec <container> cat
  /app/logs/<file> > <dest>/<file>` per selected filename.

Tell the user the local path once this completes.

## Step 5 — targeted search

Lines are structured JSON (pino) — filter on exact fields with `jq`, not
substring `grep`, to avoid false hits where a value appears inside an
unrelated field:

```
jq -c --arg e "$EMAIL" 'select(.email == $e)' <dest>/*.log
jq -c --argjson u "$USER_ID" 'select(.userId == $u)' <dest>/*.log
```

For error text, `grep -il` the fetched files first to shortlist, then parse
each hit as JSON to read `level`, `err.stack`, and `traceId`. Escape any
regex metacharacters in user-supplied error text before using it as a
pattern.

Once any matching line is found, pull **every** line sharing its `traceId`
from the same files:

```
jq -c --arg t "$TRACE_ID" 'select(.traceId == $t)' <dest>/*.log
```

This reconstructs the whole request (the pino-http access-log line plus any
error lines), not just the one line that matched.

## Step 6 — classify: bug or working-as-designed (WAD)

Read the reconstructed request — route, status, stack if present — against:
- the actual route/handler code for that path
- this repo's documented product decisions: root `CLAUDE.md`'s product-shape
  section, and whichever of `docs/budgets.md`, `docs/income.md`,
  `docs/sharing.md`, `docs/recurring-transactions.md` is relevant

A result that looks wrong but matches a documented, deliberate rule is WAD,
not a bug — e.g. a transaction with `categoryId: null` is documented in
`docs/budgets.md` as "its category was deleted," not a data-loss bug.

- **WAD**: explain why in plain terms, citing the specific rule/doc. Stop —
  no code changes.
- **Bug**: continue to Step 7.
- **Genuinely ambiguous** even after reading the relevant code/docs: say so
  and ask the user rather than guessing.

## Step 7 — fix + test, only for a confirmed bug

1. New branch off `main`: `fix/<short-slug>`.
2. Make the minimal fix at the root cause.
3. Check whether a test runner exists yet: `backend/package.json`
   `scripts.test`, or a `vitest`/`node:test` dependency.
   - **Exists**: follow its existing conventions and add a regression test
     for this exact fix.
   - **Doesn't exist yet**: skip the test step and say so explicitly — do
     not invent or bootstrap a test framework as part of a bug fix.
4. Verify: `cd backend && npx tsc --noEmit` at minimum, plus the test
   command if one exists.
5. Stage the specific files touched (`git add <files>`, never `-A`), one
   new commit (never amend) — this repo's standing git protocol.
6. Show the user a short summary — branch name, files touched, commit
   message — before pushing. The user is attending the session live; this
   is a visible checkpoint, not a blocking prompt.
7. Push the branch, then hand the user the compare URL to open the PR
   themselves:
   ```
   https://github.com/vphatfla/piggy-tracking/compare/main...fix/<short-slug>?expand=1
   ```
   Never call `gh`. Never open or merge the PR. That step is the user's.
