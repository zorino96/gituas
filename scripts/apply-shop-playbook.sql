-- Shop playbook: what a shop's buyers ask about, kept as fixed codes, one row per shop. Additive only: one new table with its indexes and one
-- foreign key; nothing existing is changed, dropped or rewritten, and nothing is read or backfilled. The owner runs this BEFORE the deploy
-- (npm run ship checks that the production database has every table and column the code expects); the agent did not run it. Matches
-- ShopPlaybook in prisma/schema.prisma (task PB1 of docs/orders-playbook-plan/PLAN.md). Safe to run twice.

-- "data" holds fixed codes and counts only, never a buyer's words.
CREATE TABLE IF NOT EXISTS "ShopPlaybook" (
  "storeId"     TEXT NOT NULL,
  "tenantId"    TEXT NOT NULL,
  "data"        JSONB,
  "source"      TEXT,
  "basedOn"     INTEGER NOT NULL DEFAULT 0,
  "generatedAt" TIMESTAMP(3),
  "resetAt"     TIMESTAMP(3),
  "nextAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ShopPlaybook_pkey" PRIMARY KEY ("storeId")
);

CREATE INDEX IF NOT EXISTS "ShopPlaybook_nextAt_idx" ON "ShopPlaybook"("nextAt");
CREATE INDEX IF NOT EXISTS "ShopPlaybook_tenantId_idx" ON "ShopPlaybook"("tenantId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ShopPlaybook_storeId_fkey') THEN
    ALTER TABLE "ShopPlaybook"
      ADD CONSTRAINT "ShopPlaybook_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
