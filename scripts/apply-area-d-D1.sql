-- Area D (D1): additive, nullable column on "ChatThread". Owner runs this before the deploy; the agent did not.
ALTER TABLE "ChatThread" ADD COLUMN IF NOT EXISTS "lastSeenAt" TIMESTAMP(3);
