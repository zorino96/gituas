-- Partners, part 2: commission. Additive only: two new tables, one new nullable column on "Tenant", one unique index; nothing existing is
-- changed, dropped or rewritten. The one UPDATE only fills the new empty column (shop numbers of workspaces that were already referred) and
-- touches nothing else. Run it AFTER apply-partners.sql and BEFORE the deploy (npm run ship checks that the production database has every
-- column the code expects); the agent did not run it. Matches PartnerEarning, PartnerPayout and Tenant in prisma/schema.prisma
-- (docs/partners-plan/PLAN.md, commission tasks PC1 and following). Safe to run twice.

-- The partner's own number for each referred workspace ("Shop 3"): set once when the workspace is attributed, never reused or changed.
ALTER TABLE "Tenant" ADD COLUMN IF NOT EXISTS "referralSeq" INTEGER;

-- Backfill: number the already-referred workspaces per partner in sign-up order (the order the page used before), after any number already given.
UPDATE "Tenant" AS t
SET "referralSeq" = n."seq"
FROM (
  SELECT x."id",
         COALESCE((SELECT MAX(y."referralSeq") FROM "Tenant" y WHERE y."referredByPartnerId" = x."referredByPartnerId"), 0)
           + ROW_NUMBER() OVER (PARTITION BY x."referredByPartnerId" ORDER BY x."referredAt" ASC NULLS LAST, x."id" ASC) AS "seq"
  FROM "Tenant" x
  WHERE x."referredByPartnerId" IS NOT NULL AND x."referralSeq" IS NULL
) AS n
WHERE t."id" = n."id" AND t."referralSeq" IS NULL;

-- One number per partner once (a null number never clashes). Created after the backfill so it never sees a duplicate.
CREATE UNIQUE INDEX IF NOT EXISTS "Tenant_referredByPartnerId_referralSeq_key" ON "Tenant"("referredByPartnerId", "referralSeq");

-- What a partner earned on one paid invoice, stored once the invoice's paid period has ended. The invoice id is a plain text key (the row
-- outlives the invoice); there is no customer data here, only the partner's own shop number.
CREATE TABLE IF NOT EXISTS "PartnerEarning" (
  "id"         TEXT NOT NULL,
  "partnerId"  TEXT NOT NULL,
  "invoiceId"  TEXT NOT NULL,
  "shopNo"     INTEGER NOT NULL,
  "product"    TEXT NOT NULL,
  "planCode"   TEXT NOT NULL,
  "paidAt"     TIMESTAMP(3) NOT NULL,
  "periodEnd"  TIMESTAMP(3) NOT NULL,
  "revenueIqd" INTEGER NOT NULL,
  "feeIqd"     INTEGER NOT NULL,
  "costsIqd"   INTEGER NOT NULL,
  "profitIqd"  INTEGER NOT NULL,
  "shareIqd"   INTEGER NOT NULL,
  "parts"      JSONB NOT NULL,
  "frozenAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PartnerEarning_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "PartnerEarning_invoiceId_key" ON "PartnerEarning"("invoiceId");
CREATE INDEX IF NOT EXISTS "PartnerEarning_partnerId_paidAt_idx" ON "PartnerEarning"("partnerId", "paidAt");

-- Money the owner paid out to a partner, entered by hand ("mark paid"). Balance = earned - paid out.
CREATE TABLE IF NOT EXISTS "PartnerPayout" (
  "id"        TEXT NOT NULL,
  "partnerId" TEXT NOT NULL,
  "amountIqd" INTEGER NOT NULL,
  "paidAt"    TIMESTAMP(3) NOT NULL,
  "note"      TEXT NOT NULL DEFAULT '',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PartnerPayout_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PartnerPayout_amount_positive" CHECK ("amountIqd" > 0)
);

CREATE INDEX IF NOT EXISTS "PartnerPayout_partnerId_paidAt_idx" ON "PartnerPayout"("partnerId", "paidAt");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PartnerEarning_partnerId_fkey') THEN
    ALTER TABLE "PartnerEarning"
      ADD CONSTRAINT "PartnerEarning_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "Partner"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PartnerPayout_partnerId_fkey') THEN
    ALTER TABLE "PartnerPayout"
      ADD CONSTRAINT "PartnerPayout_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "Partner"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
