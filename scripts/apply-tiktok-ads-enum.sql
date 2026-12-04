-- TikTok Ads stage 1: additive enum value for the Marketing API connection (providerAccountId = advertiser id).
-- Idempotent. Owner/orchestrator runs this before the deploy; the agent did not.
ALTER TYPE "OAuthProvider" ADD VALUE IF NOT EXISTS 'TIKTOK_ADS';
