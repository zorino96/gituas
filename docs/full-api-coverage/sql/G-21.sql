-- G-21 (additive, nullable, no default): the shop pin sent to buyers as a WhatsApp location message.
-- Existing rows stay NULL (no pin = nothing changes for current users). Apply this BEFORE the code that reads the columns is deployed.
ALTER TABLE "Store" ADD COLUMN IF NOT EXISTS "shopLat" DOUBLE PRECISION, ADD COLUMN IF NOT EXISTS "shopLng" DOUBLE PRECISION, ADD COLUMN IF NOT EXISTS "shopPlace" TEXT;
