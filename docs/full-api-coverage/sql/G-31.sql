-- G-31 (optional, additive): speeds up finding a buyer's thread by BSUID on a first BSUID-only message.
-- The feature works without it (it falls back to a scan within the store's newest rows); no column is added.
CREATE INDEX IF NOT EXISTS "ConversationMessage_storeId_externalThreadId_idx" ON "ConversationMessage" ("storeId", "externalThreadId");
