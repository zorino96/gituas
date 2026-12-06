-- ML-4: result-based Free trial. Additive only (two new tables, no change to any existing table); NOT run by the agent.
-- Run it BEFORE the code is deployed. Until it has run, the code behaves exactly as before (every read of these tables
-- fails soft: no trial, the old starter credit and the old Free limits stay).

CREATE TABLE IF NOT EXISTS "TenantTrial" (
  "tenantId"  TEXT NOT NULL,
  "legacy"    BOOLEAN NOT NULL DEFAULT false,
  "startedAt" TIMESTAMP(3),
  "deniedAt"  TIMESTAMP(3),
  "endedAt"   TIMESTAMP(3),
  "endedBy"   TEXT,
  "replies"   INTEGER NOT NULL DEFAULT 0,
  "aiMicro"   INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TenantTrial_pkey" PRIMARY KEY ("tenantId")
);

CREATE TABLE IF NOT EXISTS "PlatformAccountLedger" (
  "id"                     TEXT NOT NULL,
  "platform"               TEXT NOT NULL,
  "externalId"             TEXT NOT NULL,
  "firstTenantId"          TEXT NOT NULL,
  "trialClaimedByTenantId" TEXT,
  "createdAt"              TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PlatformAccountLedger_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "PlatformAccountLedger_platform_externalId_key" ON "PlatformAccountLedger"("platform", "externalId");

-- Backfill 1: every existing shop workspace is "legacy" (keeps its one-time starter credit and the old Free limits).
-- Run this in the same sitting as the CREATE TABLEs: a workspace created after the tables exist and before this INSERT
-- would simply have no row and be treated as new, which is the correct reading for a workspace created after the change.
INSERT INTO "TenantTrial" ("tenantId", "legacy")
SELECT "id", true FROM "Tenant" WHERE "kind" = 'MERCHANT'
ON CONFLICT ("tenantId") DO NOTHING;

-- Backfill 2: every account existing workspaces hold now is claimed by the workspace that holds it, so reconnecting
-- the same Page / Instagram account / WhatsApp number in a NEW workspace cannot start a second trial.
-- From the stores (current slots) ...
INSERT INTO "PlatformAccountLedger" ("id", "platform", "externalId", "firstTenantId", "trialClaimedByTenantId")
SELECT gen_random_uuid()::text, 'FB_PAGE', "fbPageId", "tenantId", "tenantId" FROM "Store" WHERE "fbPageId" IS NOT NULL
ON CONFLICT ("platform", "externalId") DO NOTHING;
INSERT INTO "PlatformAccountLedger" ("id", "platform", "externalId", "firstTenantId", "trialClaimedByTenantId")
SELECT gen_random_uuid()::text, 'IG_USER', "igUserId", "tenantId", "tenantId" FROM "Store" WHERE "igUserId" IS NOT NULL
ON CONFLICT ("platform", "externalId") DO NOTHING;
INSERT INTO "PlatformAccountLedger" ("id", "platform", "externalId", "firstTenantId", "trialClaimedByTenantId")
SELECT gen_random_uuid()::text, 'WA_NUMBER', "waPhoneNumberId", "tenantId", "tenantId" FROM "Store" WHERE "waPhoneNumberId" IS NOT NULL
ON CONFLICT ("platform", "externalId") DO NOTHING;
-- ... and from the saved connections of shop workspaces (these also cover accounts whose store slot was cleared).
INSERT INTO "PlatformAccountLedger" ("id", "platform", "externalId", "firstTenantId", "trialClaimedByTenantId")
SELECT DISTINCT ON ("provider", "providerAccountId")
  gen_random_uuid()::text,
  CASE "provider"::text WHEN 'META_FACEBOOK' THEN 'FB_PAGE' WHEN 'META_INSTAGRAM' THEN 'IG_USER' ELSE 'WA_NUMBER' END,
  "providerAccountId", "tenantId", "tenantId"
FROM "OAuthCredential" c
WHERE "provider"::text IN ('META_FACEBOOK', 'META_INSTAGRAM', 'META_WHATSAPP')
  AND EXISTS (SELECT 1 FROM "Tenant" t WHERE t."id" = c."tenantId" AND t."kind" = 'MERCHANT')
ORDER BY "provider", "providerAccountId", "createdAt" ASC
ON CONFLICT ("platform", "externalId") DO NOTHING;
