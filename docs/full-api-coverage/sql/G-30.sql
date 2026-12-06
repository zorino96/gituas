-- G-30 (additive only): the business app's phone contacts for a WhatsApp number that stays on the WhatsApp Business app (coexistence).
-- WaContact is a new table; nothing existing changes. Chat history and phone-sent replies are stored as ordinary ConversationMessage rows (no schema change).
-- Being in this table is NOT an opt-in: a person counts as opted in only by having written to the shop.
-- Apply this BEFORE the code that reads/writes it is deployed.
CREATE TABLE IF NOT EXISTS "WaContact" (
  "id" TEXT NOT NULL,
  "storeId" TEXT NOT NULL,
  "contactKey" TEXT NOT NULL,
  "phone" TEXT,
  "userId" TEXT,
  "username" TEXT,
  "name" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "WaContact_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "WaContact_storeId_contactKey_key" ON "WaContact"("storeId", "contactKey");
CREATE INDEX IF NOT EXISTS "WaContact_storeId_name_idx" ON "WaContact"("storeId", "name");
DO $$ BEGIN
  ALTER TABLE "WaContact" ADD CONSTRAINT "WaContact_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
