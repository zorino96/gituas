-- STORY-1: Facebook / Instagram stories. Additive and idempotent: run it BEFORE deploying the code that reads the column
-- (the scheduled-posts cron selects "surface"). Existing rows become 'FEED', which is what they always were.
ALTER TABLE "ScheduledPost" ADD COLUMN IF NOT EXISTS "surface" TEXT NOT NULL DEFAULT 'FEED';
