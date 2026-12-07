-- Comment batches: additive table "CommentBatch" (many replies to comments, confirmed with one card and sent in the background by the clock).
-- The owner / orchestrator runs this before the deploy (psql "$DATABASE_URL" -f scripts/apply-comment-batch.sql); the code tolerates the table missing.
CREATE TABLE IF NOT EXISTS "CommentBatch" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "threadId" TEXT,
  "source" TEXT NOT NULL DEFAULT 'chat',
  "platform" TEXT NOT NULL,
  "lang" TEXT NOT NULL DEFAULT 'ckb',
  "accountId" TEXT,
  "items" JSONB NOT NULL,
  "total" INTEGER NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "nextRunAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "rateHits" INTEGER NOT NULL DEFAULT 0,
  "summary" JSONB,
  "meter" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "doneAt" TIMESTAMP(3),
  CONSTRAINT "CommentBatch_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "CommentBatch_status_nextRunAt_idx" ON "CommentBatch"("status", "nextRunAt");
CREATE INDEX IF NOT EXISTS "CommentBatch_tenantId_createdAt_idx" ON "CommentBatch"("tenantId", "createdAt");
