-- ML-5: renewal reminders (e-mail + in-app banner). Additive only (two new tables, no change to any existing table); NOT run by the agent.
-- Run it BEFORE the code is deployed. Until it has run, the code behaves as before: the banner needs no table at all, and every
-- read or write of these two tables fails soft (no reminder e-mail is sent, the owner's language is simply not remembered).
-- Design note: the language is kept in TenantUiLang (not a new Tenant column) so that no existing Tenant read can break before this runs.

CREATE TABLE IF NOT EXISTS "RenewalReminder" (
  "id"        TEXT NOT NULL,
  "tenantId"  TEXT NOT NULL,
  "kind"      TEXT NOT NULL,
  "product"   TEXT NOT NULL,
  "refId"     TEXT NOT NULL DEFAULT '',
  "periodEnd" TIMESTAMP(3) NOT NULL,
  "channel"   TEXT NOT NULL DEFAULT 'pending',
  "sentAt"    TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "RenewalReminder_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "RenewalReminder_tenantId_kind_product_refId_periodEnd_key"
  ON "RenewalReminder"("tenantId", "kind", "product", "refId", "periodEnd");
CREATE INDEX IF NOT EXISTS "RenewalReminder_createdAt_idx" ON "RenewalReminder"("createdAt");

CREATE TABLE IF NOT EXISTS "TenantUiLang" (
  "tenantId"  TEXT NOT NULL,
  "lang"      TEXT NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TenantUiLang_pkey" PRIMARY KEY ("tenantId")
);
