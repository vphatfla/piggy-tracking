-- Read-only preflight for the 20261213170000_merge_household_categories migration.
--
-- Shows exactly what that migration would merge, and what limits it would
-- discard, BEFORE it runs. Pure SELECTs: it writes nothing and is safe against
-- a live database.
--
-- **Only valid BEFORE the migration is applied.** It reads
-- `Share."budgetOwnerUserId"`, which the migration drops, so afterwards it
-- fails with `column does not exist` — that error is itself a reliable signal
-- that the migration has already run.
--
-- On the homelab, matching the deploy script's own db_sql idiom so no secret
-- reaches the command line:
--
--   docker exec -i piggy-tracking-db-1 \
--     sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -q' < docs/merge-preflight.sql
--
-- Section 2 is the one to actually read: it is the only irreversible part of
-- the migration. A blank `winning_limit` there is the worst case — the
-- household loses that cap entirely, because the surviving category has no
-- limit of its own for that month. Re-enter any of those by hand afterwards.
--
-- Section 5's totals are worth keeping: `total_cents` and `uncategorised` must
-- be identical after the deploy. The deploy script's own row-count check will
-- separately warn that `Category` shrank, which is the merge working.

\echo '== 1. Categories that will merge (loser folds into winner; winner = current budget owner)'
SELECT s.id AS share,
       winner."userId" AS winner_user, winner.name AS winner_name,
       loser."userId"  AS loser_user,  loser.name  AS loser_name,
       loser."preTax"  AS pre_tax,
       (SELECT count(*) FROM "Transaction" t WHERE t."categoryId" = loser.id) AS txns_moved,
       (SELECT count(*) FROM "RecurringTransaction" r WHERE r."categoryId" = loser.id) AS series_moved,
       (SELECT count(*) FROM "Budget" b WHERE b."categoryId" = loser.id) AS limits_dropped
FROM "Share" s
JOIN "Category" winner ON winner."userId" = s."budgetOwnerUserId"
JOIN "Category" loser
  ON loser."userId" = CASE WHEN s."budgetOwnerUserId" = s."userLoId" THEN s."userHiId" ELSE s."userLoId" END
 AND lower(loser.name) = lower(winner.name)
 AND loser."preTax" = winner."preTax"
ORDER BY s.id, winner.name;

\echo ''
\echo '== 2. THE DATA LOSS: limits being discarded, beside the winner limit for the same month'
SELECT winner.name AS category, lb.month,
       lb.amount AS losing_limit,
       (SELECT wb.amount FROM "Budget" wb WHERE wb."categoryId" = winner.id AND wb.month = lb.month) AS winning_limit
FROM "Share" s
JOIN "Category" winner ON winner."userId" = s."budgetOwnerUserId"
JOIN "Category" loser
  ON loser."userId" = CASE WHEN s."budgetOwnerUserId" = s."userLoId" THEN s."userHiId" ELSE s."userLoId" END
 AND lower(loser.name) = lower(winner.name)
 AND loser."preTax" = winner."preTax"
JOIN "Budget" lb ON lb."categoryId" = loser.id
ORDER BY winner.name, lb.month;

\echo ''
\echo '== 3. Pre-tax near-misses: same name, OPPOSITE side. These are NOT merged (by design)'
SELECT s.id AS share, a.name, a."userId" AS user_a, a."preTax" AS pre_tax_a, b."userId" AS user_b, b."preTax" AS pre_tax_b
FROM "Share" s
JOIN "Category" a ON a."userId" IN (s."userLoId", s."userHiId")
JOIN "Category" b ON b."userId" IN (s."userLoId", s."userHiId")
 AND b."userId" <> a."userId" AND lower(b.name) = lower(a.name) AND b."preTax" <> a."preTax"
WHERE a."userId" = s."budgetOwnerUserId"
ORDER BY s.id, a.name;

\echo ''
\echo '== 4. Budget rows whose userId does not match their category owner (expect 0)'
SELECT b.id, b."userId" AS budget_user, c."userId" AS category_user, c.name
FROM "Budget" b JOIN "Category" c ON c.id = b."categoryId"
WHERE b."userId" <> c."userId";

\echo ''
\echo '== 5. Totals to compare after the deploy'
SELECT (SELECT count(*) FROM "Category") AS categories,
       (SELECT count(*) FROM "Budget")   AS budgets,
       (SELECT count(*) FROM "Transaction") AS transactions,
       (SELECT sum(round(amount*100)) FROM "Transaction") AS total_cents,
       (SELECT count(*) FROM "Transaction" WHERE "categoryId" IS NULL) AS uncategorised;
