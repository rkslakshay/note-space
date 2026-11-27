-- Additive only: a new table for rate-limit counters and export locks shared by all app instances.
CREATE TABLE "RateLimit" (
    "key" VARCHAR(120) NOT NULL,
    "count" INTEGER NOT NULL,
    "resetAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RateLimit_pkey" PRIMARY KEY ("key")
);

CREATE INDEX "RateLimit_resetAt_idx" ON "RateLimit"("resetAt");
