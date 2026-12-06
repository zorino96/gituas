-- OC-3-WA (additive only): what WhatsApp reports about each message the shop sent (sent / delivered / read / failed, the error of a failure, the
-- pricing category and whether it was billed) and the emoji a buyer reacted with. WaMessageStatus is a NEW table; nothing existing changes.
-- The code that reads and writes it never fails when the table is missing (it answers "status tracking is not active yet" and skips the write),
-- so this can be applied before or after the deploy. It is never read to decide whether a message may be sent.
CREATE TABLE IF NOT EXISTS "WaMessageStatus" (
  "id" TEXT NOT NULL,
  "storeId" TEXT NOT NULL,
  "messageId" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "statusAt" TIMESTAMP(3),
  "errorCode" INTEGER,
  "errorText" TEXT,
  "billable" BOOLEAN,
  "pricingCategory" TEXT,
  "reaction" TEXT,
  "reactionAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "WaMessageStatus_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "WaMessageStatus_storeId_messageId_key" ON "WaMessageStatus"("storeId", "messageId");
CREATE INDEX IF NOT EXISTS "WaMessageStatus_storeId_updatedAt_idx" ON "WaMessageStatus"("storeId", "updatedAt");
DO $$ BEGIN
  ALTER TABLE "WaMessageStatus" ADD CONSTRAINT "WaMessageStatus_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
