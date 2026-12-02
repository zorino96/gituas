-- Area F (F-7): additive, nullable columns on "Tenant". Owner runs this; the agent did not.
ALTER TABLE "Tenant" ADD COLUMN IF NOT EXISTS "gituasPlan" TEXT;
ALTER TABLE "Tenant" ADD COLUMN IF NOT EXISTS "gituasPaidUntil" TIMESTAMP(3);
ALTER TABLE "Tenant" ADD COLUMN IF NOT EXISTS "mcpPlan" TEXT;
ALTER TABLE "Tenant" ADD COLUMN IF NOT EXISTS "mcpPaidUntil" TIMESTAMP(3);
ALTER TABLE "Tenant" ADD COLUMN IF NOT EXISTS "aiCreditUsd" DOUBLE PRECISION;
ALTER TABLE "Tenant" ADD COLUMN IF NOT EXISTS "aiStarterGrantedAt" TIMESTAMP(3);
