-- TikTok Ads stage 2: the new "TikTokAdCampaign" table (one row per paused-campaign create attempt). Additive only: a new table, its
-- indexes and its foreign key; nothing existing is changed. Owner runs this before the deploy; the agent did not.
-- Matches model TikTokAdCampaign in prisma/schema.prisma. Safe to run twice.

CREATE TABLE IF NOT EXISTS "TikTokAdCampaign" (
  "id"               TEXT NOT NULL,
  "tenantId"         TEXT NOT NULL,
  "idemKey"          TEXT NOT NULL,
  "advertiserId"     TEXT NOT NULL,
  "briefKey"         TEXT NOT NULL,
  "status"           TEXT NOT NULL,
  "objective"        TEXT NOT NULL,
  "currency"         TEXT NOT NULL,
  "dailyMinor"       INTEGER NOT NULL,
  "days"             INTEGER NOT NULL,
  "totalMinor"       INTEGER NOT NULL,
  "identityType"     TEXT,
  "itemId"           TEXT,
  "tiktokCampaignId" TEXT,
  "tiktokAdgroupId"  TEXT,
  "tiktokAdId"       TEXT,
  "snapshot"         JSONB NOT NULL,
  "error"            TEXT,
  "createdBy"        TEXT NOT NULL,
  "createdAt"        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"        TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TikTokAdCampaign_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "TikTokAdCampaign_tenantId_idemKey_key" ON "TikTokAdCampaign"("tenantId", "idemKey");
CREATE INDEX IF NOT EXISTS "TikTokAdCampaign_tenantId_createdAt_idx" ON "TikTokAdCampaign"("tenantId", "createdAt");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TikTokAdCampaign_tenantId_fkey') THEN
    ALTER TABLE "TikTokAdCampaign"
      ADD CONSTRAINT "TikTokAdCampaign_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
