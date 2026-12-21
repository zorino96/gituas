-- Telegram phase 1: additive enum values, Store columns and a unique index. Idempotent.
-- Owner/orchestrator runs this before the deploy; the agent did not.
-- ALTER TYPE ... ADD VALUE cannot run inside a transaction block: run each statement on its own.
ALTER TYPE "OAuthProvider" ADD VALUE IF NOT EXISTS 'TELEGRAM';
ALTER TYPE "Platform" ADD VALUE IF NOT EXISTS 'TELEGRAM';
ALTER TABLE "Store" ADD COLUMN IF NOT EXISTS "tgBotId" TEXT, ADD COLUMN IF NOT EXISTS "tgBotUsername" TEXT, ADD COLUMN IF NOT EXISTS "tgWebhookSecretHash" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "Store_tgBotId_key" ON "Store"("tgBotId");
