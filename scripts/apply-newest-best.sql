-- "Newest and best" (the 14-day OpenRouter model scan): the new table "ModelOverlay". Additive only: one new table and one index; nothing
-- existing is changed. The owner (or the orchestrator) runs this before the deploy; the agent did not. Matches model ModelOverlay in
-- prisma/schema.prisma. Safe to run twice. Until it has run, the job and the overlay loader fail quietly and the app uses the static catalog.

CREATE TABLE IF NOT EXISTS "ModelOverlay" (
  "key"       TEXT NOT NULL,
  "kind"      TEXT NOT NULL,
  "data"      JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ModelOverlay_pkey" PRIMARY KEY ("key")
);

CREATE INDEX IF NOT EXISTS "ModelOverlay_kind_createdAt_idx" ON "ModelOverlay"("kind", "createdAt");
