-- Area D (D12): additive table "ChatJob" (a long job started in the chat, linked to its thread). Owner runs this before the deploy; the agent did not.
CREATE TABLE IF NOT EXISTS "ChatJob" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "threadId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "jobId" TEXT NOT NULL,
  "lang" TEXT NOT NULL DEFAULT 'ckb',
  "dueAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "doneAt" TIMESTAMP(3),
  CONSTRAINT "ChatJob_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "ChatJob_kind_jobId_key" ON "ChatJob"("kind", "jobId");
CREATE INDEX IF NOT EXISTS "ChatJob_doneAt_createdAt_idx" ON "ChatJob"("doneAt", "createdAt");
CREATE INDEX IF NOT EXISTS "ChatJob_threadId_doneAt_idx" ON "ChatJob"("threadId", "doneAt");
DO $$ BEGIN
  ALTER TABLE "ChatJob" ADD CONSTRAINT "ChatJob_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "ChatThread"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
