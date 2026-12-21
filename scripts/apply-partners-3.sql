-- Partners, part 3: voided sales (a refunded customer). Additive only: one new table with its indexes and one foreign key; nothing existing is
-- changed, dropped or rewritten, and nothing is read or backfilled. Run it AFTER apply-partners-2.sql and BEFORE the deploy (npm run ship checks
-- that the production database has every table and column the code expects); the agent did not run it. Matches PartnerVoid in
-- prisma/schema.prisma (docs/partners-plan/PLAN.md, commission review task PX3). Safe to run twice.

-- One row per voided paid invoice. The invoice id is a plain text key (the row outlives the invoice), as in "PartnerEarning"; no customer data here.
CREATE TABLE IF NOT EXISTS "PartnerVoid" (
  "id"        TEXT NOT NULL,
  "partnerId" TEXT NOT NULL,
  "invoiceId" TEXT NOT NULL,
  "reason"    TEXT NOT NULL DEFAULT '',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PartnerVoid_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "PartnerVoid_invoiceId_key" ON "PartnerVoid"("invoiceId");
CREATE INDEX IF NOT EXISTS "PartnerVoid_partnerId_idx" ON "PartnerVoid"("partnerId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PartnerVoid_partnerId_fkey') THEN
    ALTER TABLE "PartnerVoid"
      ADD CONSTRAINT "PartnerVoid_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "Partner"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
