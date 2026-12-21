-- Telegram phase 2: additive tables and Store columns. Idempotent.
-- Owner/orchestrator runs this before the deploy; the agent did not.
-- Every statement is independent; run them in order, each on its own is fine.
CREATE TABLE IF NOT EXISTS "TelegramChat" (
  "id" TEXT NOT NULL,
  "storeId" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "chatId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "title" TEXT,
  "username" TEXT,
  "canPost" BOOLEAN NOT NULL DEFAULT false,
  "autopost" BOOLEAN NOT NULL DEFAULT false,
  "members" INTEGER,
  "membersAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TelegramChat_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "TelegramChat_storeId_chatId_key" ON "TelegramChat"("storeId", "chatId");
CREATE INDEX IF NOT EXISTS "TelegramChat_tenantId_idx" ON "TelegramChat"("tenantId");

CREATE TABLE IF NOT EXISTS "TelegramChatStat" (
  "id" TEXT NOT NULL,
  "chatRowId" TEXT NOT NULL,
  "day" TEXT NOT NULL,
  "members" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TelegramChatStat_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "TelegramChatStat_chatRowId_day_key" ON "TelegramChatStat"("chatRowId", "day");

CREATE TABLE IF NOT EXISTS "TelegramPost" (
  "id" TEXT NOT NULL,
  "storeId" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "chatId" TEXT NOT NULL,
  "messageId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "preview" TEXT,
  "albumIds" TEXT,
  "pinned" BOOLEAN NOT NULL DEFAULT false,
  "deletedAt" TIMESTAMP(3),
  "scheduledPostId" TEXT,
  "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TelegramPost_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "TelegramPost_storeId_chatId_messageId_key" ON "TelegramPost"("storeId", "chatId", "messageId");
CREATE INDEX IF NOT EXISTS "TelegramPost_storeId_publishedAt_idx" ON "TelegramPost"("storeId", "publishedAt");

CREATE TABLE IF NOT EXISTS "TelegramContact" (
  "id" TEXT NOT NULL,
  "storeId" TEXT NOT NULL,
  "chatId" TEXT NOT NULL,
  "name" TEXT,
  "handle" TEXT,
  "lang" TEXT,
  "startPayload" TEXT,
  "blockedBot" BOOLEAN NOT NULL DEFAULT false,
  "ownerBlocked" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TelegramContact_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "TelegramContact_storeId_chatId_key" ON "TelegramContact"("storeId", "chatId");

CREATE TABLE IF NOT EXISTS "TelegramStart" (
  "id" TEXT NOT NULL,
  "storeId" TEXT NOT NULL,
  "chatId" TEXT NOT NULL,
  "payload" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TelegramStart_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "TelegramStart_storeId_payload_idx" ON "TelegramStart"("storeId", "payload");

CREATE TABLE IF NOT EXISTS "TelegramBusinessConnection" (
  "id" TEXT NOT NULL,
  "storeId" TEXT NOT NULL,
  "connectionId" TEXT NOT NULL,
  "userChatId" TEXT NOT NULL,
  "canReply" BOOLEAN NOT NULL DEFAULT false,
  "rights" JSONB,
  "isEnabled" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TelegramBusinessConnection_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "TelegramBusinessConnection_connectionId_key" ON "TelegramBusinessConnection"("connectionId");

ALTER TABLE "Store" ADD COLUMN IF NOT EXISTS "tgWelcome" TEXT, ADD COLUMN IF NOT EXISTS "tgWebhookVer" INTEGER, ADD COLUMN IF NOT EXISTS "tgOrderNotices" BOOLEAN;
