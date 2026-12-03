-- Area C (C3): additive nullable columns for the chosen chat model. Owner runs this before the deploy; the agent did not.
ALTER TABLE "ChatThread" ADD COLUMN IF NOT EXISTS "model" TEXT;
ALTER TABLE "Tenant" ADD COLUMN IF NOT EXISTS "aiModel" TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "aiModel" TEXT;
