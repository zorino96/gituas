-- One payment of the AI plan buys one allowance (src/lib/ai/period.ts): two additive, empty columns on "Tenant". Run before the deploy.
ALTER TABLE "Tenant" ADD COLUMN IF NOT EXISTS "gituasPeriodStart" TIMESTAMP(3);
ALTER TABLE "Tenant" ADD COLUMN IF NOT EXISTS "gituasPeriodEnd" TIMESTAMP(3);
