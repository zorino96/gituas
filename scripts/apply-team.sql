-- Team: staff and admins use the owner's workspace with their own login. Additive only: a new table, three new nullable columns and
-- two indexes; nothing existing is changed or dropped. The owner runs this before the deploy (or `prisma db push`, which makes the
-- same changes); the agent did not. Matches TeamInvite, Membership and AuditLog in prisma/schema.prisma. Safe to run twice.
-- It does not touch the old "Invite" table the removed newsroom may have left behind.

CREATE TABLE IF NOT EXISTS "TeamInvite" (
  "id"           TEXT NOT NULL,
  "tenantId"     TEXT NOT NULL,
  "email"        TEXT,
  "role"         "MembershipRole" NOT NULL DEFAULT 'MEMBER',
  "tokenHash"    TEXT NOT NULL,
  "invitedById"  TEXT NOT NULL,
  "expiresAt"    TIMESTAMP(3) NOT NULL,
  "acceptedAt"   TIMESTAMP(3),
  "acceptedById" TEXT,
  "revokedAt"    TIMESTAMP(3),
  "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TeamInvite_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "TeamInvite_tokenHash_key" ON "TeamInvite"("tokenHash");
CREATE INDEX IF NOT EXISTS "TeamInvite_tenantId_createdAt_idx" ON "TeamInvite"("tenantId", "createdAt");
CREATE INDEX IF NOT EXISTS "TeamInvite_email_idx" ON "TeamInvite"("email");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TeamInvite_tenantId_fkey') THEN
    ALTER TABLE "TeamInvite"
      ADD CONSTRAINT "TeamInvite_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

ALTER TABLE "Membership" ADD COLUMN IF NOT EXISTS "lastActiveAt" TIMESTAMP(3);
ALTER TABLE "Membership" ADD COLUMN IF NOT EXISTS "invitedById" TEXT;

ALTER TABLE "AuditLog" ADD COLUMN IF NOT EXISTS "userId" TEXT;
CREATE INDEX IF NOT EXISTS "AuditLog_tenantId_userId_idx" ON "AuditLog"("tenantId", "userId");
