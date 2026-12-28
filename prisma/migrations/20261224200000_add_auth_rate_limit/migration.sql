BEGIN;

-- CreateTable
CREATE TABLE "AuthRateLimit" (
    "keyHash" CHAR(64) NOT NULL,
    "attempts" INTEGER NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AuthRateLimit_pkey" PRIMARY KEY ("keyHash"),
    CONSTRAINT "AuthRateLimit_attempts_positive_check" CHECK ("attempts" > 0)
);

-- CreateIndex
CREATE INDEX "AuthRateLimit_expiresAt_idx"
ON "AuthRateLimit"("expiresAt");

COMMIT;
