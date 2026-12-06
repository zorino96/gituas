-- G-27 (additive only): automatic WhatsApp order notices.
-- Store.orderNotices is nullable with no default: existing shops stay NULL = no automatic notice (nothing changes for current users).
-- OrderNotice is a new table; its unique key (orderId, status) is what makes one notice go out once per order status.
-- Apply this BEFORE the code that reads/writes them is deployed.
ALTER TABLE "Store" ADD COLUMN IF NOT EXISTS "orderNotices" JSONB;

CREATE TABLE IF NOT EXISTS "OrderNotice" (
  "id" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "result" TEXT NOT NULL DEFAULT 'SENDING',
  "template" TEXT,
  "reason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OrderNotice_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "OrderNotice_orderId_status_key" ON "OrderNotice"("orderId", "status");
CREATE INDEX IF NOT EXISTS "OrderNotice_tenantId_createdAt_idx" ON "OrderNotice"("tenantId", "createdAt");
DO $$ BEGIN
  ALTER TABLE "OrderNotice" ADD CONSTRAINT "OrderNotice_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
