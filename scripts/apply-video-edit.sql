-- Video editing in the chat (edit_video): additive table "VideoEdit". The owner runs this before the deploy; the agent did not.
CREATE TABLE IF NOT EXISTS "VideoEdit" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "threadId" TEXT,
  "status" TEXT NOT NULL DEFAULT 'QUEUED',
  "spec" JSONB NOT NULL,
  "lang" TEXT NOT NULL DEFAULT 'ckb',
  "tries" INTEGER NOT NULL DEFAULT 0,
  "aiChunks" INTEGER NOT NULL DEFAULT 0,
  "claimedAt" TIMESTAMP(3),
  "outUrl" TEXT,
  "outPath" TEXT,
  "note" TEXT,
  "error" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "VideoEdit_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "VideoEdit_status_createdAt_idx" ON "VideoEdit"("status", "createdAt");
CREATE INDEX IF NOT EXISTS "VideoEdit_tenantId_createdAt_idx" ON "VideoEdit"("tenantId", "createdAt");
