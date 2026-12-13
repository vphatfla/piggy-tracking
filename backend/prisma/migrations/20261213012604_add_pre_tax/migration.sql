-- AlterTable
ALTER TABLE "Category" ADD COLUMN     "preTax" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "RecurringTransaction" ADD COLUMN     "preTax" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Transaction" ADD COLUMN     "preTax" BOOLEAN NOT NULL DEFAULT false;
