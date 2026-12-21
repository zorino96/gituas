-- Partners: referral links for marketing, each partner with a read-only dashboard. Additive only: two new tables, two new nullable
-- columns on "Tenant", two indexes; nothing existing is changed, dropped or rewritten. The owner runs this BEFORE the deploy
-- (npm run ship checks that the production database has every column the code expects); the agent did not run it.
-- Matches Partner, PartnerClick and Tenant in prisma/schema.prisma (task PA1 of docs/partners-plan/PLAN.md). Safe to run twice.
-- No IP addresses and no personal data of visitors are stored: a click is one number per partner per day.

CREATE TABLE IF NOT EXISTS "Partner" (
  "id"        TEXT NOT NULL,
  "name"      TEXT NOT NULL,
  -- Where the one-time sign-in code goes; always lowercased and trimmed (the app does it, the check below holds it).
  "email"     TEXT NOT NULL,
  -- The link is https://gituas.com/r/<code>.
  "code"      TEXT NOT NULL,
  "active"    BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Partner_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Partner_email_lower" CHECK ("email" = lower("email")),
  CONSTRAINT "Partner_code_shape" CHECK ("code" ~ '^[a-z0-9-]{3,32}$')
);

CREATE UNIQUE INDEX IF NOT EXISTS "Partner_email_key" ON "Partner"("email");
CREATE UNIQUE INDEX IF NOT EXISTS "Partner_code_key" ON "Partner"("code");

-- One row per partner per day (Baghdad calendar day as decided by the app); the route adds 1 with an upsert.
CREATE TABLE IF NOT EXISTS "PartnerClick" (
  "partnerId" TEXT NOT NULL,
  "day"       DATE NOT NULL,
  "count"     INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "PartnerClick_pkey" PRIMARY KEY ("partnerId", "day")
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PartnerClick_partnerId_fkey') THEN
    ALTER TABLE "PartnerClick"
      ADD CONSTRAINT "PartnerClick_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "Partner"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- Who brought a workspace: set once, when the workspace is created at sign-up, never changed. Null for every existing workspace.
ALTER TABLE "Tenant" ADD COLUMN IF NOT EXISTS "referredByPartnerId" TEXT;
ALTER TABLE "Tenant" ADD COLUMN IF NOT EXISTS "referredAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "Tenant_referredByPartnerId_idx" ON "Tenant"("referredByPartnerId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Tenant_referredByPartnerId_fkey') THEN
    ALTER TABLE "Tenant"
      ADD CONSTRAINT "Tenant_referredByPartnerId_fkey" FOREIGN KEY ("referredByPartnerId") REFERENCES "Partner"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
