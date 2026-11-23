-- Additive only: existing users keep their data, sessions (tokenVersion 0) and device-local settings (NULL).
ALTER TABLE "User"
  ADD COLUMN "tokenVersion" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "theme" VARCHAR(10),
  ADD COLUMN "notesView" VARCHAR(10);
