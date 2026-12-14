-- Daily notes: an optional calendar date on a note, unique per user. Additive and reversible:
--   DROP INDEX "Note_userId_dailyDate_key"; ALTER TABLE "Note" DROP COLUMN "dailyDate";
-- "Note" already has Row Level Security enabled (20261130090000_close_data_api); a new column needs nothing more.
ALTER TABLE "Note" ADD COLUMN "dailyDate" DATE;

CREATE UNIQUE INDEX "Note_userId_dailyDate_key" ON "Note"("userId", "dailyDate");
