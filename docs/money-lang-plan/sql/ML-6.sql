-- ML-6: per-shop bad-COD mark on orders + optional per-city delivery time. Additive only; not run.
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "codOutcome" TEXT;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "codOutcomeAt" TIMESTAMP(3);
CREATE INDEX IF NOT EXISTS "Order_storeId_phone_idx" ON "Order"("storeId", "phone");
CREATE INDEX IF NOT EXISTS "Order_tenantId_phone_idx" ON "Order"("tenantId", "phone");
ALTER TABLE "Store" ADD COLUMN IF NOT EXISTS "deliveryCityTimes" JSONB;
