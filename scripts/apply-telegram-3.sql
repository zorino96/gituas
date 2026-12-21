-- Telegram owner alerts: additive Store columns only. Idempotent.
-- Owner/orchestrator runs this against production BEFORE the deploy; the agents did not.
-- No table, no index, no default, no NOT NULL: old deployed code keeps working on the new schema.
--   tgOwnerChatId   the Telegram chat of the shop owner (private chat id), null = no alerts linked
--   tgOwnerAlerts   per-kind switches as JSON, e.g. {"needs_you":true,"order":true,"fault":true,"plan":true}; null = every kind on
--   tgOwnerLinkHash sha256 hex of the one-time link code (the code itself is never stored); null = no code waiting
--   tgOwnerLinkExp  when that code stops working (15 minutes after it was made)
--   tgOwnerLinkedAt when the owner chat was linked (shown on the card)
ALTER TABLE "Store" ADD COLUMN IF NOT EXISTS "tgOwnerChatId" TEXT, ADD COLUMN IF NOT EXISTS "tgOwnerAlerts" JSONB, ADD COLUMN IF NOT EXISTS "tgOwnerLinkHash" TEXT, ADD COLUMN IF NOT EXISTS "tgOwnerLinkExp" TIMESTAMP(3), ADD COLUMN IF NOT EXISTS "tgOwnerLinkedAt" TIMESTAMP(3);
