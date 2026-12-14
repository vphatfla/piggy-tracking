-- Merge each existing household's duplicate categories, then remove the
-- budget-owner concept entirely.
--
-- Hand-written, and the ORDER IS LOAD-BEARING: the data step below reads
-- "budgetOwnerUserId" to decide which side of a duplicate pair wins, so it has
-- to run before the column is dropped. Prisma's generated diff would drop the
-- columns first and leave every household with two of every category.
--
-- Choosing the current budget owner as the winner is also what makes this
-- migration behaviour-preserving: that member's categories and limits are
-- already the canonical set both members see today, so nobody's dashboard
-- changes on deploy.
--
-- Every statement tolerates zero rows — this replays against the empty `test`
-- schema on every `npm test` (see src/test/globalSetup.ts).
--
-- **Wrapped in an explicit transaction, and that is load-bearing.** Prisma does
-- NOT run a migration file in one: verified by applying a migration that
-- mutates a row and then fails, against a scratch schema — the mutation
-- survived. Without BEGIN/COMMIT a failure between the re-point below and the
-- delete after it would leave a half-merged household *and* a backend that
-- refuses to start (P3009), with a restore from backup as the only way back.
-- With it, the same failure rolls every change back and Prisma still records
-- the migration as failed, so the deploy stops loudly instead of silently
-- marking it applied. Both halves of that were checked.

BEGIN;

-- 1. Pair each losing category with the winning one it merges into. A pair is
--    the same (lower(name), preTax) held by both members of one share.
--    preTax is part of the key, never just the name: one member's net
--    "Retirement" and the other's pre-tax one are different money and merging
--    them would file it on the wrong side of the take-home line.
--    DISTINCT ON guards the case where the winning side holds two rows that
--    differ only in case ("Groceries" and "groceries"). The API forbids that
--    per user, but the index is byte-exact, so the query must not fan out.
CREATE TEMPORARY TABLE "_category_merge" AS
SELECT DISTINCT ON (loser.id) loser.id AS loser_id, winner.id AS winner_id
FROM "Share" s
JOIN "Category" winner
  ON winner."userId" = s."budgetOwnerUserId"
JOIN "Category" loser
  ON loser."userId" = CASE
       WHEN s."budgetOwnerUserId" = s."userLoId" THEN s."userHiId"
       ELSE s."userLoId"
     END
 AND lower(loser.name) = lower(winner.name)
 AND loser."preTax" = winner."preTax"
ORDER BY loser.id, winner.id;

-- 2. Re-point the loser's spending onto the winner. This MUST happen before
--    the delete in step 4: Transaction.categoryId and
--    RecurringTransaction.categoryId are ON DELETE SET NULL, so deleting first
--    would blank the very rows being moved and drop their money into
--    "Uncategorised".
UPDATE "Transaction" t
SET "categoryId" = m.winner_id
FROM "_category_merge" m
WHERE t."categoryId" = m.loser_id;

UPDATE "RecurringTransaction" r
SET "categoryId" = m.winner_id
FROM "_category_merge" m
WHERE r."categoryId" = m.loser_id;

-- 3. The winner's limits win, per the product decision. The loser's Budget
--    rows are not re-pointed — they are discarded with the category in step 4,
--    via ON DELETE CASCADE. That is deliberate and it is also what keeps this
--    migration simple: nothing ever writes two budget rows for one category,
--    so the new unique index in step 5 cannot be violated by the merge itself.

-- 4. Drop the losing labels. Their spending already lives on the winner.
DELETE FROM "Category" c
USING "_category_merge" m
WHERE c.id = m.loser_id;

-- 5. One limit per category per month, as a database fact rather than a
--    convention. The old triple admitted one row per member for the same
--    category-month once either member could write a limit.
--
--    The DELETE is belt-and-braces: today every Budget row's "userId" equals
--    its category's owner (PUT /api/budgets resolves the category under that
--    same id), so no collision should exist. If one somehow does, keep the
--    lowest id rather than failing the deploy.
DELETE FROM "Budget" b
WHERE b.id NOT IN (
  SELECT min(id) FROM "Budget" GROUP BY "categoryId", month
);

DROP INDEX IF EXISTS "Budget_userId_categoryId_month_key";
CREATE UNIQUE INDEX "Budget_categoryId_month_key" ON "Budget"("categoryId", month);

-- 6. The columns the merge replaces. "budgetOwnerUserId" carried a foreign
--    key, which Postgres drops along with the column.
ALTER TABLE "Share" DROP COLUMN "budgetOwnerUserId";
ALTER TABLE "Share" DROP COLUMN "showBothBudgets";

-- Dropped explicitly rather than with ON COMMIT DROP: it reads as a plain
-- statement and does not depend on the transaction's boundary for cleanup.
DROP TABLE "_category_merge";

COMMIT;
