-- G-24 (additive, nullable, no default): the Click-to-WhatsApp ad a buyer tapped, kept on the inbound message.
-- Existing rows stay NULL. Apply this BEFORE the code that writes the column is deployed.
ALTER TABLE "ConversationMessage" ADD COLUMN IF NOT EXISTS "referral" JSONB;
